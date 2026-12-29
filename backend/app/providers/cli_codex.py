import asyncio
import json
import os
import tempfile
import tomllib
from pathlib import Path
from time import monotonic

from ..config import get_db_path
from .base import ProviderError, ProviderRequest, response, run_cli, serial_cli
from .manual_relay import prompt_bundle

_lock = asyncio.Lock()


def _codex_home() -> Path:
    custom = os.environ.get("CODEX_HOME", "").strip()
    return Path(custom).expanduser() if custom else (Path.home() / ".codex")


def _extract_efforts(raw_levels) -> list[str]:
    efforts: list[str] = []
    if not isinstance(raw_levels, list):
        return efforts
    for item in raw_levels:
        if isinstance(item, str) and item.strip():
            efforts.append(item.strip())
        elif isinstance(item, dict):
            val = str(item.get("effort") or "").strip()
            if val:
                efforts.append(val)
    return list(dict.fromkeys(efforts))


def list_codex_models() -> dict:
    """Read locally cached Codex model catalog without exposing auth or identity fields."""
    home = _codex_home()
    default_model = ""
    config_file = home / "config.toml"
    if config_file.is_file():
        try:
            cfg = tomllib.loads(config_file.read_text(encoding="utf-8-sig"))
            if isinstance(cfg.get("model"), str):
                default_model = cfg["model"].strip()
        except (OSError, UnicodeError, tomllib.TOMLDecodeError):
            pass

    cache_file = home / "models_cache.json"
    if not cache_file.is_file():
        return {
            "models": [],
            "default_model": default_model,
            "fetched_at": None,
            "message": "尚未找到本机 Codex 模型缓存，请先在终端运行一次 codex 登录或对话后再刷新。",
        }

    try:
        payload = json.loads(cache_file.read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeError, ValueError):
        return {
            "models": [],
            "default_model": default_model,
            "fetched_at": None,
            "message": "读取本机 Codex 模型缓存失败，请直接手动输入模型名。",
        }

    raw_models = payload.get("models", []) if isinstance(payload, dict) else (payload if isinstance(payload, list) else [])
    has_visibility = any(isinstance(m, dict) and "visibility" in m for m in raw_models)
    models = []
    for item in raw_models:
        if not isinstance(item, dict):
            continue
        if has_visibility and item.get("visibility") != "list":
            continue
        slug = str(item.get("slug") or item.get("id") or "").strip()
        if not slug:
            continue
        models.append({
            "id": slug,
            "display_name": str(item.get("display_name") or slug).strip(),
            "description": str(item.get("description") or "").strip(),
            "efforts": _extract_efforts(item.get("supported_reasoning_levels")),
            "default_effort": str(item.get("default_reasoning_level") or "medium").strip(),
        })

    return {
        "models": models,
        "default_model": default_model,
        "fetched_at": payload.get("fetched_at") if isinstance(payload, dict) else None,
        "message": "" if models else "本机缓存中暂无可见模型，请手动输入或先在终端运行一次 codex。",
    }


def _env():
    return {k: v for k, v in os.environ.items() if k.upper() != "OPENAI_API_KEY"}


async def _check_codex_auth():
    output = await run_cli(["codex", "login", "status"], _env(), include_stderr=True)
    if "Logged in using ChatGPT" not in output:
        raise ProviderError("CODEX_AUTH_REQUIRED", 403, "请使用 ChatGPT 账号登录 Codex。")


async def invoke(config, req: ProviderRequest | None = None):
    if not config["enabled"]:
        raise ProviderError("CODEX_CLI_DISABLED", 403, "尚未启用 Codex CLI。")
    async with serial_cli(_lock, "codex") as sandbox:
        await _check_codex_auth()
        if req is None:
            return
        started = monotonic()
        with tempfile.TemporaryDirectory(dir=get_db_path().parent) as temp:
            out = Path(temp) / "answer.txt"
            args = ["codex", "exec", "-C", str(sandbox), "-s", "read-only", "-c",
                    f'model_reasoning_effort="{config["reasoning_effort"]}"', "-o", str(out)]
            if config["model"]:
                args.extend(["-m", config["model"]])
            await run_cli([*args, "-"], _env(), prompt_bundle(req))
            try:
                content = out.read_text(encoding="utf-8-sig")
            except (OSError, UnicodeError):
                raise ProviderError("CODEX_NO_OUTPUT", 502, "Codex 未写入有效答复。") from None
        return response(req, "codex_cli", config["model"] or "default", content, started)
