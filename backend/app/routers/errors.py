from datetime import date

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from . import DB, remove, require
from ..database import insert, rows, update
from ..models.schemas import CarelessCreate, CourseRef, ErrorCreate, ErrorPatch, ErrorStatus, ReviewRequest
from ..services.ebbinghaus import apply_review, create_schedule, reopen_schedule
from ..services.pdf_engine import export_errorbook_pdf

router = APIRouter()


@router.get("/errors")
def list_errors(conn: DB, course_id: str | None = None, status: ErrorStatus | None = None,
                error_type: str | None = None, due_only: bool = False):
    clauses, args = [], []
    for key, value in (("course_id", course_id), ("status", status), ("error_type", error_type)):
        if value is not None:
            clauses.append(f"{key}=?")
            args.append(value)
    if due_only:
        clauses.append("status='active' AND next_review_date<=?")
        args.append(date.today().isoformat())
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    return rows(conn, "SELECT * FROM error_items" + where + " ORDER BY course_id, CAST(substr(code,2) AS INTEGER)", args)


@router.post("/errors")
def create_error(body: ErrorCreate, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    require(conn, "courses", body.course_id)
    number = conn.execute("""
        SELECT COALESCE(MAX(CAST(substr(code,2) AS INTEGER)),0)+1
        FROM error_items WHERE course_id=?""", (body.course_id,)).fetchone()[0]
    schedule = create_schedule(date.today())
    return insert(conn, "error_items", code=f"E{number:03d}", ebbinghaus_schedule_json=schedule,
                  next_review_date=schedule[0]["due_date"], **body.model_dump(mode="json"))


@router.get("/courses/{course_id}/errorbook-pdf")
def errorbook(course_id: str, conn: DB):
    course = require(conn, "courses", course_id)
    result = export_errorbook_pdf(course_id, course["title"], list_errors(conn, course_id, "active"))
    if not result["pdf_available"]:
        return result
    return FileResponse(result["errorbook_pdf_path"], media_type="application/pdf",
                        filename=f"{course['title']}-错题本.pdf")


@router.post("/errors/export-pdf")
def export_book(body: CourseRef, conn: DB):
    return errorbook(body.course_id, conn)


@router.get("/errors/{error_id}")
def error_details(error_id: str, conn: DB):
    return require(conn, "error_items", error_id)


def _reopen_fields(item):
    schedule, due = reopen_schedule(item["ebbinghaus_schedule"], date.today())
    return dict(status="active", independent_correct_streak=0, next_review_date=due,
                ebbinghaus_schedule_json=schedule)


@router.post("/errors/{error_id}/reopen")
def reopen_error(error_id: str, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    item = require(conn, "error_items", error_id)
    return update(conn, "error_items", error_id, _reopen_fields(item))


@router.patch("/errors/{error_id}")
def edit_error(error_id: str, body: ErrorPatch, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    item = require(conn, "error_items", error_id)
    fields = body.model_dump(exclude_unset=True)
    if (item["status"] == "archived" and fields.get("status") == "active"
            and (not item["next_review_date"] or all(n["result"] is not None for n in item["ebbinghaus_schedule"]))):
        fields.update(_reopen_fields(item))
    return update(conn, "error_items", error_id, fields)


@router.delete("/errors/{error_id}")
def delete_error(error_id: str, conn: DB):
    return remove(conn, "error_items", error_id)


@router.post("/errors/{error_id}/review")
def review(error_id: str, body: ReviewRequest, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    item = require(conn, "error_items", error_id)
    if item["status"] == "archived":
        raise HTTPException(409, "此题已归档")
    try:
        result = apply_review(item["ebbinghaus_schedule"], body.result,
                              item["independent_correct_streak"], date.today())
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    fields = {k: result[k] for k in ("next_review_date", "independent_correct_streak", "status")}
    fields.update(ebbinghaus_schedule_json=result["schedule"], review_count=item["review_count"] + 1)
    return {**update(conn, "error_items", error_id, fields), **result}


@router.get("/careless-logs")
def list_logs(conn: DB, course_id: str | None = None):
    where = " WHERE course_id=?" if course_id is not None else ""
    return rows(conn, "SELECT * FROM careless_logs" + where + " ORDER BY created_at DESC",
                (course_id,) if where else ())


@router.post("/careless-logs")
def create_log(body: CarelessCreate, conn: DB):
    require(conn, "courses", body.course_id)
    log = insert(conn, "careless_logs", **body.model_dump())
    count = conn.execute("SELECT COUNT(*) FROM careless_logs WHERE course_id=? AND habit_label=?",
                         (body.course_id, body.habit_label)).fetchone()[0]
    return {**log, "habit_count": count, "alert": count >= 2}
