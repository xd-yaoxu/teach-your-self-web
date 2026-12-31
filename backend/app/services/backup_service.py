import json
import re
import sqlite3
from collections import defaultdict
from datetime import date
from urllib.parse import urlsplit

from fastapi import HTTPException

from ..config import get_exports_dir
from ..database import now
from ..models.schemas import ApiEndpointCreate, ProviderSettings
from .document_parser import is_allowed_stored_filename
from .seed_demo import mark_demo_dismissed

BACKUP_TABLES = (
    "courses", "chapters", "textbooks", "handouts", "daily_tasks", "error_items", "careless_logs",
    "tutor_sessions", "study_logs", "handout_qa", "flashcards", "flashcard_reviews", "app_settings",
)
FORMAT = "teach-your-self-backup"
SCHEMA_VERSION = 1
MAX_ROWS = 200_000
CHUNK_SIZE = 2_000
_BOOK_WARNING = "备份仅包含教材目录与元数据，PDF、PPTX、DOCX 等教材原文件请自行保留在 data/textbooks/ 目录中"


def _secret(name):
    name = re.sub(r"[^a-z0-9]", "", name.casefold())
    return any(token in name for token in (
        "apikey", "secret", "token", "password", "credential", "authorization", "privatekey",
    )) or name in {"key", "auth", "bearer", "cookie"}


def _scrub(value):
    if isinstance(value, list):
        return [_scrub(item) for item in value]
    if isinstance(value, dict):
        return {key: _scrub(item) for key, item in value.items() if not _secret(key)}
    return value


def _sanitize_setting(row):
    """Apply the same credential policy in both directions, including legacy fields."""
    if _secret(row["key"]):
        return None
    value = _scrub(json.loads(row["value_json"]))
    if row["key"] == "ai_providers":
        if not isinstance(value, dict) or not isinstance(value.get("api_endpoints", []), list):
            raise HTTPException(422, "备份中的 AI 设置格式不正确")
        settings = ProviderSettings.model_validate({
            key: value[key] for key in ProviderSettings.model_fields if key in value
        })
        endpoints = []
        for endpoint in value.get("api_endpoints", []):
            if not isinstance(endpoint, dict) or not isinstance(endpoint.get("id"), str):
                raise HTTPException(422, "备份中的 API 接口格式不正确")
            fields = ("name", "base_url", "model", "fallback_model", "supports_vision")
            public = ApiEndpointCreate.model_validate({key: endpoint[key] for key in fields if key in endpoint})
            clean = public.model_dump(include=set(fields))
            # Credentials can also be embedded as URL userinfo or query parameters.
            url = urlsplit(public.base_url)
            clean["base_url"] = url._replace(netloc=url.netloc.rsplit("@", 1)[-1], query="", fragment="").geturl()
            endpoints.append({**clean, "id": endpoint["id"], "api_key": ""})
        value = {**settings.model_dump(), "api_endpoints": endpoints}
    return {**row, "value_json": json.dumps(value, ensure_ascii=False)}


def _counts(tables):
    return {table: len(tables[table]) for table in BACKUP_TABLES}


def _check_size(count):
    if count > MAX_ROWS:
        raise HTTPException(422, f"单次备份最多支持 {MAX_ROWS} 条记录")


def export_backup(conn, include_settings):
    conn.execute("BEGIN")
    settings = []
    if include_settings:
        try:
            settings = [clean for row in conn.execute("SELECT * FROM app_settings")
                        if (clean := _sanitize_setting(dict(row))) is not None]
        except (ValueError, TypeError, AttributeError):
            raise HTTPException(422, "设置无法安全脱敏，请检查设置后重试") from None
    # Reject oversized snapshots before materializing large tables.
    total = sum(conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in BACKUP_TABLES[:-1])
    _check_size(total + len(settings))
    tables = {t: [dict(row) for row in conn.execute(f"SELECT * FROM {t}")] for t in BACKUP_TABLES[:-1]}
    tables["app_settings"] = settings
    return dict(format=FORMAT, schema_version=SCHEMA_VERSION, exported_at=now(),
                sanitized=True, counts=_counts(tables), tables=tables)


