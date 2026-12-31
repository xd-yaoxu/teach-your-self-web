import re
import time
from datetime import date, timedelta
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Form, HTTPException, Query, Response, UploadFile

from . import DB, check_links, remove, require
from .textbooks import enrich_sources
from ..config import get_flashcard_pdfs_dir, get_textbooks_dir
from ..database import insert, now, rows, update
from ..models.schemas import (
    FlashcardBatchCreate, FlashcardCreate, FlashcardFromErrorRequest, FlashcardPatch,
    FlashcardReviewRequest, FlashcardSourceKind, FlashcardStatus,
)
from ..services.document_parser import classify_extension, is_allowed_stored_filename
from ..services.learning_memory import flashcard_activity
from ..services.pdf_flashcard_analyzer import (
    MAX_FLASHCARD_PDF_SIZE, analyze_pdf_for_flashcards, is_valid_material_token, resolve_pdf_path,
)
from ..services.textbook_service import parse_textbook_pdf

router = APIRouter(prefix="/flashcards")
FLASHCARD_INTERVALS = (0, 1, 3, 7, 15, 30)
_DUE = "status='active' AND (next_review_date IS NULL OR next_review_date <= ?)"


def _clean_str_list(items: list[str] | None, limit: int = 12) -> list[str]:
    return list(dict.fromkeys(s.strip() for s in items or [] if s.strip()))[:limit]


def _enrich_cards(conn, card_rows):
    if not card_rows:
        return []
    ids = [card["id"] for card in card_rows]
    titles = {row["id"]: row for row in conn.execute(f"""
        SELECT f.id, c.title AS course_title, ch.title AS chapter_title
        FROM flashcards f JOIN courses c ON c.id=f.course_id
        LEFT JOIN chapters ch ON ch.id=f.chapter_id
        WHERE f.id IN ({','.join('?' for _ in ids)})""", ids)}
    today = date.today().isoformat()
    for card in card_rows:
        card.update(titles[card["id"]])
        for field in ("cloze_keywords", "tags"):
            card[field] = card[field] or []
        due_date = card["next_review_date"]
        card["is_due"] = card["status"] == "active" and (not due_date or due_date <= today)
    return enrich_sources(conn, card_rows)


def _fields(body):
    fields = body.model_dump(mode="json", exclude_unset=isinstance(body, FlashcardPatch))
    for key in ("cloze_keywords", "tags"):
        if key in fields:
            fields[key + "_json"] = _clean_str_list(fields.pop(key))
    return fields


def save_cards(conn, cards: list[FlashcardCreate]) -> list[dict]:
    """Validate and save under the caller's write transaction."""
    for course_id in dict.fromkeys(card.course_id for card in cards):
        require(conn, "courses", course_id)
    links = {(c.course_id, c.chapter_id, c.source_textbook_id, c.source_start_page, c.source_end_page)
             for c in cards}
    for course_id, chapter_id, book_id, start, end in links:
        check_links(conn, course_id, dict(chapter_id=chapter_id, source_textbook_id=book_id,
                                          source_start_page=start, source_end_page=end))
    saved = []
    today = date.today().isoformat()
    for card in cards:
        fields = _fields(card)
        fields["next_review_date"] = fields["next_review_date"] or today
        saved.append(insert(conn, "flashcards", **fields))
    return _enrich_cards(conn, saved)


def flashcard_pdf_path(pdf_token: str) -> Path:
    if not is_valid_material_token(pdf_token):
        raise HTTPException(400, "资料标识无效")
    return resolve_pdf_path(get_flashcard_pdfs_dir(), pdf_token)


def _prune_stale_pdfs(directory: Path, max_age_seconds: int = 86400) -> None:
    cutoff = time.time() - max_age_seconds
    for item in directory.iterdir():
        if not is_allowed_stored_filename(item.name):
            continue
        try:
            if item.is_file() and not item.is_symlink() and item.stat().st_mtime < cutoff:
                item.unlink(missing_ok=True)
        except OSError:
            continue


