import base64
import re
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import ValidationError

from . import DB, check_links, require
from .errors import list_errors
from ..config import get_textbooks_dir, get_uploads_dir
from ..database import insert, now, rows, update
from ..models.schemas import (
    AIRequest, AdaptError, AdaptResult, GenerateHandout, GeneratePlan, GradeHandout,
    GradingResult, HandoutAsk, HandoutQaResult, HandoutResult, Mindmap, PlanResult, TutorResult,
)
from ..providers.base import ImageAttachment, ProviderError, ProviderRequest
from ..providers.registry import invoke_ai
from ..services import prompt_builder as prompts
from ..services.learning_memory import build_course_memory
from ..services.textbook_service import (
    build_plan_textbook_context, extract_textbook_excerpt, locate_pages_by_topic,
)

router = APIRouter(prefix="/ai")
IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
MAX_IMAGE_SIZE = 10 * 1024 * 1024


def uploaded_image(filename: str) -> tuple[Path, str]:
    if not re.fullmatch(r"[a-f0-9]{32}\.(?:png|jpe?g|webp)", filename):
        raise HTTPException(400, "图片文件名无效")
    path = get_uploads_dir() / filename
    if path.is_symlink() or not path.is_file():
        raise HTTPException(404, "找不到这张图片")
    if path.stat().st_size > MAX_IMAGE_SIZE:
        raise HTTPException(413, "单张图片不能超过 10 MB")
    return path, IMAGE_TYPES[path.suffix]


async def run_workflow(conn, body: AIRequest, req: ProviderRequest, schema, filenames=()):
    for filename in filenames:
        path, mime = uploaded_image(filename)
        req.images.append(ImageAttachment(mime, base64.b64encode(path.read_bytes()).decode("ascii")))
    result = await invoke_ai(conn, req, body.provider, bool(req.images), body.relay_response)
    meta = {"manual_relay": result.manual_relay, "provider": result.provider}
    if result.manual_relay:
        return {**meta, "prompt_bundle": result.prompt_bundle}, None
    payload = result.parsed_json
    if schema in (TutorResult, HandoutQaResult) and not isinstance(payload, dict) and not result.content.lstrip().startswith("{"):
        payload = {"reply_md": result.content}
    try:
        parsed = schema.model_validate(payload)
    except ValidationError:
        raise ProviderError("INVALID_AI_OUTPUT", 422, "答复缺少有效的 JSON 或必填字段，请按提示格式重新提交。") from None
    return {**meta, "warnings": result.warnings}, parsed


@router.post("/courses/{course_id}/generate-plan")
async def generate_plan(course_id: str, body: GeneratePlan, conn: DB):
    course = require(conn, "courses", course_id)
    existing = rows(conn, "SELECT * FROM chapters WHERE course_id=? ORDER BY order_index", (course_id,))
    all_books = rows(conn, "SELECT * FROM textbooks WHERE course_id=? ORDER BY created_at DESC", (course_id,))
    if body.textbook_ids is None:
        selected_books = all_books
    else:
        by_id = {book["id"]: book for book in all_books}
        selected_books = []
        for book_id in dict.fromkeys(body.textbook_ids):
            if book_id not in by_id:
                raise HTTPException(422, "所选教材不属于当前课程或不存在")
            selected_books.append(by_id[book_id])
    book_materials, book_warnings = build_plan_textbook_context(selected_books, get_textbooks_dir())
    learning_memory = build_course_memory(conn, course_id) if body.include_learning_memory else None
    req = prompts.build_plan_prompt(course, existing, body.extra_notes, book_materials, learning_memory)
    meta, plan = await run_workflow(conn, body, req, PlanResult)
    if plan is None:
        return meta
    meta["warnings"] = [*book_warnings, *meta["warnings"]]

    conn.execute("BEGIN IMMEDIATE")
    require(conn, "courses", course_id)
    current = rows(conn, "SELECT * FROM chapters WHERE course_id=? ORDER BY order_index", (course_id,))
    if current != existing:
        raise HTTPException(409, "章节已更新，请重新生成计划")
    if body.replace_pending:
        conn.execute("DELETE FROM daily_tasks WHERE course_id=? AND status='pending'", (course_id,))
    chapters, tasks = [], []
    by_order = {ch["order_index"]: ch["id"] for ch in current}
    by_title = {ch["title"]: ch["id"] for ch in current}
    next_order = max(by_order, default=0) + 1
    for chapter in plan.chapters:
        fields = chapter.model_dump()
        if chapter.order_index is None:
            fields["order_index"] = next_order
        next_order = max(next_order, fields["order_index"] + 1)
        saved = insert(conn, "chapters", course_id=course_id, **fields)
        chapters.append(saved)
        by_order[saved["order_index"]] = by_title[saved["title"]] = saved["id"]
    for task in plan.daily_tasks:
        fields = task.model_dump(mode="json", exclude={"chapter_order_index", "chapter_title"})
        if task.chapter_id:
            check_links(conn, course_id, fields)
        elif task.chapter_order_index is not None or task.chapter_title:
            chapter_id = by_order.get(task.chapter_order_index) or by_title.get(task.chapter_title)
            if not chapter_id:
                raise HTTPException(422, "计划任务引用了未知章节")
            fields["chapter_id"] = chapter_id
        tasks.append(insert(conn, "daily_tasks", course_id=course_id, **fields))
    return {**meta, "summary": plan.summary, "chapters": chapters, "daily_tasks": tasks}