def _validate_row(table, raw, columns):
    if not isinstance(raw, dict):
        raise ValueError
    row = {}
    for name, pk, required, integer, is_json, is_date in columns:
        value = raw.get(name)
        if pk and (not isinstance(value, str) or not value.strip()):
            raise ValueError
        if required and value is None:
            raise ValueError
        if name not in raw:
            continue
        if value is not None:
            if integer:
                if not isinstance(value, int) or not -(2**63) <= value < 2**63:
                    raise ValueError
            elif not isinstance(value, str):
                raise ValueError
            if is_json:
                parsed = json.loads(value)
                if name in {"toc_json", "messages_json", "ebbinghaus_schedule_json"} and (
                        not isinstance(parsed, list) or any(not isinstance(item, dict) for item in parsed)):
                    raise ValueError
                if name in {"tags_json", "cloze_keywords_json"} and (
                        not isinstance(parsed, list) or any(not isinstance(item, str) for item in parsed)):
                    raise ValueError
            if is_date:
                date.fromisoformat(value)
        row[name] = value

    # IDs and stored filenames must stay single path components.
    if table in ("courses", "handouts") and re.search(r"[/\\:\x00]", row["id"]):
        raise ValueError
    if table == "textbooks" and not is_allowed_stored_filename(row["stored_filename"]):
        raise ValueError
    if table == "flashcard_reviews" and row["rating"] not in ("forgot", "vague", "known"):
        raise ValueError
    if table in ("handouts", "flashcards"):
        start, end = row.get("source_start_page"), row.get("source_end_page")
        if any(p is not None and (type(p) is not int or p < 1) for p in (start, end)):
            raise ValueError
        if start is not None and end is not None and start > end:
            raise ValueError
        if len(row.get("source_locator") or "") > 64:
            raise ValueError
    if table == "handouts":
        for layout in ("compact", "loose"):
            key = f"{layout}_pdf_path"
            if row.get(key) and row[key] != str(get_exports_dir() / f"handout_{row['id']}" / f"{layout}.pdf"):
                row[key] = None  # Regenerate stale machine-specific cache paths on demand.
    if table == "flashcards":
        if not 0 <= row.get("ease_level", 0) <= 5:
            raise ValueError
        if any(row.get(k, 0) < 0 for k in ("review_count", "lapse_count", "streak")):
            raise ValueError
    return row


def _backup_tables(backup):
    if (not isinstance(backup, dict) or backup.get("format") != FORMAT
            or type(backup.get("schema_version")) is not int or backup["schema_version"] != SCHEMA_VERSION
            or not isinstance(backup.get("tables"), dict)):
        raise HTTPException(422, "备份格式或版本不正确")
    raw = backup["tables"]
    if any(key not in BACKUP_TABLES or not isinstance(data, list) for key, data in raw.items()):
        raise HTTPException(422, "备份包含未知表或无效的表数据")
    _check_size(sum(map(len, raw.values())))
    tables = {table: raw.get(table, []) for table in BACKUP_TABLES}
    return tables, [_BOOK_WARNING] if tables["textbooks"] else []


def _validated_chunks(conn, tables):
    for table, records in tables.items():
        if not records:
            continue
        columns = [(c["name"], c["pk"], c["notnull"] and c["dflt_value"] is None,
                    c["type"] == "INTEGER", c["name"].endswith("_json"), c["name"].endswith("_date"))
                   for c in conn.execute(f"PRAGMA table_info({table})")]
        for offset in range(0, len(records), CHUNK_SIZE):
            try:
                chunk = [_validate_row(table, row, columns) for row in records[offset:offset + CHUNK_SIZE]]
                if table == "app_settings":
                    chunk = [_sanitize_setting(row) or row for row in chunk]
            except (ValueError, TypeError, AttributeError, RecursionError):
                raise HTTPException(422, f"备份中 {table} 的记录格式不正确") from None
            yield table, chunk


def preview_backup(conn, backup):
    conn.execute("BEGIN")
    tables, warnings = _backup_tables(backup)
    counts = dict.fromkeys(BACKUP_TABLES, 0)
    for table, chunk in _validated_chunks(conn, tables):
        counts[table] += len(chunk)
    current = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in BACKUP_TABLES}
    return dict(valid=True, exported_at=backup.get("exported_at"), sanitized=backup.get("sanitized") is True,
                counts=counts, current_counts=current, warnings=warnings)


def import_backup(conn, body):
    tables, warnings = _backup_tables(body.backup)
    imported, skipped = dict.fromkeys(BACKUP_TABLES, 0), dict.fromkeys(BACKUP_TABLES, 0)
    replace = body.mode == "replace"
    verb = "INSERT" if replace else "INSERT OR IGNORE"
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            if replace:
                for table in reversed(BACKUP_TABLES[:-1]):
                    conn.execute(f"DELETE FROM {table}")
                # Leave the local provider row in place, including its original timestamp.
                if body.preserve_api_settings:
                    conn.execute("DELETE FROM app_settings WHERE key!='ai_providers'")
                else:
                    conn.execute("DELETE FROM app_settings")
            for table, records in _validated_chunks(conn, tables):
                batches = defaultdict(list)
                for row in records:
                    if table == "app_settings" and (_secret(row["key"]) or (
                            body.preserve_api_settings and row["key"] == "ai_providers")):
                        skipped[table] += 1
                        continue
                    batches[tuple(row)].append(tuple(row.values()))
                # Only PRAGMA-listed columns survive validation. Omitted columns retain SQL defaults.
                for keys, batch in batches.items():
                    columns = ", ".join(keys)
                    placeholders = ", ".join("?" for _ in keys)
                    cursor = conn.executemany(f"{verb} INTO {table} ({columns}) VALUES ({placeholders})", batch)
                    imported[table] += cursor.rowcount
                    skipped[table] += len(batch) - cursor.rowcount
            if imported["courses"]:
                mark_demo_dismissed(conn)
    except sqlite3.Error:
        raise HTTPException(422, "备份记录违反数据库约束或无法写入，已撤销本次导入") from None
    return dict(mode=body.mode, imported=imported, skipped=skipped, total_imported=sum(imported.values()),
                total_skipped=sum(skipped.values()), warnings=warnings)
