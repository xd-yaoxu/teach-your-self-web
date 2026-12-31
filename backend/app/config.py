import os
import sys
from pathlib import Path

IS_FROZEN = bool(getattr(sys, "frozen", False))
if IS_FROZEN:
    BUNDLE_ROOT = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent)).resolve()
    APP_DIR = Path(sys.executable).resolve().parent
    REPO_ROOT = BUNDLE_ROOT
else:
    REPO_ROOT = Path(__file__).resolve().parents[2]
    BUNDLE_ROOT = REPO_ROOT
    APP_DIR = REPO_ROOT

SCRIPTS_DIR = BUNDLE_ROOT / "backend" / "scripts"


def _default_data_dir() -> Path:
    if not IS_FROZEN:
        return REPO_ROOT / "data"
    portable_dir = APP_DIR / "data"
    if (APP_DIR / "portable.flag").exists() or portable_dir.exists():
        return portable_dir
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        return Path(local_app_data) / "TeachYourSelf" / "data"
    return Path.home() / ".teach-your-self" / "data"


DATA_DIR = Path(os.environ.get("TYS_DATA_DIR") or _default_data_dir()).expanduser().resolve()


def _data_dir() -> Path:
    # Also respect overrides set after importing the ASGI app.
    return Path(os.environ.get("TYS_DATA_DIR") or DATA_DIR).expanduser().resolve()


def get_db_path() -> Path:
    return _data_dir() / "teach_your_self.db"


def get_exports_dir() -> Path:
    return _data_dir() / "exports"


def get_uploads_dir() -> Path:
    return _data_dir() / "uploads"


def get_textbooks_dir() -> Path:
    return _data_dir() / "textbooks"


def get_flashcard_pdfs_dir() -> Path:
    return _data_dir() / "flashcard_pdfs"


def get_relay_images_dir() -> Path:
    return _data_dir() / "relay_images"


def ensure_data_dirs() -> None:
    for directory in (get_exports_dir(), get_uploads_dir(), get_textbooks_dir(),
                      get_flashcard_pdfs_dir(), get_relay_images_dir()):
        directory.mkdir(parents=True, exist_ok=True)
