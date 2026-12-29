from datetime import date
from pathlib import Path
from uuid import uuid4

import pymupdf
from fastapi import APIRouter, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import ValidationError

from . import DB, remove, require
from .ai_workflows import IMAGE_TYPES, MAX_IMAGE_SIZE, run_workflow, uploaded_image
from ..config import get_uploads_dir
from ..database import insert, rows, update
from ..models.schemas import (
    ErrorFields, ExamResult, ExamReview, ImportErrors, SessionKind, SocraticReply, SocraticStart,
    TutorResult, TutorSessionPatch,
)
from ..services.ebbinghaus import create_schedule
from ..services.learning_memory import build_course_memory
from ..services.prompt_builder import build_exam_review_prompt, build_socratic_prompt

router = APIRouter(prefix="/tutor")
MAX_PDF_SIZE = 25 * 1024 * 1024
MAX_PDF_PAGES = 20
MAX_PDF_DIM = 2000


def _render_pdf_to_images(data: bytes, directory: Path) -> list[dict]:
    if not data.startswith(b"%PDF-"):
        raise HTTPException(400, "PDF 文件头无效，请确认是有效的 PDF 文件")
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception:
        raise HTTPException(400, "无法解析该 PDF 文件，请检查文件是否损坏") from None

    written: list[Path] = []
    try:
        if doc.needs_pass:
            raise HTTPException(400, "PDF 已加密，请先取消密码保护后再上传")
        page_count = len(doc)
        if page_count == 0:
            raise HTTPException(400, "PDF 中没有任何页面")
        if page_count > MAX_PDF_PAGES:
            raise HTTPException(413, f"单份 PDF 最多支持 {MAX_PDF_PAGES} 页（当前 {page_count} 页），请拆分后上传")

        directory.mkdir(parents=True, exist_ok=True)
        pages: list[dict] = []
        for idx, page in enumerate(doc, 1):
            rect = page.rect
            longest = max(rect.width, rect.height, 1.0)
            scale = min(150.0 / 72.0, MAX_PDF_DIM / longest)
            pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), colorspace=pymupdf.csRGB, alpha=False)
            jpeg = pix.tobytes("jpeg", jpg_quality=88)
            if len(jpeg) > MAX_IMAGE_SIZE:
                jpeg = pix.tobytes("jpeg", jpg_quality=72)
            if len(jpeg) > MAX_IMAGE_SIZE:
                raise HTTPException(413, f"PDF 第 {idx} 页图像过大，请降低扫描分辨率后重试")
            filename = uuid4().hex + ".jpg"
            target = directory / filename
            target.write_bytes(jpeg)
            written.append(target)
            pages.append({
                "filename": filename,
                "url": f"/api/tutor/uploads/{filename}",
                "mime_type": "image/jpeg",
                "size": len(jpeg),
                "page": idx,
            })
        return pages
    except HTTPException:
        for path in written:
            path.unlink(missing_ok=True)
        raise
    except Exception:
        for path in written:
            path.unlink(missing_ok=True)
        raise HTTPException(400, "PDF 转图片失败，请重新导出或拍照上传") from None
    finally:
        doc.close()


