import json
import sqlite3
from collections.abc import Iterator
from contextlib import closing
from datetime import datetime, timezone
from uuid import uuid4

from .config import ensure_data_dirs, get_db_path

SCHEMA = """
CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, subject TEXT NOT NULL,
    level TEXT NOT NULL CHECK(level IN ('本科专业课','考研公共课','考研专业课','期末突击')),
    mode TEXT NOT NULL CHECK(mode IN ('self_study','exam_prep','review')),
    foundation TEXT NOT NULL CHECK(foundation IN ('zero','basic','sprint')),
    daily_minutes INTEGER DEFAULT 60, exam_date TEXT, target_goal TEXT, textbook_ref TEXT,
    sprint_override_json TEXT, default_format TEXT DEFAULT 'pdf', created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS chapters (
    id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    order_index INTEGER NOT NULL, title TEXT NOT NULL, week_range TEXT, milestone TEXT,
    status TEXT DEFAULT 'not_started' CHECK(status IN ('not_started','in_progress','needs_review','mastered')),
    notes TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS daily_tasks (
    id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    chapter_id TEXT REFERENCES chapters(id) ON DELETE SET NULL,
    day_label TEXT NOT NULL, scheduled_date TEXT NOT NULL, topic TEXT NOT NULL,
    estimated_minutes INTEGER DEFAULT 60, acceptance_criteria TEXT, is_sprint_task INTEGER DEFAULT 0,
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending','in_progress','pending_verification','completed')),
    handout_id TEXT REFERENCES handouts(id) ON DELETE SET NULL, created_at TEXT
);
CREATE TABLE IF NOT EXISTS handouts (
    id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    chapter_id TEXT REFERENCES chapters(id) ON DELETE SET NULL, day_label TEXT NOT NULL,
    kind TEXT DEFAULT 'handout' CHECK(kind IN ('handout','review','chapter_check','special')),
    title TEXT NOT NULL, markdown_content TEXT NOT NULL,
    mindmap_json TEXT, interactive_htmls_json TEXT, compact_pdf_path TEXT, loose_pdf_path TEXT,
    submissions_json TEXT, grading_json TEXT, status TEXT DEFAULT 'pending_verification',
    source_textbook_id TEXT REFERENCES textbooks(id) ON DELETE SET NULL,
    source_start_page INTEGER, source_end_page INTEGER, source_locator TEXT,
    created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS error_items (
    id TEXT PRIMARY KEY, code TEXT NOT NULL, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    chapter_name TEXT NOT NULL, error_type TEXT NOT NULL, source_ref TEXT, question_md TEXT NOT NULL,
    wrong_step TEXT, root_cause TEXT NOT NULL, correct_approach TEXT NOT NULL,
    adapted_questions_json TEXT, ebbinghaus_schedule_json TEXT NOT NULL, next_review_date TEXT,
    review_count INTEGER DEFAULT 0, independent_correct_streak INTEGER DEFAULT 0,
    status TEXT DEFAULT 'active' CHECK(status IN ('active','archived')),
    created_at TEXT, updated_at TEXT, UNIQUE(course_id, code)
);
CREATE TABLE IF NOT EXISTS careless_logs (
    id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    habit_label TEXT NOT NULL, source_ref TEXT, note TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS tutor_sessions (
    id TEXT PRIMARY KEY, course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK(kind IN ('socratic','exam_review')), title TEXT NOT NULL,
    stage INTEGER DEFAULT 1, question_md TEXT NOT NULL, student_draft TEXT, image_paths_json TEXT,
    messages_json TEXT NOT NULL, exam_analysis_json TEXT, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS textbooks (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    stored_filename TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    page_count INTEGER NOT NULL,
    toc_json TEXT,
    has_text_layer INTEGER DEFAULT 1,
    notes TEXT,
    created_at TEXT
);
CREATE TABLE IF NOT EXISTS study_logs (
    id TEXT PRIMARY KEY,
    log_date TEXT NOT NULL,
    course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    study_minutes INTEGER DEFAULT 0,
    mood_tag TEXT,
    summary TEXT NOT NULL,
    mastered_points_json TEXT,
    weak_points_json TEXT,
    next_focus TEXT,
    student_note TEXT,
    activity_snapshot_json TEXT,
    created_at TEXT,
    updated_at TEXT
);
CREATE TABLE IF NOT EXISTS handout_qa (
    id TEXT PRIMARY KEY,
    handout_id TEXT NOT NULL UNIQUE REFERENCES handouts(id) ON DELETE CASCADE,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    messages_json TEXT NOT NULL,
    created_at TEXT,
    updated_at TEXT
);
CREATE TABLE IF NOT EXISTS flashcards (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    chapter_id TEXT REFERENCES chapters(id) ON DELETE SET NULL,
    source_kind TEXT DEFAULT 'manual' CHECK(source_kind IN ('manual','handout','error','textbook','ai')),
    source_id TEXT,
    source_textbook_id TEXT REFERENCES textbooks(id) ON DELETE SET NULL,
    source_start_page INTEGER, source_end_page INTEGER, source_locator TEXT,
    front_md TEXT NOT NULL,
    back_md TEXT NOT NULL,
    hint_md TEXT,
    cloze_keywords_json TEXT,
    tags_json TEXT,
    ease_level INTEGER DEFAULT 0,
    review_count INTEGER DEFAULT 0,
    lapse_count INTEGER DEFAULT 0,
    streak INTEGER DEFAULT 0,
    next_review_date TEXT,
    last_reviewed_at TEXT,
    status TEXT DEFAULT 'active' CHECK(status IN ('active','mastered')),
    created_at TEXT,
    updated_at TEXT
);
CREATE TABLE IF NOT EXISTS flashcard_reviews (
    id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL REFERENCES flashcards(id) ON DELETE CASCADE,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    rating TEXT NOT NULL CHECK(rating IN ('forgot','vague','known')),
    reviewed_date TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS flashcard_reviews_date ON flashcard_reviews(reviewed_date, course_id);
CREATE INDEX IF NOT EXISTS flashcard_reviews_card ON flashcard_reviews(card_id, created_at DESC);
CREATE INDEX IF NOT EXISTS flashcards_due ON flashcards(course_id, status, next_review_date);
CREATE INDEX IF NOT EXISTS flashcards_source ON flashcards(source_kind, source_id);
CREATE INDEX IF NOT EXISTS errors_due ON error_items(status, next_review_date);
CREATE INDEX IF NOT EXISTS chapter_order ON chapters(course_id, order_index);
CREATE INDEX IF NOT EXISTS tasks_date ON daily_tasks(scheduled_date);
CREATE INDEX IF NOT EXISTS handout_chapter ON handouts(course_id, chapter_id, kind);
CREATE INDEX IF NOT EXISTS habit_count ON careless_logs(course_id, habit_label);
CREATE INDEX IF NOT EXISTS textbooks_course ON textbooks(course_id, created_at);
CREATE INDEX IF NOT EXISTS study_logs_date ON study_logs(log_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS study_logs_course ON study_logs(course_id, log_date DESC);
CREATE INDEX IF NOT EXISTS handout_qa_course ON handout_qa(course_id, updated_at DESC);
"""


