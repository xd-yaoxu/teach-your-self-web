from datetime import datetime

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from . import DB
from ..models.schemas import BackupImportRequest, BackupPayload
from ..services.backup_service import export_backup, import_backup, preview_backup

router = APIRouter(prefix="/system/backup")


@router.get("/export")
def export(conn: DB, include_settings: bool = True, download: bool = False):
    headers = {"Cache-Control": "no-store"}
    if download:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        headers["Content-Disposition"] = f'attachment; filename="teach-your-self-backup-{stamp}.json"'
    return JSONResponse(export_backup(conn, include_settings), headers=headers)


@router.post("/preview")
def preview(body: BackupPayload, conn: DB):
    data = body.model_extra or {}
    return preview_backup(conn, data.get("backup", data))


@router.post("/import")
def restore(body: BackupImportRequest, conn: DB):
    return import_backup(conn, body)
