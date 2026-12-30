import os
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = REPO_ROOT / "backend" / "scripts"
DATA_DIR = Path(os.environ.get("TYS_DATA_DIR", REPO_ROOT / "data")).expanduser().resolve()


def _data_dir() -> Path:
    # Also respect overrides set after importing the ASGI app.
    return Path(os.environ.get("TYS_DATA_DIR", DATA_DIR)).expanduser().resolve()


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


def ensure_data_dirs() -> None:
    for directory in (get_exports_dir(), get_uploads_dir(), get_textbooks_dir(), get_flashcard_pdfs_dir()):
        directory.mkdir(parents=True, exist_ok=True)
