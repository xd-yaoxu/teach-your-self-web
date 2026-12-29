import shutil

from fastapi import APIRouter, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute

from . import DB
from ..models.schemas import ApiEndpointCreate, ApiEndpointPatch, FetchModelsRequest, ProviderSettings, ProviderTest
from ..providers.cli_codex import list_codex_models
from ..providers.registry import check_provider, fetch_endpoint_models
from ..services.settings_service import (
    create_endpoint,
    delete_endpoint,
    get_settings,
    mask_settings,
    patch_endpoint,
    patch_settings,
)


class SettingsRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request):
            try:
                return await handler(request)
            except RequestValidationError:
                # FastAPI normally echoes rejected input, including malformed credential blocks.
                raise HTTPException(422, "服务配置字段或类型无效，请核对后重试。") from None

        return handle


router = APIRouter(prefix="/settings", route_class=SettingsRoute)


def _availability() -> dict:
    return {"codex_installed": bool(shutil.which("codex"))}


def _with_availability(data: dict) -> dict:
    return {**data, "availability": _availability()}


@router.get("")
def settings(conn: DB):
    return _with_availability(mask_settings(get_settings(conn)))


@router.patch("")
def edit_settings(body: ProviderSettings, conn: DB):
    return _with_availability(patch_settings(conn, body))


@router.post("/endpoints")
def add_endpoint(body: ApiEndpointCreate, conn: DB):
    return _with_availability(create_endpoint(conn, body))


@router.patch("/endpoints/{endpoint_id}")
def update_endpoint(endpoint_id: str, body: ApiEndpointPatch, conn: DB):
    return _with_availability(patch_endpoint(conn, endpoint_id, body))


@router.delete("/endpoints/{endpoint_id}")
def remove_endpoint(endpoint_id: str, conn: DB):
    return _with_availability(delete_endpoint(conn, endpoint_id))


@router.post("/test-provider")
async def test_provider(body: ProviderTest, conn: DB):
    return await check_provider(conn, body.provider)


@router.post("/fetch-models")
async def fetch_models(body: FetchModelsRequest, conn: DB):
    return await fetch_endpoint_models(conn, body.base_url, body.api_key, body.endpoint_id)


@router.get("/codex-models")
def codex_models():
    return list_codex_models()
