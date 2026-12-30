import os
from contextlib import asynccontextmanager, closing
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from .config import REPO_ROOT
from .database import get_connection, init_db
from .providers.base import ProviderError
from .routers import (
    ai_workflows, backup, courses, dashboard, errors, flashcards, handouts, search,
    settings, study_logs, textbooks, tutor,
)
from .services.pdf_engine import ExportError
from .services.seed_demo import seed_demo_data
from .services.settings_service import get_settings


def get_frontend_dist_dir() -> Path:
    return (REPO_ROOT / "frontend" / "dist").resolve()


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    with closing(get_connection()) as conn:
        if os.environ.get("TYS_SEED_DEMO", "").strip().lower() in ("1", "true", "yes"):
            seed_demo_data(conn)
        get_settings(conn)
    yield


app = FastAPI(title="Teach Your Self Web", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(?:localhost|127\.0\.0\.1)(?::\d+)?",
    allow_methods=["*"], allow_headers=["*"], allow_credentials=True,
)


@app.exception_handler(ExportError)
async def export_failed(request: Request, exc: ExportError):
    return JSONResponse(status_code=422, content={"detail": str(exc)})


@app.exception_handler(ProviderError)
async def provider_failed(request: Request, exc: ProviderError):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.message, "code": exc.code})


for module in (dashboard, courses, handouts, errors, settings, ai_workflows, textbooks, study_logs,
               tutor, flashcards, search, backup):
    app.include_router(module.router, prefix="/api")


def _serve_frontend(full_path: str):
    if full_path == "api" or full_path.startswith("api/"):
        raise HTTPException(404, "API 路径不存在")
    dist_dir = get_frontend_dist_dir()
    index_file = dist_dir / "index.html"
    if not index_file.is_file():
        return JSONResponse(
            status_code=503,
            content={
                "detail": "前端尚未构建，请先在 frontend 目录执行 npm run build，或使用 Vite 开发服务器访问。",
                "code": "FRONTEND_NOT_BUILT",
            },
        )
    rel = full_path.lstrip("/")
    if rel:
        candidate = (dist_dir / rel).resolve()
        if not candidate.is_relative_to(dist_dir):
            raise HTTPException(404, "资源不存在")
        if candidate.is_file():
            headers = {}
            if rel.startswith("assets/"):
                headers["Cache-Control"] = "public, max-age=31536000, immutable"
            elif rel in ("sw.js", "index.html", "manifest.webmanifest"):
                headers["Cache-Control"] = "no-cache"
            return FileResponse(candidate, headers=headers)
        if rel.startswith("assets/") or "." in Path(rel).name:
            raise HTTPException(404, "静态资源不存在")
    return FileResponse(index_file, headers={"Cache-Control": "no-cache"})


@app.get("/", include_in_schema=False)
def serve_root():
    return _serve_frontend("")


@app.get("/{full_path:path}", include_in_schema=False)
def serve_spa(full_path: str):
    return _serve_frontend(full_path)
