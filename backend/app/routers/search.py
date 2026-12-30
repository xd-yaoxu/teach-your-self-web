import json
import re
from dataclasses import dataclass

from fastapi import APIRouter, Query

from . import DB

router = APIRouter()


@dataclass(frozen=True)
class SearchType:
    table: str
    badge: str
    route: str
    title: str
    metadata: tuple[str, ...]
    content: tuple[str, ...]


_TYPES = {
    "course": SearchType("courses", "课程", "courses", "title",
                         ("subject", "textbook_ref"), ("target_goal",)),
    "handout": SearchType("handouts", "讲义", "handouts", "title",
                          ("day_label",), ("markdown_content",)),
    "error": SearchType("error_items", "错题", "errors", "code",
                        ("chapter_name", "error_type"), ("question_md", "wrong_step", "root_cause", "correct_approach")),
    "flashcard": SearchType("flashcards", "闪卡", "flashcards", "front_md",
                            ("tags_json", "cloze_keywords_json"), ("back_md", "hint_md")),
    "socratic": SearchType("tutor_sessions", "导学", "socratic", "title",
                           (), ("question_md", "student_draft", "messages_json")),
    "exam_review": SearchType("tutor_sessions", "复盘", "exam", "title",
                              (), ("question_md", "exam_analysis_json")),
    "study_log": SearchType("study_logs", "记录", "logs", "title",
                            ("mastered_points_json", "weak_points_json"), ("summary", "next_focus", "student_note")),
    "textbook": SearchType("textbooks", "教材", "courses", "title",
                           ("original_filename", "toc_json"), ("notes",)),
}
_RECENT = {"handout", "error", "flashcard", "socratic", "course", "study_log"}


def _candidates(conn, kind, spec, course_id, recent_limit):
    # All identifiers are from the fixed type definitions above.
    columns = ", ".join(f"t.{name}" for name in (spec.title, *spec.metadata, *spec.content))
    link = "t.id" if kind == "course" else "t.course_id"
    timestamp = "t.created_at" if kind == "textbook" else "COALESCE(t.updated_at, t.created_at)"
    sql = f"""SELECT t.id, {link} AS course_id, c.title AS course_title, {timestamp} AS updated_at, {columns}
              FROM {spec.table} t LEFT JOIN courses c ON c.id={link} WHERE 1=1"""
    params = []
    if course_id is not None:
        sql += f" AND {link}=?"
        params.append(course_id)
    if spec.table == "tutor_sessions":
        sql += " AND t.kind=?"
        params.append(kind)
    if recent_limit:
        sql += " ORDER BY updated_at DESC LIMIT ?"
        params.append(recent_limit)
    return conn.execute(sql, params)


def _strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, (list, dict)):
        for child in value.values() if isinstance(value, dict) else value:
            yield from _strings(child)


def _snippet(value, needle):
    text = " ".join(re.sub(r"<[^<>\n]{1,120}>|\*\*|~~~", "", value).split())
    match = max(0, text.casefold().find(" ".join(needle.split())))
    start = max(0, min(match - 30, len(text) - 90))
    end = start + max(90, len(needle) + 30)
    return ("…" if start else "") + text[start:end] + ("…" if end < len(text) else "")


def _match(row, spec, needle):
    if not needle:
        return 0, _snippet(row[spec.content[0]] or row[spec.title], "")
    best_score, snippet = 0, ""
    for score, fields in ((3, (spec.title,)), (2, spec.metadata), (1, spec.content)):
        for field in fields:
            value = row[field]
            if not value:
                continue
            if field.endswith("_json"):
                value = json.loads(value)
            if field == "toc_json":
                for entry in value or []:
                    if isinstance(entry, dict) and needle in str(entry.get("title", "")).casefold():
                        title = _snippet(str(entry["title"]), needle)
                        return max(2, best_score), f"目录命中：{title} (P{entry.get('page', '?')})"
                continue
            for text in _strings(value):
                if needle in text.casefold():
                    if score > best_score:
                        best_score, snippet = score, _snippet(text, needle)
                    if spec.table != "textbooks":
                        return best_score, snippet
                    break
    return best_score, snippet


def _item(kind, spec, row, snippet):
    title = row[spec.title]
    subtitle = row["course_title"] or ""
    route = f"#/{spec.route}/{row['id']}"
    if kind == "course":
        subtitle = row["subject"]
    elif kind == "handout":
        subtitle += f" · {row['day_label']}"
    elif kind == "error":
        title += f" · {row['error_type']}"
        subtitle += f" · {row['chapter_name']}"
    elif kind == "study_log":
        route = f"#/logs?course={row['course_id']}" if row["course_id"] else "#/logs"
    elif kind == "textbook":
        route = f"#/courses/{row['course_id']}"
    return dict(type=kind, id=row["id"], title=_snippet(title, ""), subtitle=subtitle, snippet=snippet,
                course_id=row["course_id"], course_title=row["course_title"], badge=spec.badge,
                route=route, updated_at=row["updated_at"])


@router.get("/search")
def search(conn: DB, q: str = "", course_id: str | None = None, types: str | None = None,
           limit: int = Query(30, ge=1, le=60)):
    query = q.strip()
    needle = query.casefold()
    selected = {name.strip() for name in types.split(",")} if types else set(_TYPES)
    if not query:
        selected &= _RECENT
        limit = min(limit, 12)
    counts = dict.fromkeys(_TYPES, 0)
    results = []
    conn.execute("BEGIN")
    for kind, spec in _TYPES.items():
        if kind not in selected:
            continue
        for row in _candidates(conn, kind, spec, course_id, limit if not query else None):
            score, snippet = _match(row, spec, needle)
            if query and not score:
                continue
            results.append((score, _item(kind, spec, row, snippet)))
    results.sort(key=lambda pair: (pair[0], pair[1]["updated_at"] or ""), reverse=True)
    if not query:
        results = results[:limit]
    for _, item in results:
        counts[item["type"]] += 1
    return dict(query=query, recent=not query, total=len(results), counts=counts,
                items=[item for _, item in results[:limit]])
