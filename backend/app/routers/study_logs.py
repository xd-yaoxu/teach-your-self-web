from datetime import date

from fastapi import APIRouter, Query

from . import DB, remove, require
from .ai_workflows import run_workflow
from ..database import insert, rows, update
from ..models.schemas import GenerateStudyLog, StudyLogCreate, StudyLogPatch, StudyLogResult
from ..services.learning_memory import (
    build_all_courses_overview,
    build_course_study_overview,
    build_draft_from_activity,
    collect_day_activity,
)
from ..services.prompt_builder import build_study_log_prompt

router = APIRouter()


def _attach_course_titles(conn, items: list[dict]) -> list[dict]:
    titles = {
        row["id"]: row["title"]
        for row in conn.execute("SELECT id, title FROM courses").fetchall()
    }
    for item in items:
        cid = item.get("course_id")
        item["course_title"] = titles.get(cid, "全学科综合") if cid else "全学科综合"
    return items


@router.get("/study-logs")
def list_study_logs(
    conn: DB,
    course_id: str | None = None,
    limit: int = Query(40, ge=1, le=200),
):
    if course_id:
        items = rows(
            conn,
            """SELECT * FROM study_logs
               WHERE course_id = ? OR course_id IS NULL
               ORDER BY log_date DESC, created_at DESC LIMIT ?""",
            (course_id, limit),
        )
    else:
        items = rows(
            conn,
            "SELECT * FROM study_logs ORDER BY log_date DESC, created_at DESC LIMIT ?",
            (limit,),
        )
    return _attach_course_titles(conn, items)


@router.get("/study-logs/overview")
def all_courses_overview(conn: DB):
    return build_all_courses_overview(conn)


@router.get("/courses/{course_id}/study-overview")
def course_study_overview(course_id: str, conn: DB):
    require(conn, "courses", course_id)
    return build_course_study_overview(conn, course_id)


@router.get("/study-logs/today-activity")
def today_activity(
    conn: DB,
    log_date: date | None = None,
    course_id: str | None = None,
):
    if course_id:
        require(conn, "courses", course_id)
    target_day = (log_date or date.today()).isoformat()
    activity = collect_day_activity(conn, target_day, course_id)
    draft = build_draft_from_activity(activity)
    existing = rows(
        conn,
        """SELECT * FROM study_logs
           WHERE log_date = ? AND (? IS NULL OR course_id = ? OR course_id IS NULL)
           ORDER BY created_at DESC""",
        (target_day, course_id, course_id),
    )
    return {
        "activity": activity,
        "draft": draft,
        "existing_logs": _attach_course_titles(conn, existing),
    }


@router.post("/study-logs")
def create_study_log(body: StudyLogCreate, conn: DB):
    if body.course_id:
        require(conn, "courses", body.course_id)
    day_str = (body.log_date or date.today()).isoformat()
    snapshot = body.activity_snapshot
    if snapshot is None:
        snapshot = collect_day_activity(conn, day_str, body.course_id)
    saved = insert(
        conn,
        "study_logs",
        log_date=day_str,
        course_id=body.course_id,
        title=body.title,
        study_minutes=body.study_minutes,
        mood_tag=body.mood_tag.strip() if body.mood_tag and body.mood_tag.strip() else None,
        summary=body.summary,
        mastered_points_json=[p.strip() for p in body.mastered_points if p.strip()],
        weak_points_json=[p.strip() for p in body.weak_points if p.strip()],
        next_focus=body.next_focus.strip() if body.next_focus and body.next_focus.strip() else None,
        student_note=body.student_note.strip() if body.student_note and body.student_note.strip() else None,
        activity_snapshot_json=snapshot,
    )
    return _attach_course_titles(conn, [saved])[0]


@router.patch("/study-logs/{log_id}")
def edit_study_log(log_id: str, body: StudyLogPatch, conn: DB):
    require(conn, "study_logs", log_id)
    data = body.model_dump(mode="json", exclude_unset=True)
    if data.get("course_id"):
        require(conn, "courses", data["course_id"])
    fields: dict = {}
    for key in ("log_date", "course_id", "title", "study_minutes", "mood_tag", "summary", "next_focus", "student_note"):
        if key in data:
            fields[key] = data[key]
    if "mastered_points" in data:
        fields["mastered_points_json"] = [p.strip() for p in (data["mastered_points"] or []) if str(p).strip()]
    if "weak_points" in data:
        fields["weak_points_json"] = [p.strip() for p in (data["weak_points"] or []) if str(p).strip()]
    if "activity_snapshot" in data:
        fields["activity_snapshot_json"] = data["activity_snapshot"]
    saved = update(conn, "study_logs", log_id, fields)
    return _attach_course_titles(conn, [saved])[0]


@router.delete("/study-logs/{log_id}")
def delete_study_log(log_id: str, conn: DB):
    return remove(conn, "study_logs", log_id)


@router.post("/ai/study-logs/summarize")
async def summarize_study_log(body: GenerateStudyLog, conn: DB):
    if body.course_id:
        require(conn, "courses", body.course_id)
    day_str = (body.log_date or date.today()).isoformat()
    activity = collect_day_activity(conn, day_str, body.course_id)
    if body.course_id:
        recent_rows = rows(
            conn,
            """SELECT log_date, title, summary, weak_points_json, next_focus
               FROM study_logs
               WHERE course_id = ? OR course_id IS NULL
               ORDER BY log_date DESC, created_at DESC LIMIT 3""",
            (body.course_id,),
        )
    else:
        recent_rows = rows(
            conn,
            """SELECT log_date, title, summary, weak_points_json, next_focus
               FROM study_logs ORDER BY log_date DESC, created_at DESC LIMIT 3""",
        )
    recent_brief = [
        {
            "log_date": r["log_date"],
            "title": r["title"],
            "summary": r["summary"],
            "weak_points": r.get("weak_points") or [],
            "next_focus": r.get("next_focus"),
        }
        for r in recent_rows
    ]
    req = build_study_log_prompt(
        activity=activity,
        student_note=body.student_note,
        recent_logs=recent_brief,
        mood_tag=body.mood_tag,
        study_minutes=body.study_minutes,
    )
    meta, result = await run_workflow(conn, body, req, StudyLogResult)
    if result is None:
        return meta

    conn.execute("BEGIN IMMEDIATE")
    if body.course_id:
        require(conn, "courses", body.course_id)
    minutes = (
        body.study_minutes
        if body.study_minutes is not None
        else (result.study_minutes if result.study_minutes is not None else activity["estimated_minutes"])
    )
    mood = (body.mood_tag or result.mood_tag or "").strip() or None
    saved = insert(
        conn,
        "study_logs",
        log_date=day_str,
        course_id=body.course_id,
        title=result.title,
        study_minutes=minutes,
        mood_tag=mood,
        summary=result.summary,
        mastered_points_json=[p.strip() for p in result.mastered_points if p.strip()],
        weak_points_json=[p.strip() for p in result.weak_points if p.strip()],
        next_focus=result.next_focus.strip() or None,
        student_note=body.student_note.strip() if body.student_note and body.student_note.strip() else None,
        activity_snapshot_json=activity,
    )
    saved = _attach_course_titles(conn, [saved])[0]
    return {**meta, "study_log": saved, "activity": activity}
