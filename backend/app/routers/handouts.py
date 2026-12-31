from pathlib import Path
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, PlainTextResponse

from . import DB, check_links, remove, require
from .textbooks import enrich_sources
from ..database import insert, rows, update
from ..models.schemas import HandoutCreate, HandoutPatch
from ..services.pdf_engine import export_handout_pdfs

router = APIRouter(prefix="/handouts")


@router.get("")
def list_handouts(conn: DB, course_id: str | None = None):
    where = " WHERE course_id=?" if course_id is not None else ""
    items = rows(conn, "SELECT * FROM handouts" + where + " ORDER BY created_at DESC",
                 (course_id,) if where else ())
    return enrich_sources(conn, items)


@router.post("")
def create_handout(body: HandoutCreate, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    require(conn, "courses", body.course_id)
    data = body.model_dump(mode="json", exclude_unset=True)
    check_links(conn, body.course_id, data)
    return enrich_sources(conn, [insert(conn, "handouts", **data)])[0]


@router.get("/{handout_id}")
def handout(handout_id: str, conn: DB):
    return enrich_sources(conn, [require(conn, "handouts", handout_id)])[0]


@router.patch("/{handout_id}")
def edit_handout(handout_id: str, body: HandoutPatch, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    item = require(conn, "handouts", handout_id)
    data = body.model_dump(mode="json", exclude_unset=True)
    check_links(conn, item["course_id"], {**item, **data})
    if data.keys() & {"title", "markdown_content", "kind", "mindmap_json"}:
        data.update(compact_pdf_path=None, loose_pdf_path=None)
    return enrich_sources(conn, [update(conn, "handouts", handout_id, data)])[0]


@router.delete("/{handout_id}")
def delete_handout(handout_id: str, conn: DB):
    return remove(conn, "handouts", handout_id)


@router.post("/{handout_id}/submissions")
def submit(handout_id: str, body: dict, conn: DB):
    conn.execute("BEGIN IMMEDIATE")
    item = require(conn, "handouts", handout_id)
    submissions = item["submissions"] or []
    submissions.append(body)
    return update(conn, "handouts", handout_id,
                  dict(submissions_json=submissions, status="pending_verification"))


@router.post("/{handout_id}/export-pdf")
def export_pdf(handout_id: str, conn: DB):
    item = require(conn, "handouts", handout_id)
    meta = export_handout_pdfs(handout_id, item["title"], item["markdown_content"], item["mindmap"], item["kind"])
    if meta["pdf_available"]:
        conn.execute("BEGIN IMMEDIATE")
        latest = require(conn, "handouts", handout_id)
        if any(item[k] != latest[k] for k in ("title", "markdown_content", "mindmap_json", "kind")):
            raise HTTPException(409, "讲义内容已更新，请重新导出")
        update(conn, "handouts", handout_id, {k: meta[k] for k in ("compact_pdf_path", "loose_pdf_path")})
    return meta


@router.get("/{handout_id}/pdf/{layout}")
def pdf(handout_id: str, layout: Literal["compact", "loose"], conn: DB):
    item = require(conn, "handouts", handout_id)
    key = f"{layout}_pdf_path"
    path = item[key]
    if not path or not Path(path).is_file():
        result = export_pdf(handout_id, conn)
        if not result["pdf_available"]:
            return result
        path = result[key]
    return FileResponse(path, media_type="application/pdf", filename=f"{item['title']}-{layout}.pdf")


@router.get("/{handout_id}/markdown")
def markdown(handout_id: str, conn: DB):
    item = require(conn, "handouts", handout_id)
    name = quote(item["title"] + ".md", safe="")
    return PlainTextResponse(item["markdown_content"], media_type="text/markdown",
                             headers={"Content-Disposition": f"attachment; filename*=UTF-8''{name}"})


@router.get("/{handout_id}/qa")
def get_handout_qa(handout_id: str, conn: DB):
    item = require(conn, "handouts", handout_id)
    found = rows(conn, "SELECT * FROM handout_qa WHERE handout_id=?", (handout_id,))
    if found:
        return found[0]
    return {
        "id": None,
        "handout_id": handout_id,
        "course_id": item["course_id"],
        "messages": [],
        "created_at": None,
        "updated_at": None,
    }


@router.delete("/{handout_id}/qa")
def clear_handout_qa(handout_id: str, conn: DB):
    require(conn, "handouts", handout_id)
    conn.execute("DELETE FROM handout_qa WHERE handout_id=?", (handout_id,))
    return {"cleared": True, "handout_id": handout_id}
