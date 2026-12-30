import json
import os
from copy import deepcopy
from uuid import uuid4

from dotenv import dotenv_values
from fastapi import HTTPException

from ..config import APP_DIR, BUNDLE_ROOT, IS_FROZEN, REPO_ROOT
from ..database import now
from ..models.schemas import ApiEndpointCreate, ApiEndpointPatch, CodexSettings, ProviderSettings

DEFAULT_GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_DEEPSEEK_URL = "https://api.deepseek.com/v1"

_ENV_KEYS = (
    "DEFAULT_TEXT_PROVIDER",
    "DEFAULT_VISION_PROVIDER",
    "OPENAI_COMPAT_BASE_URL",
    "OPENAI_COMPAT_API_KEY",
    "OPENAI_COMPAT_MODEL",
    "GEMINI_API_KEY",
    "GEMINI_PRIMARY_MODEL",
    "GEMINI_FALLBACK_MODEL",
    "ENABLE_CODEX_CLI",
    "CODEX_MODEL",
    "CODEX_REASONING_EFFORT",
)


def _map_legacy_provider(value: str | None, valid_ids: set[str], *, vision: bool = False) -> str:
    if not value:
        return "manual_relay"
    mapping = {
        "gemini_api": "api:gemini",
        "openai_compat": "api:deepseek",
        "claude_cli": "manual_relay",
    }
    mapped = mapping.get(value, value)
    if mapped == "manual_relay":
        return "manual_relay"
    if mapped == "codex_cli":
        return "manual_relay" if vision else "codex_cli"
    if mapped.startswith("api:") and mapped[4:] in valid_ids:
        return mapped
    return "manual_relay"


def _defaults() -> dict:
    env_root = APP_DIR if (IS_FROZEN and REPO_ROOT == BUNDLE_ROOT) else REPO_ROOT
    env = {**dotenv_values(env_root / ".env", encoding="utf-8-sig"), **os.environ}
    gemini_key = (env.get("GEMINI_API_KEY") or "").strip()
    openai_key = (env.get("OPENAI_COMPAT_API_KEY") or "").strip()
    endpoints = [
        {
            "id": "gemini",
            "name": "Google Gemini",
            "base_url": DEFAULT_GEMINI_URL,
            "api_key": gemini_key,
            "model": (env.get("GEMINI_PRIMARY_MODEL") or "gemini-4-hydrogen").strip(),
            "fallback_model": (env.get("GEMINI_FALLBACK_MODEL") or "gemini-helium").strip(),
            "supports_vision": True,
        },
        {
            "id": "deepseek",
            "name": "DeepSeek",
            "base_url": (env.get("OPENAI_COMPAT_BASE_URL") or DEFAULT_DEEPSEEK_URL).strip(),
            "api_key": openai_key,
            "model": (env.get("OPENAI_COMPAT_MODEL") or "deepseek-chat").strip(),
            "fallback_model": "",
            "supports_vision": False,
        },
    ]
    valid_ids = {ep["id"] for ep in endpoints}
    codex_raw = {}
    for field, var in (("enabled", "ENABLE_CODEX_CLI"), ("model", "CODEX_MODEL"),
                       ("reasoning_effort", "CODEX_REASONING_EFFORT")):
        if env.get(var) not in (None, ""):
            codex_raw[field] = env[var]
    codex = CodexSettings.model_validate(codex_raw).model_dump()
    default_text = _map_legacy_provider(env.get("DEFAULT_TEXT_PROVIDER"), valid_ids, vision=False)
    default_vision_env = env.get("DEFAULT_VISION_PROVIDER")
    if default_vision_env:
        default_vision = _map_legacy_provider(default_vision_env, valid_ids, vision=True)
    else:
        default_vision = "api:gemini" if gemini_key else "manual_relay"
    return {
        "default_text_provider": default_text,
        "default_vision_provider": default_vision,
        "api_endpoints": endpoints,
        "codex_cli": codex,
    }


