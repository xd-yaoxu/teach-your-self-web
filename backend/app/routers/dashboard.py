from datetime import date

from fastapi import APIRouter, HTTPException

from . import DB
from ..config import get_db_path
from ..models.schemas import ClearDemoRequest, PromoteDemoRequest, SeedRequest
from ..services.ebbinghaus import compute_dashboard_summary
from ..services.pdf_engine import detect_latex_compiler
from ..services.seed_demo import clear_demo_data, get_demo_status, promote_demo_courses, seed_demo_data

router = APIRouter()


@router.get("/health")
def health():
    return dict(status="ok", latex_compiler=detect_latex_compiler(), db_path=str(get_db_path()))


@router.get("/dashboard")
def dashboard(conn: DB):
    conn.execute("BEGIN")
    return compute_dashboard_summary(conn, date.today())


@router.post("/system/seed-demo")
def seed_demo(conn: DB, body: SeedRequest = SeedRequest()):
    return seed_demo_data(conn, body.force)


@router.get("/system/demo-status")
def demo_status(conn: DB):
    conn.execute("BEGIN")
    return get_demo_status(conn)


@router.post("/system/demo/promote")
def promote_demo(conn: DB, body: PromoteDemoRequest | None = None):
    try:
        return promote_demo_courses(conn, body.course_ids if body else None)
    except OSError as exc:
        raise HTTPException(409, "无法移动导出文件，请关闭正在使用的文件后重试。") from exc


@router.post("/system/clear-demo")
def clear_demo(conn: DB, body: ClearDemoRequest | None = None):
    conn.execute("BEGIN IMMEDIATE")
    counts = get_demo_status(conn)["user_content_counts"]
    if counts["total"] and not (body and body.confirm_delete_user_content):
        raise HTTPException(409, f"示例课程中有 {counts['total']} 项你添加的资料、闪卡或学习记录。"
                                 "请先将示例课程转为个人课程保留内容，或确认删除这些内容。")
    return clear_demo_data(conn)
