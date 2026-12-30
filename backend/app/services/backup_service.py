import json
import re
import sqlite3
from datetime import date
from urllib.parse import urlsplit

from fastapi import HTTPException

from ..config import get_exports_dir
from ..database import now
from ..models.schemas import ApiEndpointCreate, ProviderSettings
from .document_parser import is_allowed_stored_filename
from .seed_demo import mark_demo_dismissed

BACKUP_TABLES = (
    "courses", "chapters", "handouts", "daily_tasks", "error_items", "careless_logs",
    "tutor_sessions", "textbooks", "study_logs", "handout_qa", "flashcards", "app_settings",
)
FORMAT = "teach-your-self-backup"
SCHEMA_VERSION = 1
MAX_ROWS = 20_000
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


def export_backup(conn, include_settings):
    conn.execute("BEGIN")
    tables = {}
    for table in BACKUP_TABLES:
        if table == "app_settings" and not include_settings:
            tables[table] = []
            continue
        data = [dict(row) for row in conn.execute(f"SELECT * FROM {table}")]
        if table == "app_settings":
            try:
                data = [clean for row in data if (clean := _sanitize_setting(row)) is not None]
            except (ValueError, TypeError, AttributeError):
                raise HTTPException(422, "设置无法安全脱敏，请检查设置后重试") from None
        tables[table] = data
    return dict(format=FORMAT, schema_version=SCHEMA_VERSION, exported_at=now(),
                sanitized=True, counts=_counts(tables), tables=tables)


def _validate_row(table, raw, columns):
    if not isinstance(raw, dict):
        raise ValueError
    row = {}
    for column in columns:
        name = column["name"]
        value = raw.get(name)
        if column["pk"] and (not isinstance(value, str) or not value.strip()):
            raise ValueError
        if column["notnull"] and value is None and column["dflt_value"] is None:
            raise ValueError
        if name not in raw:
            continue
        if value is not None:
            if column["type"] == "INTEGER":
                if not isinstance(value, int) or not -(2**63) <= value < 2**63:
                    raise ValueError
            elif not isinstance(value, str):
                raise ValueError
            if name.endswith("_json"):
                parsed = json.loads(value)
                if name in {"toc_json", "messages_json", "ebbinghaus_schedule_json"} and (
                        not isinstance(parsed, list) or any(not isinstance(item, dict) for item in parsed)):
                    raise ValueError
                if name in {"tags_json", "cloze_keywords_json"} and (
                        not isinstance(parsed, list) or any(not isinstance(item, str) for item in parsed)):
                    raise ValueError
            if name.endswith("_date"):
                date.fromisoformat(value)
        row[name] = value

    # IDs and stored filenames must stay single path components.
    if table in ("courses", "handouts") and re.search(r"[/\\:\x00]", row["id"]):
        raise ValueError
    if table == "textbooks" and not is_allowed_stored_filename(row["stored_filename"]):
        raise ValueError
    if table == "handouts":
        for layout in ("compact", "loose"):
            key = f"{layout}_pdf_path"
            expected = get_exports_dir() / f"handout_{row['id']}" / f"{layout}.pdf"
            if row.get(key) and row[key] != str(expected):
                row[key] = None  # Regenerate stale machine-specific cache paths on demand.
    if table == "flashcards":
        if not 0 <= row.get("ease_level", 0) <= 5:
            raise ValueError
        if any(row.get(k, 0) < 0 for k in ("review_count", "lapse_count", "streak")):
            raise ValueError
    return row


def validate_backup(conn, backup):
    if (not isinstance(backup, dict) or backup.get("format") != FORMAT
            or type(backup.get("schema_version")) is not int or backup["schema_version"] != SCHEMA_VERSION
            or not isinstance(backup.get("tables"), dict)):
        raise HTTPException(422, "备份格式或版本不正确")
    raw = backup["tables"]
    if any(key not in BACKUP_TABLES or not isinstance(data, list) for key, data in raw.items()):
        raise HTTPException(422, "备份包含未知表或无效的表数据")
    if sum(map(len, raw.values())) > MAX_ROWS:
        raise HTTPException(422, "单次备份最多支持 20000 条记录")
    tables = {}
    for table in BACKUP_TABLES:
        columns = conn.execute(f"PRAGMA table_info({table})").fetchall()
        try:
            tables[table] = [_validate_row(table, record, columns) for record in raw.get(table, [])]
            if table == "app_settings":
                for row in tables[table]:
                    clean = _sanitize_setting(row)
                    if clean is not None:
                        row.update(clean)
        except (ValueError, TypeError, AttributeError, RecursionError):
            raise HTTPException(422, f"备份中 {table} 的记录格式不正确") from None
    return tables, [_BOOK_WARNING] if tables["textbooks"] else []


def preview_backup(conn, backup):
    conn.execute("BEGIN")
    tables, warnings = validate_backup(conn, backup)
    current = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in BACKUP_TABLES}
    return dict(valid=True, exported_at=backup.get("exported_at"), sanitized=backup.get("sanitized") is True,
                counts=_counts(tables), current_counts=current, warnings=warnings)


def import_backup(conn, body):
    tables, warnings = validate_backup(conn, body.backup)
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
            for table, records in tables.items():
                for row in records:
                    if table == "app_settings" and (_secret(row["key"]) or (
                            body.preserve_api_settings and row["key"] == "ai_providers")):
                        skipped[table] += 1
                        continue
                    # Only PRAGMA-listed columns survive validation.
                    columns = ", ".join(row)
                    placeholders = ", ".join("?" for _ in row)
                    cursor = conn.execute(f"{verb} INTO {table} ({columns}) VALUES ({placeholders})",
                                          tuple(row.values()))
                    imported[table] += cursor.rowcount
                    skipped[table] += 1 - cursor.rowcount
            if imported["courses"]:
                mark_demo_dismissed(conn)
    except sqlite3.Error:
        raise HTTPException(422, "备份记录违反数据库约束或无法写入，已撤销本次导入") from None
    return dict(mode=body.mode, imported=imported, skipped=skipped, total_imported=sum(imported.values()),
                total_skipped=sum(skipped.values()), warnings=warnings)