def _normalize(raw: dict) -> tuple[dict, bool]:
    changed = False
    if "api_endpoints" not in raw:
        changed = True
        endpoints = []
        gem = raw.get("gemini_api") if isinstance(raw.get("gemini_api"), dict) else {}
        oai = raw.get("openai_compat") if isinstance(raw.get("openai_compat"), dict) else {}
        endpoints.append({
            "id": "gemini",
            "name": "Google Gemini",
            "base_url": DEFAULT_GEMINI_URL,
            "api_key": str(gem.get("api_key", "")),
            "model": str(gem.get("primary_model") or "gemini-4-hydrogen"),
            "fallback_model": str(gem.get("fallback_model", "gemini-helium")),
            "supports_vision": True,
        })
        endpoints.append({
            "id": "deepseek",
            "name": "DeepSeek",
            "base_url": str(oai.get("base_url") or DEFAULT_DEEPSEEK_URL),
            "api_key": str(oai.get("api_key", "")),
            "model": str(oai.get("model") or "deepseek-chat"),
            "fallback_model": "",
            "supports_vision": False,
        })
        codex = CodexSettings.model_validate(raw.get("codex_cli") or {}).model_dump()
        valid_ids = {ep["id"] for ep in endpoints}
        migrated = {
            "default_text_provider": _map_legacy_provider(raw.get("default_text_provider"), valid_ids, vision=False),
            "default_vision_provider": _map_legacy_provider(
                raw.get("default_vision_provider"), valid_ids, vision=True
            ),
            "api_endpoints": endpoints,
            "codex_cli": codex,
        }
        if migrated["default_vision_provider"] == "api:gemini" and not endpoints[0]["api_key"]:
            migrated["default_vision_provider"] = "manual_relay"
        return migrated, True

    data = deepcopy(raw)
    if "claude_cli" in data:
        data.pop("claude_cli", None)
        changed = True
    valid_ids = {ep["id"] for ep in data.get("api_endpoints", []) if isinstance(ep, dict) and ep.get("id")}
    fixed_text = _map_legacy_provider(data.get("default_text_provider"), valid_ids, vision=False)
    fixed_vision = _map_legacy_provider(data.get("default_vision_provider"), valid_ids, vision=True)
    if fixed_text != data.get("default_text_provider"):
        data["default_text_provider"] = fixed_text
        changed = True
    if fixed_vision != data.get("default_vision_provider"):
        data["default_vision_provider"] = fixed_vision
        changed = True
    return data, changed


def _write(conn, key: str, value: dict) -> None:
    conn.execute(
        """INSERT INTO app_settings(key, value_json, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,
           updated_at=excluded.updated_at""",
        (key, json.dumps(value, ensure_ascii=False), now()),
    )


def get_settings(conn) -> dict:
    query = "SELECT value_json FROM app_settings WHERE key=?"
    row = conn.execute(query, ("ai_providers",)).fetchone()
    if row is None:
        own_transaction = not conn.in_transaction
        conn.execute(
            "INSERT OR IGNORE INTO app_settings VALUES (?, ?, ?)",
            ("ai_providers", json.dumps(_defaults(), ensure_ascii=False), now()),
        )
        if own_transaction:
            conn.commit()
        row = conn.execute(query, ("ai_providers",)).fetchone()
    parsed = json.loads(row[0])
    normalized, changed = _normalize(parsed)
    if changed:
        own_transaction = not conn.in_transaction
        _write(conn, "ai_providers", normalized)
        conn.execute("DELETE FROM app_settings WHERE key='claude_cli_usage'")
        if own_transaction:
            conn.commit()
    return normalized


def _mask_key(key: str) -> str:
    if not key:
        return ""
    prefix = "sk-" if key.startswith("sk-") else ""
    return f"{prefix}****{key[-4:]}" if len(key) > 8 else "****"


def mask_settings(raw: dict) -> dict:
    masked = deepcopy(raw)
    for ep in masked.get("api_endpoints", []):
        key = ep.get("api_key", "")
        ep["has_api_key"] = bool(key)
        ep["api_key"] = _mask_key(key)
    return masked


def _validate_provider_choice(raw: dict, value: str, *, vision: bool) -> None:
    if value == "manual_relay":
        return
    if value == "codex_cli":
        if vision:
            raise HTTPException(422, "图片任务不支持 Codex CLI，请选择支持识图的 API 接口或手工中转。")
        return
    if value.startswith("api:"):
        target_id = value[4:]
        endpoint = next((ep for ep in raw["api_endpoints"] if ep["id"] == target_id), None)
        if endpoint is None:
            raise HTTPException(422, "所选 API 接口不存在。")
        if vision and not endpoint.get("supports_vision"):
            raise HTTPException(422, f"接口「{endpoint['name']}」未开启图片识别，请先勾选支持识图。")
        return
    raise HTTPException(422, "未知的默认引擎。")


