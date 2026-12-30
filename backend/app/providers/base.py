import asyncio
import errno
import json
import os
import re
import shutil
import subprocess
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass, field
from pathlib import Path
from time import monotonic

import httpx

from ..config import REPO_ROOT, get_db_path

if os.name == "nt":
    import msvcrt
else:
    import fcntl


class ProviderError(Exception):
    def __init__(self, code: str, status_code: int, message: str):
        super().__init__(message)
        self.code = code
        self.status_code = status_code
        self.message = message


@dataclass
class ImageAttachment:
    mime_type: str
    data_base64: str


@dataclass
class ProviderRequest:
    system_prompt: str
    user_prompt: str
    images: list[ImageAttachment] = field(default_factory=list)
    expect_json: bool = False
    temperature: float = 0.4
    task_label: str = ""


@dataclass
class ProviderResponse:
    provider: str
    model: str
    content: str
    parsed_json: dict | list | None = None
    manual_relay: bool = False
    prompt_bundle: str | None = None
    usage: dict | None = None
    latency_ms: int = 0
    warnings: list[str] = field(default_factory=list)


def extract_json_block(text: str) -> dict | list | None:
    decoder = json.JSONDecoder()
    # A handout may itself contain fenced code. Prefer an intact outer object.
    stripped = text.lstrip()
    if stripped.startswith(("{", "[")):
        try:
            return decoder.raw_decode(stripped)[0]
        except (ValueError, RecursionError):
            pass
    fences = re.findall(r"\x60{3}(?:json)?\s*(.*?)\x60{3}", text, re.I | re.S)
    for source in [*fences, text]:
        for match in re.finditer(r"[\[{]", source):
            try:
                value, _ = decoder.raw_decode(source, match.start())
                return value
            except (ValueError, RecursionError):
                continue
    return None


def invalid_response():
    return ProviderError("INVALID_PROVIDER_RESPONSE", 502, "模型返回的内容不符合要求，请核对输出格式。")


def response(req, provider, model, content, started, usage=None, warnings=None):
    if not isinstance(content, str) or not content.strip():
        raise invalid_response()
    return ProviderResponse(provider, model, content,
                            parsed_json=extract_json_block(content) if req.expect_json else None,
                            latency_ms=int((monotonic() - started) * 1000),
                            usage=usage, warnings=warnings or [])


async def post_json(client, url, headers, payload, provider):
    try:
        result = await client.post(url, headers=headers, json=payload)
    except (httpx.HTTPError, httpx.InvalidURL, UnicodeError, ValueError):
        raise ProviderError(provider + "_UNREACHABLE", 502, "无法连接模型服务，请检查地址和网络。") from None
    if not result.is_success:
        status = result.status_code
        raise ProviderError(provider + "_HTTP_ERROR", status if 400 <= status < 600 else 502,
                            f"模型服务返回 HTTP {status}，请检查密钥、模型名称和配额。")
    try:
        return result.json()
    except ValueError:
        raise invalid_response() from None


def _sandbox():
    return get_db_path().parent / "cli_sandbox"


@asynccontextmanager
async def serial_cli(lock, name):
    root = get_db_path().parent
    root.mkdir(parents=True, exist_ok=True)
    async with lock:
        # Closing the file releases the OS lock, including on cancellation.
        with (root / f"cli_{name}.lock").open("a+b") as handle:
            handle.seek(0)
            while True:
                try:
                    if os.name == "nt":
                        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                    else:
                        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except OSError as exc:
                    if exc.errno not in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
                        raise
                    await asyncio.sleep(0.1)
            sandbox = _sandbox()
            sandbox.mkdir(exist_ok=True)
            expected_sandbox = get_db_path().parent.resolve() / "cli_sandbox"
            if (sandbox.is_symlink() or sandbox.resolve() != expected_sandbox
                    or sandbox.resolve() in (REPO_ROOT.resolve(), Path.home().resolve())
                    or any(sandbox.iterdir())):
                raise ProviderError("CLI_SANDBOX_INVALID", 409, "CLI 工作目录需要是独立空目录。")
            yield sandbox


async def run_cli(args, env, prompt=None, *, include_stderr=False, on_start=None):
    name = args[0]
    executable = shutil.which(name)
    if not executable:
        raise ProviderError("CLI_NOT_INSTALLED", 503, f"未找到 {name} 命令。")
    extra = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {}
    try:
        process = await asyncio.create_subprocess_exec(
            executable, *args[1:], cwd=str(_sandbox()), env=env, stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, **extra,
        )
    except OSError:
        raise ProviderError("CLI_START_FAILED", 502, f"无法启动 {name}。") from None
    try:
        if on_start:
            on_start()
        output, errors = await asyncio.wait_for(
            process.communicate((prompt or "").encode("utf-8")), timeout=300 if prompt else 20)
    except asyncio.TimeoutError:
        raise ProviderError("CLI_TIMEOUT", 504, f"{name} 响应超时。") from None
    finally:
        if process.returncode is None:
            with suppress(ProcessLookupError):
                process.kill()
            await process.wait()
    if process.returncode:
        raise ProviderError("CLI_FAILED" if prompt else "CLI_AUTH_FAILED", 502 if prompt else 403,
                            f"{name} 命令执行失败，请检查登录状态和配置。")
    if include_stderr:
        output += b"\n" + errors
    return output.decode("utf-8-sig", errors="replace")
