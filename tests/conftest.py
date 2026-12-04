"""Tests run on a developer machine or CI: give DuckDB more room than the small-instance defaults so the suite stays fast.
tests/test_db.py checks the defaults and the overrides directly."""

import os

os.environ.setdefault("SIGNAL_ENGINE_MEM", "2GB")
os.environ.setdefault("SIGNAL_ENGINE_THREADS", "4")


import subprocess
import sys

import pytest

from engine.features import Store
from engine.ingest import ingest
from engine.paths import ROOT


@pytest.fixture(scope="session")
def synthetic_store(tmp_path_factory):
    root = tmp_path_factory.mktemp("synthetic-alt-engine")
    raw = root / "raw"
    dataset = str(ROOT / "datasets" / "synthetic_alt.yaml")
    subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "gen_synthetic_alt.py"), "--out", str(raw / "synthetic_alt")],
        check=True,
        capture_output=True,
    )
    ingest(dataset, data_root=raw, cache_root=root / "cache", out_root=root / "reports")
    return Store(dataset, cache_root=root / "cache")


@pytest.fixture(scope="session")
def demo_store(tmp_path_factory):
    root = tmp_path_factory.mktemp("synthetic-demo-engine")
    raw = root / "raw"
    dataset = str(ROOT / "datasets" / "demo_bank.yaml")
    subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "gen_demo_bank.py"), "--out", str(raw / "demo_bank")],
        check=True,
        capture_output=True,
    )
    ingest(dataset, data_root=raw, cache_root=root / "cache", out_root=root / "reports")
    return Store(dataset, cache_root=root / "cache")


@pytest.fixture(scope="session")
def wallet_store(tmp_path_factory):
    root = tmp_path_factory.mktemp("synthetic-wallet-engine")
    raw = root / "raw"
    dataset = str(ROOT / "datasets" / "synthetic_wallet.yaml")
    subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "gen_synthetic_wallet.py"), "--out", str(raw / "synthetic_wallet")],
        check=True,
        capture_output=True,
    )
    result = ingest(dataset, data_root=raw, cache_root=root / "cache", out_root=root / "reports")
    store = Store(dataset, cache_root=root / "cache")
    return store, raw, result


@pytest.fixture(scope="session")
def built_wallet(wallet_store, tmp_path_factory):
    from engine.build import build_dataset

    out = tmp_path_factory.mktemp("wallet-build") / "engine"
    return build_dataset("datasets/synthetic_wallet.yaml", out, store=wallet_store[0]), out