def get_connection() -> sqlite3.Connection:
    ensure_data_dirs()
    conn = sqlite3.connect(get_db_path(), timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def _ensure_columns(conn) -> None:
    source_columns = {
        "source_textbook_id": "TEXT REFERENCES textbooks(id) ON DELETE SET NULL",
        "source_start_page": "INTEGER", "source_end_page": "INTEGER", "source_locator": "TEXT",
    }
    for table in ("handouts", "flashcards"):
        existing = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
        for name, definition in source_columns.items():
            if name not in existing:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")


def init_db() -> None:
    with closing(get_connection()) as conn, conn:
        conn.executescript(SCHEMA)
        conn.execute("BEGIN IMMEDIATE")
        _ensure_columns(conn)


def get_db() -> Iterator[sqlite3.Connection]:
    with closing(get_connection()) as conn, conn:
        yield conn


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def record(row: sqlite3.Row) -> dict:
    data = dict(row)
    for key, value in row_dict_json_fields(data):
        data[key[:-5]] = json.loads(value) if value is not None else None
    if "is_sprint_task" in data:
        data["is_sprint_task"] = bool(data["is_sprint_task"])
    if "has_text_layer" in data:
        data["has_text_layer"] = bool(data["has_text_layer"])
    return data


def row_dict_json_fields(data: dict) -> list:
    return [(key, value) for key, value in data.items() if key.endswith("_json")]


def rows(conn, sql: str, params=()) -> list[dict]:
    return [record(row) for row in conn.execute(sql, params)]


def _values(data: dict) -> dict:
    return {k: json.dumps(v, ensure_ascii=False) if k.endswith("_json") and v is not None else v
            for k, v in data.items()}


# SQL identifiers here come only from internal table names and declared schema fields.
def insert(conn, table: str, **fields) -> dict:
    fields.setdefault("id", uuid4().hex)
    timestamp = now()
    if table != "chapters":
        fields.setdefault("created_at", timestamp)
    if table not in ("daily_tasks", "careless_logs", "textbooks", "flashcard_reviews"):
        fields.setdefault("updated_at", timestamp)
    columns = ", ".join(fields)
    params = ", ".join(":" + k for k in fields)
    return record(conn.execute(
        f"INSERT INTO {table} ({columns}) VALUES ({params}) RETURNING *", _values(fields)
    ).fetchone())


def update(conn, table: str, item_id: str, fields: dict) -> dict:
    if table != "daily_tasks":
        fields["updated_at"] = now()
    if not fields:
        return record(conn.execute(f"SELECT * FROM {table} WHERE id=?", (item_id,)).fetchone())
    columns = ", ".join(f"{k}=:{k}" for k in fields)
    return record(conn.execute(
        f"UPDATE {table} SET {columns} WHERE id=:id RETURNING *", dict(_values(fields), id=item_id)
    ).fetchone())
