"""One place that creates DuckDB connections, so every engine step honours the same memory limits.

A small instance (Render Starter: 512 MB) is killed when ingest or build peaks too high, so DuckDB is told how much
memory it may use and where to spill the rest:
  SIGNAL_ENGINE_MEM      memory_limit, e.g. 300MB (default) or 2GB on a larger instance
  SIGNAL_ENGINE_THREADS  threads (default 1: parallel scans multiply the working set)
  the spill folder is <SIGNAL_DATA_DIR>/tmp/duckdb (default data/tmp/duckdb), created on demand
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import duckdb

DEFAULT_MEM = "300MB"
_MEM = re.compile(r"^\d+(\.\d+)?\s*(KB|MB|GB|KiB|MiB|GiB)$", re.I)


def engine_settings() -> dict[str, str | int]:
    mem = os.environ.get("SIGNAL_ENGINE_MEM", DEFAULT_MEM).strip()
    if not _MEM.match(mem):
        mem = DEFAULT_MEM  # never pass an arbitrary string into a SET statement
    try:
        threads = max(1, int(os.environ.get("SIGNAL_ENGINE_THREADS", "1")))
    except ValueError:
        threads = 1
    tmp = Path(os.environ.get("SIGNAL_DATA_DIR", "data")) / "tmp" / "duckdb"
    return {"memory_limit": mem, "threads": threads, "temp_directory": str(tmp)}


def connect() -> duckdb.DuckDBPyConnection:
    s = engine_settings()
    Path(str(s["temp_directory"])).mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.execute(f"SET memory_limit='{s['memory_limit']}'")
    con.execute(f"SET threads={int(s['threads'])}")
    con.execute("SET temp_directory='" + str(s["temp_directory"]).replace("'", "''") + "'")
    return con