@router.post("/pdf/upload-analyze")
def upload_analyze_pdf(file: UploadFile, title: str = Form("")):
    original_name = Path(file.filename or "").name
    ext, kind, _ = classify_extension(original_name)
    data = file.file.read(MAX_FLASHCARD_PDF_SIZE + 1)
    if len(data) > MAX_FLASHCARD_PDF_SIZE:
        raise HTTPException(413, "闪卡资料不能超过 50 MB")
    # PDF has a separate upload validator. Other formats are parsed once by the analyzer.
    toc = parse_textbook_pdf(data)["toc"] if kind == "pdf" else None
    doc_title = title.strip() or Path(original_name).stem
    token = uuid4().hex + ext
    directory = get_flashcard_pdfs_dir()
    directory.mkdir(parents=True, exist_ok=True)
    _prune_stale_pdfs(directory)
    target = directory / token
    try:
        target.write_bytes(data)
        analysis = analyze_pdf_for_flashcards(target, doc_title, toc)
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return {"pdf_token": token, "original_filename": original_name, "file_size": len(data), **analysis}


@router.delete("/pdf/{pdf_token:path}")
def delete_pdf(pdf_token: str):
    path = flashcard_pdf_path(pdf_token)
    existed = path.is_file()
    if existed:
        path.unlink(missing_ok=True)
    return {"deleted": existed, "pdf_token": pdf_token}


@router.get("/textbooks/{textbook_id}/analyze")
def analyze_textbook(textbook_id: str, conn: DB):
    book = require(conn, "textbooks", textbook_id)
    path = resolve_pdf_path(get_textbooks_dir(), book["stored_filename"])
    analysis = analyze_pdf_for_flashcards(path, book["title"], book.get("toc"))
    return {"textbook_id": book["id"], "course_id": book["course_id"], **analysis}


@router.get("")
def list_cards(conn: DB, course_id: str | None = None, chapter_id: str | None = None,
               status: FlashcardStatus | None = None, due_only: bool = False,
               source_kind: FlashcardSourceKind | None = None, source_id: str | None = None,
               q: str | None = None, limit: int = Query(200, ge=1, le=500)):
    today = date.today().isoformat()
    clauses, args = [], []
    for key, value in (("course_id", course_id), ("chapter_id", chapter_id), ("status", status),
                       ("source_kind", source_kind), ("source_id", source_id)):
        if value is not None:
            clauses.append(f"{key}=?")
            args.append(value)
    if due_only:
        clauses.append(_DUE)
        args.append(today)
    if q and q.strip():
        fields = ("front_md", "back_md", "hint_md", "tags_json", "cloze_keywords_json")
        clauses.append("(" + " OR ".join(f"instr(lower({key}),lower(?))" for key in fields) + ")")
        args.extend([q.strip()] * len(fields))
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    conn.execute("BEGIN")
    cards = rows(conn, f"""SELECT * FROM flashcards {where}
        ORDER BY CASE WHEN {_DUE} THEN 0 ELSE 1 END, COALESCE(next_review_date,''), updated_at DESC
        LIMIT ?""", (*args, today, limit))
    return _enrich_cards(conn, cards)


@router.get("/stats")
def stats(conn: DB, course_id: str | None = None):
    today = date.today().isoformat()
    where = "WHERE f.course_id=?" if course_id is not None else ""
    args = (course_id,) if where else ()
    conn.execute("BEGIN")
    by_course = rows(conn, f"""
        SELECT f.course_id, c.title AS course_title, COUNT(*) AS total,
               COUNT(CASE WHEN status='active' THEN 1 END) AS active,
               COUNT(CASE WHEN status='mastered' THEN 1 END) AS mastered,
               COUNT(CASE WHEN {_DUE} THEN 1 END) AS due_today
        FROM flashcards f JOIN courses c ON c.id=f.course_id {where}
        GROUP BY f.course_id ORDER BY due_today DESC, course_title""", (today, *args))
    totals = {key: sum(row[key] for row in by_course)
              for key in ("total", "active", "mastered", "due_today")}
    reviewed, _ = flashcard_activity(conn, today, course_id)
    return {**totals, "by_course": by_course, "reviewed_today": reviewed}


@router.get("/{card_id}")
def get_card(card_id: str, conn: DB):
    conn.execute("BEGIN")
    return _enrich_cards(conn, [require(conn, "flashcards", card_id)])[0]


