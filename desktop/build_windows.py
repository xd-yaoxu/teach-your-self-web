"""Build a standalone Windows desktop package (dist-desktop/TeachYourSelf + .zip)."""

from __future__ import annotations

import argparse
import shutil
import struct
import subprocess
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import pymupdf

REPO_ROOT = Path(__file__).resolve().parents[1]
DESKTOP_DIR = REPO_ROOT / "desktop"
FRONTEND_DIR = REPO_ROOT / "frontend"
FRONTEND_DIST = FRONTEND_DIR / "dist"
BACKEND_SCRIPTS = REPO_ROOT / "backend" / "scripts"
DIST_ROOT = REPO_ROOT / "dist-desktop"
BUILD_ROOT = REPO_ROOT / "build-desktop"
APP_NAME = "TeachYourSelf"

ICON_SIZES = (16, 24, 32, 48, 64, 128, 256)

HIDDEN_IMPORTS = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.http.httptools_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    "multipart",
    "python_multipart",
    "webview.platforms.edgechromium",
    "webview.platforms.winforms",
    "clr_loader",
    "pythonnet",
]

EXCLUDED_MODULES = [
    "onnxruntime",
    "numpy",
    "networkx",
    "pymupdf_layout",
    "pymupdf4llm",
    "pytest",
    "_pytest",
    "matplotlib",
    "scipy",
    "pandas",
    "tkinter",
    "PIL",
    "IPython",
    "jupyter",
]

README_TEXT = """Teach Your Self · Windows 桌面版使用说明
========================================

1. 启动方式
   直接双击本目录中的 TeachYourSelf.exe 即可打开独立桌面窗口（无需安装 Python 或 Node.js）。

2. 数据保存位置
   - 默认模式：学习数据（课程、讲义、错题本、闪卡、教材资料与设置）保存在
     %LOCALAPPDATA%\\TeachYourSelf\\data
     升级新版程序时直接覆盖程序目录，数据不会丢失。
   - 便携模式：如需把数据随程序文件夹一起拷贝到 U 盘，请在本目录新建一个空文件夹 data
     （或新建空文件 portable.flag），下次启动就会自动把数据读写在当前目录的 data 下。

3. 完整离线与迁移
   可在软件内「设置 → 备份与恢复」随时一键导出脱敏 JSON 备份，或在其他电脑导入恢复。

4. 运行要求
   - Windows 10 / 11（64 位），依赖系统自带的 Microsoft Edge WebView2 Runtime。
   - 首次打开若遇 Windows SmartScreen 提醒，点「更多信息 → 仍要运行」即可。

5. 开源协议与源代码
   - 本软件基于 GNU Affero General Public License v3.0 (AGPL-3.0) 开源，完整许可证与第三方依赖声明见本目录中的 LICENSE 与 THIRD_PARTY_LICENSES.md。
   - 完整源代码仓库：https://github.com/xd-yaoxu/teach-your-self-web
"""


def build_ico(source_png: Path, target_ico: Path) -> None:
    doc = pymupdf.open(source_png)
    try:
        page = doc[0]
        src_w, src_h = page.rect.width, page.rect.height
        images: list[tuple[int, bytes]] = []
        for size in ICON_SIZES:
            mat = pymupdf.Matrix(size / src_w, size / src_h)
            pix = page.get_pixmap(matrix=mat, alpha=True)
            images.append((size, pix.tobytes("png")))
    finally:
        doc.close()

    header = struct.pack("<HHH", 0, 1, len(images))
    entries = bytearray()
    offset = 6 + 16 * len(images)
    blobs = bytearray()
    for size, png_bytes in images:
        dim = 0 if size >= 256 else size
        entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png_bytes), offset))
        blobs.extend(png_bytes)
        offset += len(png_bytes)

    target_ico.parent.mkdir(parents=True, exist_ok=True)
    target_ico.write_bytes(header + bytes(entries) + bytes(blobs))
    print(f"[icon] Generated {target_ico} ({target_ico.stat().st_size:,} bytes)")


