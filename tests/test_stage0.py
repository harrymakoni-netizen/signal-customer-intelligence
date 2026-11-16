"""Stage 0: data stays out of git, and the input files match the expected shape."""

import subprocess

import pytest

from engine.check import CUST_FILE, TXN_FILE, run_check
from engine.paths import ROOT, data_dir


@pytest.mark.parametrize(
    "path",
    ["data/raw/x.parquet", "data/cache/x.csv", "data/out/x.json", "anywhere/file.parquet"],
)
def test_data_paths_are_gitignored(path):
    r = subprocess.run(["git", "check-ignore", "-q", path], cwd=ROOT)
    assert r.returncode == 0, f"{path} is not gitignored"


def test_no_parquet_tracked():
    tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True).stdout
    assert ".parquet" not in tracked


needs_data = pytest.mark.skipif(
    not (data_dir() / TXN_FILE).exists() or not (data_dir() / CUST_FILE).exists(),
    reason="competition parquet files not present in SIGNAL_DATA",
)


@needs_data
def test_input_files():
    r = run_check()
    assert r["txn_rows"] == 1_048_575
    assert r["txn_customers"] == r["customer_rows"] == r["customer_distinct"] == 50_000
    assert r["txn_columns_ok"] and r["customer_columns_ok"]
    assert r["max_usd_diff"] <= 0.01
    assert abs(r["max_usd_diff"] - 0.0064) < 0.0001
    assert r["non_pseudonym_ids"] == 0
    assert r["passed"]
