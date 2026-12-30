from fastapi import APIRouter

from . import DB, check_links, remove, require
from .textbooks import _serialize as serialize_textbook
from ..config import get_textbooks_dir
from ..database import insert, rows, update
from ..models.schemas import (
    ChapterCreate, ChapterPatch, CourseCreate, CoursePatch, SprintOverride, TaskCreate, TaskPatch,
)
from ..services.learning_memory import summarize_memory_counts
from ..services.seed_demo import CS, MATH, mark_demo_dismissed

router = APIRouter()


@router.get("/courses")
def list_courses(conn: DB):
    return rows(conn, "SELECT * FROM courses ORDER BY created_at, id")


@router.post("/courses")
def create_course(body: CourseCreate, conn: DB):
    return insert(conn, "courses", **body.model_dump(mode="json"))


@router.get("/courses/{course_id}")
def course_details(course_id: str, conn: DB):
    course = require(conn, "courses", course_id)
    course["chapters"] = rows(conn, "SELECT * FROM chapters WHERE course_id=? ORDER BY order_index", (course_id,))
    course["tasks"] = rows(conn, """
        SELECT * FROM daily_tasks WHERE course_id=? ORDER BY scheduled_date, day_label""", (course_id,))
    books = rows(conn, "SELECT * FROM textbooks WHERE course_id=? ORDER BY created_at DESC", (course_id,))
    course["textbooks"] = [serialize_textbook(book) for book in books]
    course["memory_summary"] = summarize_memory_counts(conn, course_id)
    course["recent_socratic"] = rows(
        conn,
        """SELECT id, course_id, kind, title, stage, question_md, created_at, updated_at
           FROM tutor_sessions WHERE course_id=? AND kind='socratic'
           ORDER BY updated_at DESC LIMIT 6""",
        (course_id,),
    )
    course["recent_study_logs"] = rows(
        conn,
        """SELECT id, log_date, course_id, title, study_minutes, mood_tag, summary,
                  mastered_points_json, weak_points_json, next_focus, created_at
           FROM study_logs WHERE course_id=? OR course_id IS NULL
           ORDER BY log_date DESC, created_at DESC LIMIT 5""",
        (course_id,),
    )
    return course


@router.patch("/courses/{course_id}")
def edit_course(course_id: str, body: CoursePatch, conn: DB):
    require(conn, "courses", course_id)
    return update(conn, "courses", course_id, body.model_dump(mode="json", exclude_unset=True))


@router.delete("/courses/{course_id}")
def delete_course(course_id: str, conn: DB):
    books = rows(conn, "SELECT stored_filename FROM textbooks WHERE course_id=?", (course_id,))
    deleted = remove(conn, "courses", course_id)
    if course_id in (MATH, CS):
        mark_demo_dismissed(conn, True)
    base = get_textbooks_dir().resolve()
    for book in books:
        path = (base / book["stored_filename"]).resolve()
        if path.is_relative_to(base):
            path.unlink(missing_ok=True)
    return deleted


@router.post("/courses/{course_id}/sprint-override")
def set_sprint(course_id: str, body: SprintOverride, conn: DB):
    require(conn, "courses", course_id)
    override = None
    if body.active and not body.clear:
        override = body.model_dump(mode="json", exclude_none=True, exclude={"clear"})
    return update(conn, "courses", course_id, {"sprint_override_json": override})


@router.post("/courses/{course_id}/chapters")
def create_chapter(course_id: str, body: ChapterCreate, conn: DB):
    require(conn, "courses", course_id)
    return insert(conn, "chapters", course_id=course_id, **body.model_dump())


@router.patch("/chapters/{chapter_id}")
def edit_chapter(chapter_id: str, body: ChapterPatch, conn: DB):
    require(conn, "chapters", chapter_id)
    return update(conn, "chapters", chapter_id, body.model_dump(exclude_unset=True))


@router.delete("/chapters/{chapter_id}")
def delete_chapter(chapter_id: str, conn: DB):
    return remove(conn, "chapters", chapter_id)


@router.post("/courses/{course_id}/tasks")
def create_task(course_id: str, body: TaskCreate, conn: DB):
    require(conn, "courses", course_id)
    data = body.model_dump(mode="json")
    check_links(conn, course_id, data)
    return insert(conn, "daily_tasks", course_id=course_id, **data)


@router.patch("/tasks/{task_id}")
def edit_task(task_id: str, body: TaskPatch, conn: DB):
    task = require(conn, "daily_tasks", task_id)
    data = body.model_dump(mode="json", exclude_unset=True)
    check_links(conn, task["course_id"], data)
    return update(conn, "daily_tasks", task_id, data)


@router.delete("/tasks/{task_id}")
def delete_task(task_id: str, conn: DB):
    return remove(conn, "daily_tasks", task_id)
