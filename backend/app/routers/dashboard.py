from datetime import date

from fastapi import APIRouter

from . import DB
from ..config import get_db_path
from ..models.schemas import SeedRequest
from ..services.ebbinghaus import compute_dashboard_summary
from ..services.pdf_engine import detect_latex_compiler
from ..services.seed_demo import clear_demo_data, seed_demo_data

router = APIRouter()


@router.get("/health")
def health():
    return dict(status="ok", latex_compiler=detect_latex_compiler(), db_path=str(get_db_path()))


@router.get("/dashboard")
def dashboard(conn: DB):
    return compute_dashboard_summary(conn, date.today())


@router.post("/system/seed-demo")
def seed_demo(conn: DB, body: SeedRequest = SeedRequest()):
    return seed_demo_data(conn, body.force)


@router.post("/system/clear-demo")
def clear_demo(conn: DB):
    return clear_demo_data(conn)
