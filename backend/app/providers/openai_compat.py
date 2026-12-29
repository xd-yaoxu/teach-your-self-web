from time import monotonic
from urllib.parse import urlparse

import httpx

from .base import ProviderError, ProviderRequest, invalid_response, post_json, response


def _is_local_url(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return host in ("localhost", "127.0.0.1", "::1")


async def invoke(endpoint: dict, req: ProviderRequest, provider_id: str = "openai_compat"):
    api_key = (endpoint.get("api_key") or "").strip()
    if not api_key:
        if _is_local_url(endpoint["base_url"]):
            api_key = "local"
        else:
            raise ProviderError("API_KEY_MISSING", 400, f"请先为「{endpoint.get('name', '该接口')}」填写 API 密钥。")
    started = monotonic()
    content = req.user_prompt
    if req.images:
        content = [{"type": "text", "text": req.user_prompt}]
        for image in req.images:
            url = f"data:{image.mime_type};base64,{image.data_base64}"
            content.append({"type": "image_url", "image_url": {"url": url}})

    model = endpoint["model"]
    fallback = (endpoint.get("fallback_model") or "").strip()
    warnings = []
    headers = {"Authorization": "Bearer " + api_key}
    target_url = endpoint["base_url"].rstrip("/") + "/chat/completions"

    async with httpx.AsyncClient(timeout=90) as client:
        async def generate(model_name: str):
            payload = {
                "model": model_name,
                "temperature": req.temperature,
                "messages": [
                    {"role": "system", "content": req.system_prompt},
                    {"role": "user", "content": content},
                ],
            }
            if req.expect_json:
                payload["response_format"] = {"type": "json_object"}
            return await post_json(client, target_url, headers, payload, "API")

        try:
            data = await generate(model)
        except ProviderError as exc:
            if exc.status_code != 429 or not fallback or fallback == model:
                raise
            model = fallback
            data = await generate(model)
            warnings.append(f"主模型触发 429 限流，已自动降级为 {model}")

    try:
        text = data["choices"][0]["message"]["content"]
    except (TypeError, KeyError, IndexError):
        raise invalid_response() from None
    return response(req, provider_id, model, text, started, data.get("usage"), warnings)
