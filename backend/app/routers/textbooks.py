from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse

from . import DB, remove, require
from ..config import get_textbooks_dir
from ..database import insert, rows
from ..services.textbook_service import MAX_TEXTBOOK_SIZE, extract_textbook_excerpt, parse_textbook_pdf

router = APIRouter()


def _serialize(item: dict) -> dict:
    return {
        **item,
        "file_url": f"/api/textbooks/{item['id']}/file",
    }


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
    if Path(original_name).suffix.lower() != ".pdf":
        raise HTTPException(400, "教材存放区仅支持上传 PDF 文件")

    data = await file.read(MAX_TEXTBOOK_SIZE + 1)
    if len(data) > MAX_TEXTBOOK_SIZE:
        raise HTTPException(413, "单本教材 PDF 不能超过 150 MB")

    parsed = parse_textbook_pdf(data)
    stored_filename = uuid4().hex + ".pdf"
    directory = get_textbooks_dir()
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / stored_filename
    target.write_bytes(data)

    book_title = title.strip() or Path(original_name).stem or "未命名教材"
    try:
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
def textbook_file(textbook_id: str, conn: DB):
    item = require(conn, "textbooks", textbook_id)
    path = (get_textbooks_dir() / item["stored_filename"]).resolve()
    if not path.is_relative_to(get_textbooks_dir().resolve()) or not path.is_file():
        raise HTTPException(404, "教材 PDF 文件不存在")
    return FileResponse(
        path,
        media_type="application/pdf",
        filename=item["original_filename"],
        content_disposition_type="inline",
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
        min(end_page, start_page + 14),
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