def ensure_frontend(rebuild: bool) -> None:
    if rebuild or not (FRONTEND_DIST / "index.html").is_file():
        print("[frontend] Running npm run build...")
        npm = shutil.which("npm.cmd") or shutil.which("npm")
        if not npm:
            raise SystemExit("npm not found on PATH; cannot build frontend.")
        subprocess.run([npm, "run", "build"], cwd=FRONTEND_DIR, check=True)
    else:
        print(f"[frontend] Reusing existing build at {FRONTEND_DIST}")


def run_pyinstaller(icon_path: Path) -> Path:
    cmd = [
        sys.executable, "-m", "PyInstaller",
        "--onedir",
        "--noconsole",
        "--noconfirm",
        "--clean",
        "--name", APP_NAME,
        "--icon", str(icon_path),
        "--distpath", str(DIST_ROOT),
        "--workpath", str(BUILD_ROOT),
        "--specpath", str(BUILD_ROOT),
        "--paths", str(REPO_ROOT),
        "--add-data", f"{FRONTEND_DIST};frontend/dist",
        "--add-data", f"{BACKEND_SCRIPTS};backend/scripts",
        "--add-data", f"{icon_path};desktop",
        "--collect-all", "webview",
        "--collect-all", "clr_loader",
        "--collect-all", "pythonnet",
    ]
    for mod in HIDDEN_IMPORTS:
        cmd.extend(["--hidden-import", mod])
    for mod in EXCLUDED_MODULES:
        cmd.extend(["--exclude-module", mod])
    cmd.append(str(DESKTOP_DIR / "launcher.py"))

    print("[pyinstaller] Building Windows desktop bundle...")
    subprocess.run(cmd, cwd=REPO_ROOT, check=True)
    bundle_dir = (DIST_ROOT / APP_NAME).resolve()
    # PyMuPDF's PyInstaller hook copies optional layout ONNX models (~49 MB) we do not use.
    for unused in (
        bundle_dir / "_internal" / "pymupdf" / "layout",
        bundle_dir / "_internal" / "pymupdf_layout",
    ):
        if unused.exists():
            shutil.rmtree(unused)
            print(f"[prune] Removed unused {unused}")
    return bundle_dir


def package_zip(bundle_dir: Path) -> Path:
    bundle_dir = bundle_dir.resolve()
    (bundle_dir / "使用说明.txt").write_text(README_TEXT, encoding="utf-8", newline="\r\n")
    for doc_name in ("LICENSE", "THIRD_PARTY_LICENSES.md"):
        src_doc = REPO_ROOT / doc_name
        if src_doc.is_file():
            shutil.copy2(src_doc, bundle_dir / doc_name)
    zip_path = DIST_ROOT / f"{APP_NAME}-win64.zip"
    if zip_path.exists():
        zip_path.unlink()
    with ZipFile(zip_path, "w", compression=ZIP_DEFLATED, compresslevel=6) as archive:
        for file_path in sorted(bundle_dir.rglob("*")):
            if file_path.is_file():
                rel = file_path.relative_to(DIST_ROOT)
                archive.write(file_path, arcname=str(rel))
    return zip_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Teach Your Self Windows standalone app.")
    parser.add_argument("--skip-frontend", action="store_true", help="Skip npm run build if frontend/dist already exists.")
    parser.add_argument("--no-zip", action="store_true", help="Skip creating TeachYourSelf-win64.zip.")
    args = parser.parse_args()

    ensure_frontend(rebuild=not args.skip_frontend)
    icon_path = DESKTOP_DIR / "app.ico"
    build_ico(FRONTEND_DIR / "public" / "icon-512.png", icon_path)
    bundle_dir = run_pyinstaller(icon_path)

    total_bytes = sum(p.stat().st_size for p in bundle_dir.rglob("*") if p.is_file())
    print(f"[bundle] {bundle_dir} ({total_bytes / (1024 * 1024):.1f} MB uncompressed)")
    if not args.no_zip:
        zip_path = package_zip(bundle_dir)
        print(f"[zip]    {zip_path} ({zip_path.stat().st_size / (1024 * 1024):.1f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