def patch_settings(conn, patch: ProviderSettings) -> dict:
    conn.execute("BEGIN IMMEDIATE")
    raw = get_settings(conn)
    changes = patch.model_dump(exclude_unset=True)
    if "default_text_provider" in changes:
        _validate_provider_choice(raw, changes["default_text_provider"], vision=False)
        raw["default_text_provider"] = changes["default_text_provider"]
    if "default_vision_provider" in changes:
        _validate_provider_choice(raw, changes["default_vision_provider"], vision=True)
        raw["default_vision_provider"] = changes["default_vision_provider"]
    if "codex_cli" in changes and isinstance(changes["codex_cli"], dict):
        raw["codex_cli"].update(changes["codex_cli"])
    _write(conn, "ai_providers", raw)
    return mask_settings(raw)


def create_endpoint(conn, body: ApiEndpointCreate) -> dict:
    conn.execute("BEGIN IMMEDIATE")
    raw = get_settings(conn)
    key = body.api_key.strip()
    if body.clear_api_key or "****" in key:
        key = ""
    endpoint = {
        "id": f"ep_{uuid4().hex[:8]}",
        "name": body.name,
        "base_url": body.base_url.rstrip("/"),
        "api_key": key,
        "model": body.model,
        "fallback_model": body.fallback_model.strip(),
        "supports_vision": body.supports_vision,
    }
    raw["api_endpoints"].append(endpoint)
    _write(conn, "ai_providers", raw)
    return {**mask_settings(raw), "created_id": endpoint["id"]}


def patch_endpoint(conn, endpoint_id: str, body: ApiEndpointPatch) -> dict:
    conn.execute("BEGIN IMMEDIATE")
    raw = get_settings(conn)
    endpoint = next((ep for ep in raw["api_endpoints"] if ep["id"] == endpoint_id), None)
    if endpoint is None:
        raise HTTPException(404, "找不到指定的 API 接口配置。")
    changes = body.model_dump(exclude_unset=True)
    changes.pop("has_api_key", None)
    clear_key = changes.pop("clear_api_key", False)
    incoming_key = changes.pop("api_key", None)
    if clear_key:
        endpoint["api_key"] = ""
    elif incoming_key is not None:
        cleaned = incoming_key.strip()
        if cleaned and "****" not in cleaned:
            endpoint["api_key"] = cleaned
    if "base_url" in changes and changes["base_url"] is not None:
        changes["base_url"] = changes["base_url"].rstrip("/")
    if "fallback_model" in changes and changes["fallback_model"] is not None:
        changes["fallback_model"] = changes["fallback_model"].strip()
    for field, value in changes.items():
        if value is not None:
            endpoint[field] = value
    # If vision support was turned off while set as default vision provider, fall back cleanly.
    if not endpoint.get("supports_vision") and raw["default_vision_provider"] == f"api:{endpoint_id}":
        raw["default_vision_provider"] = "manual_relay"
    _write(conn, "ai_providers", raw)
    return mask_settings(raw)


def delete_endpoint(conn, endpoint_id: str) -> dict:
    conn.execute("BEGIN IMMEDIATE")
    raw = get_settings(conn)
    before = len(raw["api_endpoints"])
    raw["api_endpoints"] = [ep for ep in raw["api_endpoints"] if ep["id"] != endpoint_id]
    if len(raw["api_endpoints"]) == before:
        raise HTTPException(404, "找不到指定的 API 接口配置。")
    ref = f"api:{endpoint_id}"
    if raw["default_text_provider"] == ref:
        raw["default_text_provider"] = "manual_relay"
    if raw["default_vision_provider"] == ref:
        raw["default_vision_provider"] = "manual_relay"
    _write(conn, "ai_providers", raw)
    return mask_settings(raw)


def find_endpoint(settings: dict, endpoint_id: str) -> dict | None:
    return next((ep for ep in settings.get("api_endpoints", []) if ep.get("id") == endpoint_id), None)
