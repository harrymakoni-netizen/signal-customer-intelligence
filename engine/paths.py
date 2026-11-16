"""Filesystem locations. The raw data folder comes from SIGNAL_DATA (default data/raw/)."""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def data_dir() -> Path:
    """Folder holding the raw input files. Gitignored; never committed."""
    p = Path(os.environ.get("SIGNAL_DATA", "data/raw/"))
    return p if p.is_absolute() else ROOT / p


CACHE_DIR = ROOT / "data" / "cache"
OUT_DIR = ROOT / "data" / "out"