@router.post("", status_code=201)
def create_card(body: FlashcardCreate, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    return save_cards(conn, [body])[0]


@router.post("/batch", status_code=201)
def create_batch(body: FlashcardBatchCreate, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    saved = save_cards(conn, body.cards)
    return {"flashcards": saved, "count": len(saved)}


@router.patch("/{card_id}")
def edit_card(card_id: str, body: FlashcardPatch, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    card = require(conn, "flashcards", card_id)
    fields = _fields(body)
    if any(fields[k] is None for k in fields.keys() & {"front_md", "back_md", "status"}):
        raise HTTPException(422, "闪卡正面、背面和状态不能为空")
    check_links(conn, card["course_id"], {**card, **fields})
    if card["status"] == "mastered" and body.status == "active" and "next_review_date" not in fields:
        fields["next_review_date"] = date.today().isoformat()
    return _enrich_cards(conn, [update(conn, "flashcards", card_id, fields)])[0]


@router.delete("/{card_id}")
def delete_card(card_id: str, conn: DB):
    return remove(conn, "flashcards", card_id)


@router.post("/{card_id}/review")
def review_card(card_id: str, body: FlashcardReviewRequest, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    card = require(conn, "flashcards", card_id)
    today = date.today()
    reviewed_at = now()
    today_iso = today.isoformat()
    ease, streak, lapses = card["ease_level"], 0, card["lapse_count"]
    if body.rating == "known":
        streak = card["streak"] + 1
        ease = min(ease + 1, 5)
        days = FLASHCARD_INTERVALS[ease]
        requeue = None
        message = f"答对了！已连续记住 {streak} 次。"
    elif body.rating == "vague":
        ease = max(ease - 1, 1)
        days, requeue = 1, 5
        message = "已经有印象了，5 张后再抽查一次，明天再巩固。"
    else:
        lapses += 1
        ease, days, requeue = 0, 0, 3
        message = "先看一眼提示，本轮 3 张后会立刻再考一次。"
    status = "mastered" if streak >= 4 and ease >= 4 else "active"
    saved = update(conn, "flashcards", card_id, {
        "streak": streak, "ease_level": ease, "lapse_count": lapses, "status": status,
        "next_review_date": (today + timedelta(days=days)).isoformat(),
        "review_count": card["review_count"] + 1, "last_reviewed_at": reviewed_at,
    })
    insert(conn, "flashcard_reviews", card_id=card_id, course_id=card["course_id"],
           rating=body.rating, reviewed_date=today_iso, created_at=reviewed_at)
    return {**_enrich_cards(conn, [saved])[0], "rating": body.rating,
            "requeue_after": requeue, "message": message}


@router.post("/from-error/{error_id}", status_code=201)
def from_error(error_id: str, conn: DB, response: Response,
               body: FlashcardFromErrorRequest = FlashcardFromErrorRequest()):
    conn.execute("BEGIN IMMEDIATE")
    error = require(conn, "error_items", error_id)
    if not body.allow_duplicate:
        existing = rows(conn, """SELECT * FROM flashcards WHERE source_kind='error'
            AND source_id=? AND course_id=? ORDER BY created_at LIMIT 1""", (error_id, error["course_id"]))
        if existing:
            response.status_code = 200
            return {"flashcard": _enrich_cards(conn, existing)[0], "already_exists": True}

    cause, approach = error["root_cause"], error["correct_approach"]
    # Only blank whole short clauses outside math, never individual TeX tokens.
    plain = re.sub(r"\$\$.*?\$\$|\$.*?\$|\\\(.*?\\\)|\\\[.*?\\\]", "\n", approach + "\n" + cause, flags=re.S)
    words = re.findall(r"[\u4e00-\u9fffA-Za-z0-9]+", plain)
    keywords = _clean_str_list([w for w in words if 2 <= len(w) <= 14 and not w.isdigit()], limit=4)
    card = FlashcardCreate(
        course_id=error["course_id"], source_kind="error", source_id=error_id,
        front_md=f"[错题 {error['code']} · {error['error_type']}]\n\n{error['question_md']}",
        back_md=f"**错因**：{cause}\n\n**正确思路**：{approach}",
        hint_md=error["wrong_step"] or None, tags=[error["chapter_name"], error["error_type"]],
        cloze_keywords=keywords or [error["error_type"]],
    )
    return {"flashcard": save_cards(conn, [card])[0], "already_exists": False}