@router.post("/courses/{course_id}/generate-handout")
async def generate_handout(course_id: str, body: GenerateHandout, conn: DB):
    course = require(conn, "courses", course_id)
    check_links(conn, course_id, {"chapter_id": body.chapter_id})
    chapter = require(conn, "chapters", body.chapter_id) if body.chapter_id else None
    due = []
    if body.include_due_errors:
        keys = ("code", "chapter_name", "error_type", "question_md", "wrong_step", "root_cause", "correct_approach")
        due = [{k: item[k] for k in keys} for item in list_errors(conn, course_id, due_only=True)]

    textbook_material = None
    extra_images: list[ImageAttachment] = []
    book_warnings: list[str] = []
    if body.textbook_id:
        book = require(conn, "textbooks", body.textbook_id)
        if book["course_id"] != course_id:
            raise HTTPException(422, "所选教材不属于当前课程")
        start_p, end_p = body.start_page, body.end_page
        auto_located = False
        if start_p is None and end_p is None:
            located = locate_pages_by_topic(
                book.get("toc"), book["page_count"], body.topic, chapter["title"] if chapter else None
            )
            if located:
                start_p, end_p = located
                auto_located = True
            elif book.get("has_text_layer"):
                start_p, end_p = 1, min(10, book["page_count"])
                book_warnings.append(f"未在《{book['title']}》目录中自动匹配到主题页码，已改用前 {end_p} 页参考。")
            else:
                raise HTTPException(422, f"《{book['title']}》是无匹配目录的扫描版教材，请手动填写起始页和结束页（≤ 8 页）。")
        else:
            start_p = start_p or max(1, (end_p or 1) - 7)
            end_p = end_p or min(book["page_count"], start_p + (7 if not book.get("has_text_layer") else 14))

        excerpt = extract_textbook_excerpt(
            get_textbooks_dir() / book["stored_filename"],
            book["title"],
            start_p,
            end_p,
            allow_scan_images=True,
        )
        if excerpt["mode"] == "images":
            extra_images = excerpt["images"]
            textbook_material = {
                "title": book["title"],
                "page_range": f"P{excerpt['start_page']}–P{excerpt['end_page']}",
                "mode": "scanned_images",
                "note": f"已附上《{book['title']}》第 {excerpt['start_page']}–{excerpt['end_page']} 页共 {len(extra_images)} 张高清扫描页图。",
            }
        else:
            textbook_material = {
                "title": book["title"],
                "page_range": f"P{excerpt['start_page']}–P{excerpt['end_page']}",
                "mode": "text",
                "excerpt": excerpt["text"],
                "truncated": excerpt["truncated"],
            }
        if auto_located:
            book_warnings.append(f"已根据目录自动读取《{book['title']}》P{excerpt['start_page']}–P{excerpt['end_page']}。")

    learning_memory = build_course_memory(conn, course_id) if body.include_learning_memory else None
    req = prompts.build_handout_prompt(
        course, chapter, body.topic, body.kind, body.day_label,
        due, body.extra_requirements, textbook_material, learning_memory,
    )
    if extra_images:
        req.images.extend(extra_images)
    meta, lesson = await run_workflow(conn, body, req, HandoutResult)
    if lesson is None:
        return meta
    meta["warnings"] = [*book_warnings, *meta["warnings"]]
    if lesson.mindmap is not None:
        try:
            Mindmap.model_validate(lesson.mindmap)
        except ValidationError:
            # A malformed optional diagram would prevent M1 PDF export.
            lesson.mindmap = None
            meta["warnings"].append("导图不符合 2–6 节点的讲义格式，已保留正文并略过导图。")
    conn.execute("BEGIN IMMEDIATE")
    require(conn, "courses", course_id)
    check_links(conn, course_id, {"chapter_id": body.chapter_id})
    saved = insert(conn, "handouts", course_id=course_id, chapter_id=body.chapter_id, kind=body.kind,
                   day_label=body.day_label, title=lesson.title, markdown_content=lesson.markdown_content,
                   mindmap_json=lesson.mindmap, interactive_htmls_json=lesson.interactive_htmls)
    return {**meta, "handout": saved}


