from urllib.parse import urlparse

import httpx

from . import cli_codex, gemini_api, manual_relay, openai_compat
from .base import ProviderError, ProviderRequest, ProviderResponse, extract_json_block, invalid_response
from ..services.settings_service import find_endpoint, get_settings


def is_gemini_native_url(base_url: str) -> bool:
    parsed = urlparse(base_url)
    host = (parsed.hostname or "").lower()
    path = (parsed.path or "").lower()
    return host == "generativelanguage.googleapis.com" and "/openai" not in path


def _is_local_url(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return host in ("localhost", "127.0.0.1", "::1")


async def _invoke_endpoint(endpoint: dict, provider_id: str, req: ProviderRequest, require_vision: bool) -> ProviderResponse:
    if (req.images or require_vision) and not endpoint.get("supports_vision"):
        raise ProviderError(
            "VISION_UNSUPPORTED",
            400,
            f"接口「{endpoint['name']}」未开启图片识别，请在设置中勾选支持识图，或改用其他识图接口/手工中转。",
        )
    if is_gemini_native_url(endpoint["base_url"]):
        return await gemini_api.invoke(endpoint, req, provider_id=provider_id)
    return await openai_compat.invoke(endpoint, req, provider_id=provider_id)


async def invoke_ai(
    conn,
    req: ProviderRequest,
    provider_override: str | None = None,
    require_vision: bool = False,
    relay_response: str | None = None,
) -> ProviderResponse:
    if relay_response and relay_response.strip():
        return ProviderResponse(
            "manual_relay",
            "human-relay",
            relay_response,
            parsed_json=extract_json_block(relay_response) if req.expect_json else None,
        )
    settings = get_settings(conn)
    default = "default_vision_provider" if require_vision else "default_text_provider"
    name = provider_override or settings[default]
    if name == "manual_relay":
        return manual_relay.invoke(req)
    if name == "codex_cli":
        if req.images or require_vision:
            raise ProviderError("VISION_UNSUPPORTED", 400, "Codex CLI 不支持图片，请选择支持识图的 API 接口或手工中转。")
        return await cli_codex.invoke(settings["codex_cli"], req)
    if name.startswith("api:"):
        endpoint = find_endpoint(settings, name[4:])
        if endpoint is None:
            raise ProviderError("API_ENDPOINT_NOT_FOUND", 404, "找不到对应的 API 接口配置，请在设置中检查。")
        return await _invoke_endpoint(endpoint, name, req, require_vision)
    raise ProviderError("UNKNOWN_PROVIDER", 400, "未知的 AI 引擎。")


async def check_provider(conn, name: str) -> dict:
    if name == "manual_relay":
        return {"ok": True, "provider": name}
    settings = get_settings(conn)
    if name == "codex_cli":
        await cli_codex.invoke(settings["codex_cli"])
        return {"ok": True, "provider": name}
    if name.startswith("api:"):
        result = await invoke_ai(conn, ProviderRequest("仅回复 OK。", "ping", task_label="ping"), name)
        return {"ok": True, "provider": name, "model": result.model, "warnings": result.warnings}
    raise ProviderError("UNKNOWN_PROVIDER", 400, "未知的 AI 引擎。")


async def fetch_endpoint_models(
    conn,
    base_url: str,
    api_key: str = "",
    endpoint_id: str | None = None,
) -> dict:
    resolved_key = (api_key or "").strip()
    if (not resolved_key or "****" in resolved_key) and endpoint_id:
        stored = find_endpoint(get_settings(conn), endpoint_id)
        if stored:
            resolved_key = (stored.get("api_key") or "").strip()
    elif "****" in resolved_key:
        resolved_key = ""

    gemini_native = is_gemini_native_url(base_url)
    if not resolved_key:
        if not gemini_native and _is_local_url(base_url):
            resolved_key = "local"
        else:
            raise ProviderError("API_KEY_MISSING", 400, "请先填写 API 密钥后再拉取模型列表。")

    clean_base = base_url.rstrip("/")
    if gemini_native:
        url = f"{clean_base}/models?pageSize=200"
        headers = {"x-goog-api-key": resolved_key}
    else:
        url = f"{clean_base}/models"
        headers = {"Authorization": f"Bearer {resolved_key}"}

    try:
        async with httpx.AsyncClient(timeout=20) as client:
            res = await client.get(url, headers=headers)
    except (httpx.HTTPError, httpx.InvalidURL, UnicodeError, ValueError):
        raise ProviderError("MODEL_LIST_UNREACHABLE", 502, "无法连接服务地址拉取模型列表，请检查 Base URL 和网络。") from None

    if not res.is_success:
        status = res.status_code
        raise ProviderError(
            "MODEL_LIST_HTTP_ERROR",
            status if 400 <= status < 600 else 502,
            f"拉取模型列表失败（HTTP {status}），请检查 Base URL、密钥或确认服务商开放了 /models 接口。",
        )

    try:
        payload = res.json()
    except ValueError:
        raise invalid_response() from None

    models: list[str] = []
    if gemini_native:
        items = payload.get("models") if isinstance(payload, dict) else None
        if isinstance(items, list):
            for item in items:
                if not isinstance(item, dict):
                    continue
                methods = item.get("supportedGenerationMethods")
                if isinstance(methods, list) and "generateContent" not in methods:
                    continue
                raw_name = str(item.get("name") or "").strip()
                if raw_name:
                    models.append(raw_name.removeprefix("models/"))
    else:
        items = None
        if isinstance(payload, dict):
            items = payload.get("data") if isinstance(payload.get("data"), list) else payload.get("models")
        elif isinstance(payload, list):
            items = payload
        if isinstance(items, list):
            for item in items:
                if isinstance(item, str) and item.strip():
                    models.append(item.strip())
                elif isinstance(item, dict):
                    mid = str(item.get("id") or item.get("name") or "").strip()
                    if mid:
                        models.append(mid)

    unique_models = sorted(dict.fromkeys(models))
    return {"models": unique_models, "count": len(unique_models)}
