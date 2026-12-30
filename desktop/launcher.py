"""Windows standalone desktop entry point for Teach Your Self."""

from __future__ import annotations

import ctypes
import logging
import os
import runpy
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

WINDOW_TITLE = "Teach Your Self · 全学科自学与备考导师"
MUTEX_NAME = "Local\\TeachYourSelfDesktopAppMutex"
PORT_RANGE = range(18420, 18461)
ALLOWED_SCRIPTS = {"render_handout_tex.py", "compile_pdf.py"}


def _ensure_repo_on_path() -> None:
    if getattr(sys, "frozen", False):
        return
    repo_root = str(Path(__file__).resolve().parents[1])
    if repo_root not in sys.path:
        sys.path.insert(0, repo_root)


def _handle_run_script() -> bool:
    """Allow frozen pdf_engine to invoke bundled helper scripts without launching a second GUI."""
    if len(sys.argv) < 3 or sys.argv[1] != "--run-script":
        return False
    script_name = Path(sys.argv[2]).name
    if script_name not in ALLOWED_SCRIPTS:
        sys.stderr.write(f"Disallowed script: {script_name}\n")
        raise SystemExit(2)
    _ensure_repo_on_path()
    from backend.app.config import SCRIPTS_DIR

    script_path = (SCRIPTS_DIR / script_name).resolve()
    if not script_path.is_file():
        sys.stderr.write(f"Bundled script not found: {script_path}\n")
        raise SystemExit(2)
    sys.argv = [str(script_path), *sys.argv[3:]]
    runpy.run_path(str(script_path), run_name="__main__")
    raise SystemExit(0)


def _show_error_box(title: str, message: str) -> None:
    if os.name == "nt":
        try:
            ctypes.windll.user32.MessageBoxW(None, message, title, 0x10)
            return
        except Exception:
            pass
    sys.stderr.write(f"{title}: {message}\n")


def _focus_existing_window() -> bool:
    if os.name != "nt":
        return False
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, WINDOW_TITLE)
        if hwnd:
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            user32.SetForegroundWindow(hwnd)
            return True
    except Exception:
        pass
    return False


def _acquire_single_instance_mutex():
    if os.name != "nt":
        return None, True
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
    if not handle:
        return None, True
    already_exists = kernel32.GetLastError() == 183  # ERROR_ALREADY_EXISTS
    if already_exists:
        kernel32.CloseHandle(handle)
        return None, False
    return handle, True


def _release_mutex(handle) -> None:
    if os.name == "nt" and handle:
        try:
            ctypes.windll.kernel32.CloseHandle(handle)
        except Exception:
            pass


def _work_area_size() -> tuple[int, int]:
    if os.name == "nt":
        class RECT(ctypes.Structure):
            _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long), ("right", ctypes.c_long), ("bottom", ctypes.c_long)]

        rect = RECT()
        try:
            if ctypes.windll.user32.SystemParametersInfoW(48, 0, ctypes.byref(rect), 0):  # SPI_GETWORKAREA
                width = max(640, rect.right - rect.left)
                height = max(560, rect.bottom - rect.top)
                return width, height
        except Exception:
            pass
    return 1440, 900


def _pick_port() -> int:
    for port in PORT_RANGE:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _setup_logging(app_root: Path) -> Path:
    log_dir = app_root / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / "desktop.log"
    # Keep desktop.log compact across restarts.
    if log_file.exists() and log_file.stat().st_size > 2 * 1024 * 1024:
        backup = log_dir / "desktop.prev.log"
        backup.unlink(missing_ok=True)
        log_file.rename(backup)
    if sys.stdout is None or sys.stderr is None:
        stream = log_file.open("a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = stream
        if sys.stderr is None:
            sys.stderr = stream
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=[logging.FileHandler(log_file, encoding="utf-8")],
    )
    return log_file


def _wait_health(port: int, server_error: list[BaseException], timeout: float = 15.0) -> bool:
    url = f"http://127.0.0.1:{port}/api/health"
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if server_error:
            return False
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return True
        except (urllib.error.URLError, OSError):
            time.sleep(0.12)
    return False


