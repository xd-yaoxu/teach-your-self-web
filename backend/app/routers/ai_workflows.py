import base64
import re
import time
from pathlib import Path
from threading import Lock
from uuid import uuid4

import pymupdf
from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import ValidationError

from . import DB, check_links, require
from .errors import list_errors
from .flashcards import flashcard_pdf_path, save_cards
from .textbooks import enrich_sources, locate_source
from ..config import get_db_path, get_relay_images_dir, get_textbooks_dir, get_uploads_dir
from ..database import insert, now, rows, update
from ..models.schemas import (
    AIRequest, AdaptError, AdaptResult, ChaptersResult, FlashcardCreate, FlashcardGenerateResult,
    GenerateChapters, GenerateFlashcards, GenerateHandout, GeneratePlan, GradeHandout,
    GradingResult, HandoutAsk, HandoutQaResult, HandoutResult, Mindmap, PlanResult, TutorResult,
    RelayImagesCleanup, SourceFields,
)
from ..providers.base import ImageAttachment, ProviderError, ProviderRequest
from ..providers.registry import invoke_ai
from ..services import prompt_builder as prompts
from ..services.document_parser import PPTX_SCAN_HINT
from ..services.learning_memory import build_course_memory
from ..services.pdf_flashcard_analyzer import extract_smart_pdf_material, resolve_pdf_path
from ..services.textbook_service import build_plan_textbook_context, extract_textbook_excerpt

router = APIRouter(prefix="/ai")
IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
MAX_IMAGE_SIZE = 10 * 1024 * 1024
_RELAY_NAME = re.compile(r"[a-f0-9]{32}\.png")
_snapshots: dict[tuple[str, str, str], tuple[float, list[str]]] = {}
_snapshot_lock = Lock()


def _remember_snapshot(key, ids, meta):
    timestamp = time.monotonic()
    with _snapshot_lock:
        for old_key, (created, _) in list(_snapshots.items()):
            if timestamp - created > 86400:
                del _snapshots[old_key]
        _snapshots[key] = (timestamp, ids)
    meta["replace_snapshot_ids"] = ids


def _replace_snapshot(conn, key, expected, relay, before, meta):
    _, course_id, table = key
    with _snapshot_lock:
        snapshot = _snapshots.get(key) if relay else None
    targets = snapshot[1] if snapshot else before
    if expected is not None:
        # A response with explicit IDs may belong to an older prompt in a different tab.
        targets = set(expected)
        if snapshot and targets != set(snapshot[1]):
            snapshot = None
    status, label = ("pending", "待开始任务") if table == "daily_tasks" else ("not_started", "未开始章节")
    ids = list(targets)
    deleted = 0
    for offset in range(0, len(ids), 900):
        batch = ids[offset:offset + 900]
        deleted += conn.execute(
            f"DELETE FROM {table} WHERE course_id=? AND status=? AND id IN ({','.join('?' for _ in batch)})",
            (course_id, status, *batch)).rowcount
    kept = conn.execute(f"SELECT count(*) FROM {table} WHERE course_id=? AND status=?",
                        (course_id, status)).fetchone()[0]
    if kept:
        meta["warnings"].append(f"等待期间新增的 {kept} 项{label}已自动保留。")
    return deleted, snapshot


def _consume_snapshot(key, snapshot):
    # A failed validation/insert must leave the snapshot available for a retry.
    with _snapshot_lock:
        if snapshot is not None and _snapshots.get(key) is snapshot:
            _snapshots.pop(key)


def _prune_stale_relay_images(directory: Path, max_age_seconds: int = 86400):
    cutoff = time.time() - max_age_seconds
    for path in directory.iterdir():
        try:
            if (_RELAY_NAME.fullmatch(path.name) and not path.is_symlink()
                    and path.is_file() and path.stat().st_mtime < cutoff):
                path.unlink(missing_ok=True)
        except OSError:
            continue


