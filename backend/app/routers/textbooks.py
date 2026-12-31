from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Form, HTTPException, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from . import DB, remove, require
from ..config import get_textbooks_dir
from ..database import insert, rows
from ..services.document_parser import PPTX_SCAN_HINT, classify_extension, parse_material_bytes
from ..services.textbook_service import MAX_TEXTBOOK_SIZE, extract_textbook_excerpt, locate_pages_by_topic

router = APIRouter()


def _serialize(item: dict) -> dict:
    try:
        ext, kind, _ = classify_extension(item.get("stored_filename") or ".pdf")
    except HTTPException:
        ext, kind = ".pdf", "pdf"
    return {
        **item,
        "file_type": kind,
        "file_ext": ext,
        "can_inline_preview": kind == "pdf",
        "file_url": f"/api/textbooks/{item['id']}/file",
    }


def enrich_sources(conn, items):
    ids = list({item["source_textbook_id"] for item in items if item["source_textbook_id"]})
    books = {}
    for offset in range(0, len(ids), 900):
        batch = ids[offset:offset + 900]
        for row in conn.execute(f"""SELECT id, course_id, title, stored_filename, page_count
                                  FROM textbooks WHERE id IN ({','.join('?' for _ in batch)})""", batch):
            books[row["id"]] = _serialize(dict(row))
    for item in items:
        book = books.get(item["source_textbook_id"])
        item["source_ref_info"] = None
        if book and book["course_id"] == item["course_id"]:
            item["source_ref_info"] = {
                "textbook_id": book["id"], "title": book["title"], "file_type": book["file_type"],
                "can_inline_preview": book["can_inline_preview"], "page_count": book["page_count"],
                "start_page": item["source_start_page"], "end_page": item["source_end_page"],
                "locator": item["source_locator"],
            }
    return items


def locate_source(book, topic, chapter_title):
    match = locate_pages_by_topic(book.get("toc"), book["page_count"], topic, chapter_title)
    if match:
        start, end = match
        return dict(matched=True, start_page=start, end_page=end, locator="toc",
                    message=f"将按目录自动参考 P{start}–P{end}")
    if book["has_text_layer"]:
        end = min(10, book["page_count"])
        return dict(matched=False, start_page=1, end_page=end, locator="fallback",
                    message=f"未在目录中匹配到该主题，默认将参考前 {end} 页（建议手动指定页码）")
    if book["stored_filename"].lower().endswith(".pptx"):
        return dict(matched=False, start_page=None, end_page=None, locator="unsupported", message=PPTX_SCAN_HINT)
    return dict(matched=False, start_page=None, end_page=None, locator="scan_required",
                message="扫描版教材未匹配到目录，请手动填写起始页和结束页（≤ 8 页）")


@router.get("/textbooks/{textbook_id}/locate")
def locate(textbook_id: str, conn: DB, topic: str = "", chapter_id: str | None = None):
    book = require(conn, "textbooks", textbook_id)
    chapter = require(conn, "chapters", chapter_id) if chapter_id else None
    if chapter and chapter["course_id"] != book["course_id"]:
        raise HTTPException(422, "章节不属于教材所在课程")
    return locate_source(book, topic, chapter["title"] if chapter else None)


@router.get("/textbooks")
def list_textbooks(conn: DB, course_id: str | None = None):
    where = " WHERE course_id=?" if course_id is not None else ""
    items = rows(conn, "SELECT * FROM textbooks" + where + " ORDER BY created_at DESC",
                 (course_id,) if where else ())
    return [_serialize(item) for item in items]


@router.post("/courses/{course_id}/textbooks")
async def upload_textbook(
    course_id: str,
    conn: DB,
    file: UploadFile,
    title: str = Form(""),
    notes: str = Form(""),
):
    require(conn, "courses", course_id)
    original_name = Path(file.filename or "textbook.pdf").name
    ext, kind, _ = classify_extension(original_name)

    data = await file.read(MAX_TEXTBOOK_SIZE + 1)
    if len(data) > MAX_TEXTBOOK_SIZE:
        raise HTTPException(413, "单本教材不能超过 150 MB")

    parsed = await run_in_threadpool(parse_material_bytes, data, original_name)
    if kind == "text":
        # Preserve the legacy rejection of tiny TXT uploads. Each logical page is nonempty.
        if sum(len("".join(p["text"].split())) for p in parsed["pages"][:6]) < 6:
            raise HTTPException(400, "TXT 教材至少需要 6 个非空白字符")
    stored_filename = uuid4().hex + ext
    directory = get_textbooks_dir()
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / stored_filename

    book_title = title.strip() or Path(original_name).stem or "未命名教材"
    try:
        await run_in_threadpool(target.write_bytes, data)
        saved = insert(
            conn,
            "textbooks",
            course_id=course_id,
            title=book_title,
            original_filename=original_name,
            stored_filename=stored_filename,
            file_size=len(data),
            page_count=parsed["page_count"],
            toc_json=parsed["toc"],
            has_text_layer=int(parsed["has_text_layer"]),
            notes=notes.strip() or None,
        )
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return _serialize(saved)


@router.get("/textbooks/{textbook_id}")
def textbook_details(textbook_id: str, conn: DB):
    return _serialize(require(conn, "textbooks", textbook_id))


@router.get("/textbooks/{textbook_id}/file")
def textbook_file(textbook_id: str, conn: DB, download: bool = False):
    item = require(conn, "textbooks", textbook_id)
    path = (get_textbooks_dir() / item["stored_filename"]).resolve()
    if not path.is_relative_to(get_textbooks_dir().resolve()) or not path.is_file():
        raise HTTPException(404, "教材文件不存在")
    _, kind, media_type = classify_extension(item["stored_filename"])
    return FileResponse(
        path,
        media_type=media_type,
        filename=item["original_filename"],
        content_disposition_type="inline" if kind == "pdf" and not download else "attachment",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.get("/textbooks/{textbook_id}/excerpt")
def textbook_excerpt(
    textbook_id: str,
    conn: DB,
    start_page: int = Query(1, ge=1),
    end_page: int = Query(3, ge=1),
):
    item = require(conn, "textbooks", textbook_id)
    path = get_textbooks_dir() / item["stored_filename"]
    result = extract_textbook_excerpt(
        path,
        item["title"],
        start_page,
        min(end_page, start_page + 19),
        allow_scan_images=False,
        max_chars=8000,
    )
    return {k: v for k, v in result.items() if k != "images"}


@router.delete("/textbooks/{textbook_id}")
def delete_textbook(textbook_id: str, conn: DB):
    item = require(conn, "textbooks", textbook_id)
    deleted = remove(conn, "textbooks", textbook_id)
    path = (get_textbooks_dir() / item["stored_filename"]).resolve()
    if path.is_relative_to(get_textbooks_dir().resolve()):
        path.unlink(missing_ok=True)
    return deleted