@router.post("/handouts/{handout_id}/grade")
async def grade(handout_id: str, body: GradeHandout, conn: DB):
    handout = require(conn, "handouts", handout_id)
    material = {k: handout[k] for k in ("title", "kind", "markdown_content")}
    learning_memory = build_course_memory(conn, handout["course_id"], exclude_handout_id=handout_id)
    req = prompts.build_grading_prompt(material, body.answers, body.notes, learning_memory)
    meta, result = await run_workflow(conn, body, req, GradingResult, body.image_filenames)
    if result is None:
        return meta
    grading = result.model_dump(exclude_unset=True)
    for review in grading["item_reviews"]:
        if review.get("is_careless") or review.get("verdict") != "wrong":
            review["suggested_error_item"] = None
    conn.execute("BEGIN IMMEDIATE")
    current = require(conn, "handouts", handout_id)
    if any(current[k] != v for k, v in material.items()):
        raise HTTPException(409, "讲义已变更，请重新批改")
    submissions = current["submissions"] or []
    submissions.append(dict(answers=body.answers, notes=body.notes, image_filenames=body.image_filenames,
                            submitted_at=now()))
    saved = update(conn, "handouts", handout_id, dict(submissions_json=submissions, grading_json=grading,
                                                     status="graded"))
    return {**meta, "grading": grading, "handout": saved}


@router.post("/handouts/{handout_id}/ask")
async def ask_handout(handout_id: str, body: HandoutAsk, conn: DB):
    handout = require(conn, "handouts", handout_id)
    existing_rows = rows(conn, "SELECT * FROM handout_qa WHERE handout_id=?", (handout_id,))
    existing = existing_rows[0] if existing_rows else None
    history = (existing["messages"] if existing else []) or []

    learning_memory = build_course_memory(conn, handout["course_id"], exclude_handout_id=handout_id)
    req = prompts.build_handout_qa_prompt(handout, body.question, body.quote, history, learning_memory)
    meta, result = await run_workflow(conn, body, req, HandoutQaResult)
    if result is None:
        return meta

    reply = result.model_dump()
    ts = now()
    new_turns = [
        {
            "role": "user",
            "content": body.question,
            "quote": body.quote.strip() if body.quote and body.quote.strip() else None,
            "created_at": ts,
        },
        {
            "role": "assistant",
            "content": reply["reply_md"],
            "interactive_html": reply["interactive_html"],
            "created_at": ts,
        },
    ]

    conn.execute("BEGIN IMMEDIATE")
    current_handout = require(conn, "handouts", handout_id)
    latest_rows = rows(conn, "SELECT * FROM handout_qa WHERE handout_id=?", (handout_id,))
    latest = latest_rows[0] if latest_rows else None
    if latest:
        merged = (latest["messages"] or []) + new_turns
        saved = update(conn, "handout_qa", latest["id"], {"messages_json": merged})
    else:
        saved = insert(
            conn,
            "handout_qa",
            handout_id=handout_id,
            course_id=current_handout["course_id"],
            messages_json=new_turns,
        )
    return {**meta, "qa": saved, "reply": reply}


@router.post("/errors/{error_id}/adapt")
async def adapt(error_id: str, body: AdaptError, conn: DB):
    item = require(conn, "error_items", error_id)
    material = {k: v for k, v in item.items() if not k.endswith("_json")}
    req = prompts.build_adapt_error_prompt(material, body.count)
    meta, result = await run_workflow(conn, body, req, AdaptResult)
    if result is None:
        return meta
    conn.execute("BEGIN IMMEDIATE")
    current = require(conn, "error_items", error_id)
    new_questions = result.model_dump(exclude_unset=True)["adapted_questions"]
    questions = (current["adapted_questions"] or []) + new_questions
    saved = update(conn, "error_items", error_id, {"adapted_questions_json": questions})
    return {**meta, "error_item": saved, "adapted_questions": new_questions}
