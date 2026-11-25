"""Tests run on a developer machine or CI: give DuckDB more room than the small-instance defaults so the suite stays fast.
tests/test_db.py checks the defaults and the overrides directly."""

import os

os.environ.setdefault("SIGNAL_ENGINE_MEM", "2GB")
os.environ.setdefault("SIGNAL_ENGINE_THREADS", "4")
