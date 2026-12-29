from time import monotonic

import httpx

from .base import ProviderError, ProviderRequest, invalid_response, post_json, response


async def invoke(endpoint: dict, req: ProviderRequest, provider_id: str = "gemini_api"):
    api_key = (endpoint.get("api_key") or "").strip()
    if not api_key:
        raise ProviderError("API_KEY_MISSING", 400, f"请先为「{endpoint.get('name', 'Gemini')}」填写 API 密钥。")
    started = monotonic()
    parts = [{"text": req.user_prompt}]
    parts.extend({"inlineData": {"mimeType": i.mime_type, "data": i.data_base64}} for i in req.images)
    payload = {
        "systemInstruction": {"parts": [{"text": req.system_prompt}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"temperature": req.temperature},
    }
    if req.expect_json:
        payload["generationConfig"]["responseMimeType"] = "application/json"
    headers = {"x-goog-api-key": api_key}
    base_url = endpoint.get("base_url", "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
    model = endpoint.get("model") or endpoint.get("primary_model")
    fallback = (endpoint.get("fallback_model") or "").strip()
    warnings = []
    async with httpx.AsyncClient(timeout=90) as client:
        async def generate(name: str):
            url = f"{base_url}/models/{name}:generateContent"
            return await post_json(client, url, headers, payload, "GEMINI_API")

        try:
            data = await generate(model)
        except ProviderError as exc:
            if exc.status_code != 429 or not fallback or fallback == model:
                raise
            model = fallback
            data = await generate(model)
            warnings.append(f"主模型触发 429 限流，已自动降级为 {model}")
    try:
        parts = data["candidates"][0]["content"]["parts"]
        text = "".join(p["text"] for p in parts if "text" in p and not p.get("thought"))
    except (TypeError, KeyError, IndexError, AttributeError):
        raise invalid_response() from None
    return response(req, provider_id, model, text, started, data.get("usageMetadata"), warnings)