def _relay_path(filename):
    if not _RELAY_NAME.fullmatch(filename):
        raise HTTPException(400, "中转图片文件名无效")
    path = get_relay_images_dir() / filename
    if path.is_symlink() or path.parent.is_symlink():
        raise HTTPException(400, "中转图片路径无效")
    return path


@router.get("/relay-images/{filename}")
def relay_image(filename: str, download: bool = False, page: int | None = None):
    path = _relay_path(filename)
    if not path.is_file():
        raise HTTPException(404, "中转图片已清理或不存在")
    dl_name = f"page-{page}.png" if (download and page and page > 0) else ("page.png" if download else None)
    return FileResponse(path, media_type="image/png", filename=dl_name,
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.post("/relay-images/cleanup")
def cleanup_relay_images(body: RelayImagesCleanup):
    paths = {_relay_path(name) for name in body.filenames}
    deleted = 0
    for path in paths:
        if path.is_file():
            try:
                path.unlink()
                deleted += 1
            except FileNotFoundError:
                pass
    return {"deleted": deleted}


def _page_labels(title, start, count):
    return [{"label": f"《{title}》第 {p} 页", "page": p} for p in range(start, start + count)]


def _save_relay_images(images, labels):
    directory = get_relay_images_dir()
    if directory.is_symlink():
        raise HTTPException(400, "中转图片目录无效")
    directory.mkdir(parents=True, exist_ok=True)
    _prune_stale_relay_images(directory)
    result = []
    for i, image in enumerate(images):
        filename = uuid4().hex + ".png"
        raw = base64.b64decode(image.data_base64)
        png = raw if image.mime_type == "image/png" else pymupdf.Pixmap(raw).tobytes("png")
        with (directory / filename).open("xb") as output:
            output.write(png)
        label = labels[i] if i < len(labels) else {"label": f"扫描页 {i + 1}", "page": i + 1}
        result.append(dict(filename=filename, url=f"/api/ai/relay-images/{filename}", **label))
    return result


def uploaded_image(filename: str) -> tuple[Path, str]:
    if not re.fullmatch(r"[a-f0-9]{32}\.(?:png|jpe?g|webp)", filename):
        raise HTTPException(400, "图片文件名无效")
    path = get_uploads_dir() / filename
    if path.is_symlink() or not path.is_file():
        raise HTTPException(404, "找不到这张图片")
    if path.stat().st_size > MAX_IMAGE_SIZE:
        raise HTTPException(413, "单张图片不能超过 10 MB")
    return path, IMAGE_TYPES[path.suffix]


async def run_workflow(conn, body: AIRequest, req: ProviderRequest, schema, filenames=(), extra_image_meta=()):
    rendered = list(req.images)
    for filename in filenames:
        path, mime = uploaded_image(filename)
        req.images.append(ImageAttachment(mime, base64.b64encode(path.read_bytes()).decode("ascii")))
    result = await invoke_ai(conn, req, body.provider, bool(req.images), body.relay_response)
    meta = {"manual_relay": result.manual_relay, "provider": result.provider}
    if result.manual_relay:
        if rendered:
            meta["relay_images"] = await run_in_threadpool(_save_relay_images, rendered, extra_image_meta)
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
    book_materials, book_warnings = await run_in_threadpool(
        build_plan_textbook_context, selected_books, get_textbooks_dir())
    learning_memory = build_course_memory(conn, course_id) if body.include_learning_memory else None
    req = prompts.build_plan_prompt(course, existing, body.extra_notes, book_materials, learning_memory)
    key = (str(get_db_path().resolve()), course_id, "daily_tasks")
    if body.replace_pending:
        before = [r[0] for r in conn.execute(
            "SELECT id FROM daily_tasks WHERE course_id=? AND status='pending'", (course_id,))]
    meta, plan = await run_workflow(conn, body, req, PlanResult)
    if plan is None:
        if body.replace_pending:
            _remember_snapshot(key, before, meta)
        return meta
    if body.replace_pending and not plan.daily_tasks:
        raise HTTPException(422, "重排计划未生成任何新任务，已保留原有待开始任务，请重新生成。")
    meta["warnings"] = [*book_warnings, *meta["warnings"]]

    conn.execute("BEGIN IMMEDIATE")
    require(conn, "courses", course_id)
    current = rows(conn, "SELECT * FROM chapters WHERE course_id=? ORDER BY order_index", (course_id,))
    if current != existing:
        raise HTTPException(409, "章节已更新，请重新生成计划")
    if body.replace_pending:
        _, snapshot = _replace_snapshot(conn, key, body.expected_pending_ids, body.relay_response, before, meta)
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
    if body.replace_pending:
        _consume_snapshot(key, snapshot)
    return {**meta, "summary": plan.summary, "chapters": chapters, "daily_tasks": tasks}


@router.post("/courses/{course_id}/generate-chapters")
async def generate_chapters(course_id: str, body: GenerateChapters, conn: DB):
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
    book_materials, book_warnings = await run_in_threadpool(
        build_plan_textbook_context, selected_books, get_textbooks_dir())
    kept_existing = [ch for ch in existing if ch["status"] != "not_started"] if body.replace_not_started else existing
    learning_memory = build_course_memory(conn, course_id) if body.include_learning_memory else None
    req = prompts.build_chapters_prompt(
        course, kept_existing, body.extra_notes, book_materials, learning_memory, body.replace_not_started)
    key = (str(get_db_path().resolve()), course_id, "chapters")
    before = [ch["id"] for ch in existing if ch["status"] == "not_started"]
    meta, generated = await run_workflow(conn, body, req, ChaptersResult)
    if generated is None:
        if body.replace_not_started:
            _remember_snapshot(key, before, meta)
        return meta
    meta["warnings"] = [*book_warnings, *meta["warnings"]]

    conn.execute("BEGIN IMMEDIATE")
    require(conn, "courses", course_id)
    replaced_count = 0
    if body.replace_not_started:
        replaced_count, snapshot = _replace_snapshot(
            conn, key, body.expected_not_started_ids, body.relay_response, before, meta)
        current = rows(conn, "SELECT order_index FROM chapters WHERE course_id=?", (course_id,))
    else:
        current = rows(conn, "SELECT * FROM chapters WHERE course_id=? ORDER BY order_index", (course_id,))
        if current != existing:
            raise HTTPException(409, "章节已更新，请重新生成章节地图")
    used_orders = {ch["order_index"] for ch in current}
    next_order = max(used_orders, default=0) + 1
    chapters = []
    for chapter in generated.chapters:
        fields = chapter.model_dump()
        order = fields.get("order_index")
        if order is None or order in used_orders:
            fields["order_index"] = next_order
        used_orders.add(fields["order_index"])
        next_order = max(next_order, fields["order_index"] + 1)
        chapters.append(insert(conn, "chapters", course_id=course_id, **fields))
    if body.replace_not_started:
        _consume_snapshot(key, snapshot)
    return {**meta, "summary": generated.summary, "chapters": chapters, "replaced_count": replaced_count}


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
    source = {}
    labels = []
    extra_images: list[ImageAttachment] = []
    book_warnings: list[str] = []
    if body.textbook_id:
        book = require(conn, "textbooks", body.textbook_id)
        if book["course_id"] != course_id:
            raise HTTPException(422, "所选教材不属于当前课程")
        start_p, end_p = body.start_page, body.end_page
        locator = "manual"
        if start_p is None and end_p is None:
            located = locate_source(book, body.topic, chapter["title"] if chapter else None)
            start_p, end_p, locator = located["start_page"], located["end_page"], located["locator"]
            if locator == "fallback":
                book_warnings.append(f"未在《{book['title']}》目录中自动匹配到主题页码，已改用前 {end_p} 页参考。")
            elif start_p is None:
                raise HTTPException(422, located["message"])
        else:
            start_p = start_p or max(1, (end_p or 1) - 7)
            end_p = end_p or min(book["page_count"], start_p + (7 if not book.get("has_text_layer") else 14))

        excerpt = await run_in_threadpool(
            extract_textbook_excerpt,
            get_textbooks_dir() / book["stored_filename"],
            book["title"],
            start_p,
            end_p,
            allow_scan_images=True,
        )
        source = dict(source_textbook_id=book["id"], source_start_page=excerpt["start_page"],
                      source_end_page=excerpt["end_page"], source_locator=locator)
        if excerpt["mode"] == "images":
            extra_images = excerpt["images"]
            labels = _page_labels(book["title"], excerpt["start_page"], len(extra_images))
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
        if locator == "toc":
            book_warnings.append(f"已根据目录自动读取《{book['title']}》P{excerpt['start_page']}–P{excerpt['end_page']}。")

    learning_memory = build_course_memory(conn, course_id) if body.include_learning_memory else None
    req = prompts.build_handout_prompt(
        course, chapter, body.topic, body.kind, body.day_label,
        due, body.extra_requirements, textbook_material, learning_memory,
    )
    if extra_images:
        req.images.extend(extra_images)
    meta, lesson = await run_workflow(conn, body, req, HandoutResult, extra_image_meta=labels)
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
    check_links(conn, course_id, {"chapter_id": body.chapter_id, **source})
    saved = insert(conn, "handouts", course_id=course_id, chapter_id=body.chapter_id, kind=body.kind,
                   day_label=body.day_label, title=lesson.title, markdown_content=lesson.markdown_content,
                   mindmap_json=lesson.mindmap, interactive_htmls_json=lesson.interactive_htmls, **source)
    return {**meta, "handout": enrich_sources(conn, [saved])[0]}


def _course_source(conn, table, item_id, course_id):
    item = require(conn, table, item_id)
    if item["course_id"] != course_id:
        raise HTTPException(422, "所选闪卡材料不属于当前课程")
    return item


def _flashcard_excerpt(path, book, start, end):
    warnings = []
    if start is None and end is None:
        if not book["has_text_layer"]:
            if path.suffix.lower() == ".pptx":
                raise HTTPException(422, PPTX_SCAN_HINT)
            raise HTTPException(422, "扫描版教材请填写起始页和结束页（≤ 8 页）")
        start, end = 1, min(10, book["page_count"])
        warnings.append(f"未指定页码，已选用《{book['title']}》前 {end} 页。")
    else:
        start = start or max(1, end - 7)
        end = end or min(book["page_count"], start + (14 if book["has_text_layer"] else 7))
    excerpt = extract_textbook_excerpt(path, book["title"], start, end, allow_scan_images=True)
    images = excerpt.pop("images", [])
    if excerpt.get("truncated"):
        warnings.append("教材摘录较长，已截取部分内容生成闪卡。")
    return excerpt, images, warnings


@router.post("/flashcards/generate")
async def generate_flashcards(body: GenerateFlashcards, conn: DB):
    course = require(conn, "courses", body.course_id)
    chapter_id = body.chapter_id
    check_links(conn, body.course_id, {"chapter_id": chapter_id})
    source_id = None
    source = {}
    labels = []
    images, warnings = [], []
    if body.source_kind == "handout":
        if not body.handout_id:
            raise HTTPException(422, "请选择讲义")
        handout = _course_source(conn, "handouts", body.handout_id, body.course_id)
        source_id = handout["id"]
        if handout["source_textbook_id"]:
            source = {name: handout[name] for name in SourceFields.model_fields}
        chapter_id = chapter_id or handout["chapter_id"]
        material = {"title": handout["title"], "day_label": handout["day_label"],
                    "markdown_content": handout["markdown_content"][:18000]}
    elif body.source_kind == "errors":
        if body.error_ids:
            errors = [_course_source(conn, "error_items", eid, body.course_id) for eid in body.error_ids]
            if len(errors) == 1:
                source_id = errors[0]["id"]
        else:
            errors = rows(conn, """SELECT * FROM error_items WHERE course_id=? AND status='active'
                ORDER BY next_review_date, updated_at DESC LIMIT 12""", (body.course_id,))
        if not errors:
            raise HTTPException(422, "当前课程没有可用于提取闪卡的错题")
        keys = ("code", "chapter_name", "error_type", "question_md", "wrong_step", "root_cause", "correct_approach")
        material = [{key: item[key] for key in keys} for item in errors]
    elif body.source_kind in ("textbook", "pdf_document"):
        if body.source_kind == "pdf_document":
            if not body.pdf_token:
                raise HTTPException(422, "请先上传要分析的资料文件")
            path = flashcard_pdf_path(body.pdf_token)
            title = (body.pdf_title or "").strip() or ("考试重点 PDF" if path.suffix == ".pdf" else "考试重点资料")
        else:
            if not body.textbook_id:
                raise HTTPException(422, "请选择教材")
            book = _course_source(conn, "textbooks", body.textbook_id, body.course_id)
            source_id = book["id"]
            path = resolve_pdf_path(get_textbooks_dir(), book["stored_filename"])
            title = book["title"]
        if body.source_kind == "textbook" and not body.auto_analyze:
            material, images, warnings = await run_in_threadpool(
                _flashcard_excerpt, path, book, body.start_page, body.end_page)
        else:
            material, images, warnings = await run_in_threadpool(
                extract_smart_pdf_material, path, title, start_page=body.start_page, end_page=body.end_page,
                focus_mode=body.focus_mode, section_title=body.section_title)
            if body.source_kind == "textbook" and material.get("has_page_content") is False:
                raise HTTPException(422, "教材页面为空，请手动填写起始页和结束页（≤ 8 页）")
        if images:
            labels = _page_labels(title, material["start_page"], len(images))
        if body.source_kind == "textbook":
            start, end = material["start_page"], material["end_page"]
            pages = material.get("selected_pages")
            if body.start_page is not None or body.end_page is not None:
                locator = "manual"
            elif pages:
                start, end = min(pages), max(pages)
                locator = "section" if body.section_title else "auto_pages"
            else:
                locator = "fallback"
            source = dict(source_textbook_id=book["id"], source_start_page=start,
                          source_end_page=end, source_locator=locator)
    else:
        material = (body.topic or "").strip()
        if not material:
            raise HTTPException(422, "请填写闪卡主题")

    req = prompts.build_flashcards_prompt(
        course, body.source_kind, material, body.count, body.extra_requirements,
        build_course_memory(conn, body.course_id), focus_mode=body.focus_mode, section_title=body.section_title)
    req.images.extend(images)
    meta, result = await run_workflow(conn, body, req, FlashcardGenerateResult, extra_image_meta=labels)
    if warnings:
        meta["warnings"] = [*warnings, *meta.get("warnings", [])]
    if result is None:
        return meta
    kind = {"errors": "error", "topic": "ai", "pdf_document": "textbook"}.get(body.source_kind, body.source_kind)
    if body.source_kind == "pdf_document":
        tag = ((body.section_title or "").strip() or (body.pdf_title or "").strip())[:18]
        for item in result.flashcards:
            if tag and len(item.tags) < 3 and tag not in item.tags:
                item.tags.insert(0, tag)
    cards = [FlashcardCreate(
        course_id=body.course_id, chapter_id=chapter_id, source_kind=kind, source_id=source_id,
        front_md=item.front_md, back_md=item.back_md, hint_md=item.hint_md,
        cloze_keywords=item.cloze_keywords, tags=item.tags, **source,
    ) for item in result.flashcards]
    conn.execute("BEGIN IMMEDIATE")
    saved = save_cards(conn, cards)
    return {**meta, "flashcards": saved, "count": len(saved)}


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
    return {**meta, "grading": grading, "handout": enrich_sources(conn, [saved])[0]}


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