def _run_smoke_test(port: int) -> int:
    """Headless self-check for frozen packaging verification."""
    import json
    import tempfile

    base = f"http://127.0.0.1:{port}"
    with urllib.request.urlopen(f"{base}/api/health", timeout=5) as resp:
        health = json.loads(resp.read().decode("utf-8"))
        assert resp.status == 200 and health.get("status") == "ok", f"Bad health: {health}"
    with urllib.request.urlopen(f"{base}/", timeout=5) as resp:
        html = resp.read().decode("utf-8", errors="replace")
        assert resp.status == 200 and "Teach Your Self" in html, "Frontend index missing"
    with urllib.request.urlopen(f"{base}/api/courses", timeout=5) as resp:
        courses = json.loads(resp.read().decode("utf-8"))
        assert resp.status == 200 and isinstance(courses, list), f"Bad courses: {courses}"
        assert len(courses) == 0, f"Expected clean empty DB by default, got {len(courses)}"

    # Verify frozen helper script execution (render_handout_tex.py).
    from backend.app.services.pdf_engine import _run

    with tempfile.TemporaryDirectory(prefix="tys-smoke-") as tmp:
        md = Path(tmp) / "sample.md"
        tex = Path(tmp) / "sample.tex"
        md.write_text("# 测试讲义\n\n## 核心概念\n\n满足 $f'(x)=2x$。\n", encoding="utf-8")
        _run("render_handout_tex.py", md, tex, "--kind", "handout", "--layout", "compact")
        assert tex.is_file() and tex.stat().st_size > 200, "Generated .tex is empty"

    print(f"SMOKE_OK port={port} courses={len(courses)} db={health.get('db_path')}")
    return 0


def main() -> int:
    _handle_run_script()
    smoke_mode = "--smoke-test" in sys.argv[1:]
    _ensure_repo_on_path()

    from backend.app.config import BUNDLE_ROOT, _data_dir

    data_dir = _data_dir()
    app_root = data_dir.parent if data_dir.name.lower() == "data" else data_dir
    log_file = _setup_logging(app_root)
    logger = logging.getLogger("teach_your_self.desktop")

    mutex = None
    if not smoke_mode:
        mutex, acquired = _acquire_single_instance_mutex()
        if not acquired:
            logger.info("Another Teach Your Self instance is already running; focusing existing window.")
            if not _focus_existing_window():
                _show_error_box(
                    "Teach Your Self 已在运行",
                    "Teach Your Self 已经在运行中，请在任务栏中切换回已有窗口。",
                )
            return 0

    import uvicorn
    from backend.app.main import app

    class _DesktopServer(uvicorn.Server):
        def install_signal_handlers(self) -> None:
            return

    port = _pick_port()
    server_error: list[BaseException] = []
    config = uvicorn.Config(
        app=app,
        host="127.0.0.1",
        port=port,
        log_config=None,
        access_log=False,
    )
    server = _DesktopServer(config)

    def _serve() -> None:
        try:
            server.run()
        except BaseException as exc:  # noqa: BLE001
            logger.exception("Embedded backend failed to run")
            server_error.append(exc)

    thread = threading.Thread(target=_serve, name="tys-backend", daemon=True)
    thread.start()
    logger.info("Starting embedded backend on http://127.0.0.1:%s (data=%s)", port, data_dir)

    try:
        if not _wait_health(port, server_error, timeout=15.0):
            detail = str(server_error[0]) if server_error else "内置后端启动超时。"
            logger.error("Backend failed to become healthy: %s", detail)
            _show_error_box(
                "Teach Your Self 启动失败",
                f"内置服务未能正常启动：{detail}\n\n详细日志位置：\n{log_file}",
            )
            return 1

        if smoke_mode:
            return _run_smoke_test(port)

        import webview

        webview.settings["ALLOW_DOWNLOADS"] = True
        webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True

        work_w, work_h = _work_area_size()
        win_w = min(1360, max(960, work_w - 60))
        win_h = min(880, max(680, work_h - 60))
        storage_dir = app_root / "webview2"
        storage_dir.mkdir(parents=True, exist_ok=True)
        icon_candidate = BUNDLE_ROOT / "desktop" / "app.ico"
        icon_path = str(icon_candidate) if icon_candidate.is_file() else None

        webview.create_window(
            WINDOW_TITLE,
            url=f"http://127.0.0.1:{port}/",
            width=win_w,
            height=win_h,
            min_size=(420, 620),
            resizable=True,
            text_select=True,
            zoomable=True,
            background_color="#edf0ea",
        )
        try:
            webview.start(
                gui="edgechromium",
                private_mode=False,
                storage_path=str(storage_dir),
                icon=icon_path,
            )
        except Exception as exc:
            logger.exception("WebView2 window failed to start")
            _show_error_box(
                "无法打开桌面窗口",
                "需要系统内置的 Microsoft Edge WebView2 Runtime 才能运行桌面窗口。\n"
                f"错误信息：{exc}\n\n请安装 Edge WebView2 Runtime 后重试，或查看日志：\n{log_file}",
            )
            return 1
        return 0
    finally:
        logger.info("Shutting down embedded backend...")
        server.should_exit = True
        thread.join(timeout=5.0)
        _release_mutex(mutex)


if __name__ == "__main__":
    raise SystemExit(main())