@router.post("/uploads")
async def upload(file: UploadFile):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix == ".pdf":
        data = await file.read(MAX_PDF_SIZE + 1)
        if len(data) > MAX_PDF_SIZE:
            raise HTTPException(413, "单份 PDF 不能超过 25 MB")
        pages = _render_pdf_to_images(data, get_uploads_dir())
        first = pages[0]
        return {
            **first,
            "source_type": "pdf",
            "page_count": len(pages),
            "pages": pages,
        }
    if suffix not in IMAGE_TYPES:
        raise HTTPException(400, "只支持 PNG、JPEG、WebP 图片或 PDF 扫描件")
    data = await file.read(MAX_IMAGE_SIZE + 1)
    if len(data) > MAX_IMAGE_SIZE:
        raise HTTPException(413, "单张图片不能超过 10 MB")
    signatures = {
        "image/png": data.startswith(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg": data.startswith(b"\xff\xd8\xff"),
        "image/webp": data.startswith(b"RIFF") and data[8:12] == b"WEBP",
    }
    mime = IMAGE_TYPES[suffix]
    if not signatures[mime]:
        raise HTTPException(400, "图片内容与扩展名不符")
    filename = uuid4().hex + suffix
    directory = get_uploads_dir()
    directory.mkdir(parents=True, exist_ok=True)
    (directory / filename).write_bytes(data)
    return {
        "filename": filename,
        "url": f"/api/tutor/uploads/{filename}",
        "mime_type": mime,
        "size": len(data),
        "source_type": "image",
    }


@router.get("/uploads/{filename}")
def get_upload(filename: str):
    path, mime = uploaded_image(filename)
    return FileResponse(path, media_type=mime, headers={"X-Content-Type-Options": "nosniff"})


@router.get("/sessions")
def sessions(conn: DB, kind: SessionKind | None = None, course_id: str | None = None):
    return rows(conn, """SELECT * FROM tutor_sessions WHERE (? IS NULL OR kind=?)
                       AND (? IS NULL OR course_id=?) ORDER BY updated_at DESC""",
                (kind, kind, course_id, course_id))


@router.get("/sessions/{session_id}")
def session_details(session_id: str, conn: DB):
    return require(conn, "tutor_sessions", session_id)


@router.patch("/sessions/{session_id}")
def edit_session(session_id: str, body: TutorSessionPatch, conn: DB):
    require(conn, "tutor_sessions", session_id)
    data = body.model_dump(exclude_unset=True)
    if data.get("course_id"):
        require(conn, "courses", data["course_id"])
    return update(conn, "tutor_sessions", session_id, data)


@router.delete("/sessions/{session_id}")
def delete_session(session_id: str, conn: DB):
    return remove(conn, "tutor_sessions", session_id)


def _session(conn, session_id, kind):
    item = require(conn, "tutor_sessions", session_id)
    if item["kind"] != kind:
        raise HTTPException(409, "会话类型不符")
    return item


def _turn(message, reply, stage):
    return [{"role": "user", "content": message, "stage": stage},
            {"role": "assistant", "content": reply["reply_md"], "stage": stage,
             "interactive_html": reply["interactive_html"], "suggest_error_book": reply["suggest_error_book"]}]


def _new_session(conn, course_id, **fields):
    conn.execute("BEGIN IMMEDIATE")
    if course_id:
        require(conn, "courses", course_id)
    return insert(conn, "tutor_sessions", course_id=course_id, **fields)


@router.post("/socratic/start")
async def start(body: SocraticStart, conn: DB):
    if body.course_id:
        require(conn, "courses", body.course_id)
    if not body.question_md.strip() and not body.image_filenames:
        raise HTTPException(422, "请提供题目或图片")
    stage = 3 if body.direct_full else 1
    learning_memory = build_course_memory(conn, body.course_id) if body.course_id else None
    req = build_socratic_prompt(
        body.question_md, body.student_draft, stage, [], None, bool(body.image_filenames), learning_memory
    )
    meta, result = await run_workflow(conn, body, req, TutorResult, body.image_filenames)
    if result is None:
        return meta
    reply = result.model_dump()
    session = _new_session(conn, body.course_id, kind="socratic", stage=stage,
                           title=body.title.strip() or body.question_md.strip()[:40] or "图片答疑",
                           question_md=body.question_md, student_draft=body.student_draft,
                           image_paths_json=body.image_filenames,
                           messages_json=_turn(body.question_md, reply, stage))
    return {**meta, "session": session, "reply": reply}


@router.post("/socratic/{session_id}/reply")
async def reply_to_session(session_id: str, body: SocraticReply, conn: DB):
    session = _session(conn, session_id, "socratic")
    stage = 3 if body.request_full_solution else min(session["stage"] + 1, 3)
    images = session["image_paths"] or []
    learning_memory = (
        build_course_memory(conn, session["course_id"], exclude_session_id=session_id)
        if session.get("course_id")
        else None
    )
    req = build_socratic_prompt(
        session["question_md"], session["student_draft"], stage,
        session["messages"], body.message, bool(images), learning_memory
    )
    meta, result = await run_workflow(conn, body, req, TutorResult, images)
    if result is None:
        return meta
    reply = result.model_dump()
    conn.execute("BEGIN IMMEDIATE")
    if require(conn, "tutor_sessions", session_id)["updated_at"] != session["updated_at"]:
        raise HTTPException(409, "会话已更新，请刷新后重试")
    messages = session["messages"] + _turn(body.message, reply, stage)
    saved = update(conn, "tutor_sessions", session_id, dict(stage=stage, messages_json=messages))
    return {**meta, "session": saved, "reply": reply}


@router.post("/exam-review")
async def exam_review(body: ExamReview, conn: DB):
    course = require(conn, "courses", body.course_id) if body.course_id else {}
    if not body.exam_text.strip() and not body.image_filenames:
        raise HTTPException(422, "请提供试卷文字或图片")
    learning_memory = build_course_memory(conn, body.course_id) if body.course_id else None
    req = build_exam_review_prompt(course.get("title", ""), body.title, body.exam_text,
                                   body.score_info, bool(body.image_filenames), learning_memory)
    meta, result = await run_workflow(conn, body, req, ExamResult, body.image_filenames)
    if result is None:
        return meta
    analysis = result.model_dump(exclude_unset=True)
    session = _new_session(conn, body.course_id, kind="exam_review", title=body.title,
                           question_md=body.exam_text, student_draft=body.score_info,
                           image_paths_json=body.image_filenames, messages_json=[], exam_analysis_json=analysis)
    return {**meta, "session": session, "analysis": analysis}


@router.post("/exam-review/{session_id}/import-errors")
def import_errors(session_id: str, body: ImportErrors, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    session = _session(conn, session_id, "exam_review")
    require(conn, "courses", body.course_id)
    if session["course_id"] and session["course_id"] != body.course_id:
        raise HTTPException(422, "复盘会话不属于此课程")
    selected = body.items
    if selected is None:
        candidates = session["exam_analysis"]["candidate_errors"]
        try:
            selected = [candidates[i] for i in dict.fromkeys(body.selected_indices)]
        except IndexError:
            raise HTTPException(422, "候选题序号超出范围") from None
    number = conn.execute("""SELECT COALESCE(MAX(CAST(substr(code,2) AS INTEGER)),0)
                             FROM error_items WHERE course_id=?""", (body.course_id,)).fetchone()[0]
    created = []
    schedule = create_schedule(date.today())
    for item in selected:
        category = str(item.get("error_type", "")).lower()
        if item.get("is_careless") or "粗心" in category or category == "careless":
            continue
        fields = {k: item[k] for k in ErrorFields.model_fields if k in item}
        if "adapted_questions" in item:
            fields["adapted_questions"] = item["adapted_questions"]
        fields.setdefault("source_ref", session["title"])
        try:
            error = ErrorFields.model_validate(fields)
        except ValidationError:
            raise HTTPException(422, "请补全错题章节、类型、题干、错因和正确思路") from None
        number += 1
        created.append(insert(conn, "error_items", course_id=body.course_id, code=f"E{number:03d}",
                              ebbinghaus_schedule_json=schedule, next_review_date=schedule[0]["due_date"],
                              **error.model_dump()))
    return {"created": created}
