"""Upload wizard: every mapped date field of a CSV gets a date format, not only txn_date.

CSVs are read as text, so a second date column (onboarding_date, fx_rate_date) used to fail ingest with
"... is text in the source" because the wizard only wrote date_formats.txn_date. The formats are now detected per field,
each from its own column, and an end-to-end build switches the Onboarding module on.
"""

import csv
import json
import os
import subprocess
import sys
from datetime import date, timedelta
from pathlib import Path

import pytest
import yaml

from engine.paths import ROOT
from engine.upload import detect_column_format, fill_date_formats

END = date(2025, 12, 31)
FIRST_RECENT_JOIN = date(2025, 8, 1)


def _write_files(d: Path) -> tuple[Path, Path]:
    """150 customers: 110 long-standing, 40 who joined in the 60 days before the 2 Oct 2025 test date."""
    tx, cu = d / "ledger.csv", d / "accounts.csv"
    with tx.open("w", newline="") as f, cu.open("w", newline="") as g:
        w, a = csv.writer(f), csv.writer(g)
        w.writerow(["Cust", "TxId", "PostedOn", "Kind", "State", "Ccy", "Amt", "Rate", "FxDate"])
        a.writerow(["Cust", "OnboardingDate"])
        n = 0
        for c in range(150):
            cid = f"K{c:04d}"
            recent = c >= 110
            joined = FIRST_RECENT_JOIN + timedelta(days=(c - 110) % 45) if recent else date(2024, 3, 1) + timedelta(days=c)
            a.writerow([cid, joined.strftime("%Y-%m-%d")])  # ISO, while the transactions use DD/MM/YYYY
            day = max(joined, date(2025, 1, 1)) + timedelta(days=c % 5)
            # a third of the customers go quiet at different points, so every scoring date has both outcomes
            stop = date(2025, 3, 1) + timedelta(days=(c * 7) % 270) if c % 3 == 0 else END
            while day <= min(stop, END):
                n += 1
                w.writerow([cid, f"T{n:07d}", day.strftime("%d/%m/%Y"), "CARD", "OK", "USD", 10 + n % 50, 1.0,
                            day.strftime("%Y-%m-%d")])  # a second date column on the transaction file, ISO again
                day += timedelta(days=5 + (n % 5))
    return tx, cu


def _spec(tx: Path, cu: Path) -> dict:
    return {
        "name": "up_dates_case",
        "transactions_path": str(tx),
        "customers_path": str(cu),
        "customer_join_column": "Cust",
        "transaction_columns": {"customer_id": "Cust", "txn_id": "TxId", "txn_date": "PostedOn", "txn_type": "Kind",
                                "txn_status": "State", "currency": "Ccy", "amount_native": "Amt", "fx_rate": "Rate",
                                "fx_rate_date": "FxDate"},
        "customer_columns": {"onboarding_date": "OnboardingDate"},
        "date_formats": {"txn_date": "%d/%m/%Y"},  # all the wizard sends today
        "fx_direction": "usd_per_native",
        "value_maps": {"activity_types": ["CARD"], "audit_types": ["CARD"], "completed_statuses": ["OK"]},
    }


def test_detect_column_format_per_column(tmp_path):
    tx, cu = _write_files(tmp_path)
    assert detect_column_format(tx, "PostedOn", "date") == "%d/%m/%Y"
    assert detect_column_format(tx, "FxDate", "date") == "%Y-%m-%d"
    assert detect_column_format(cu, "OnboardingDate", "date") == "%Y-%m-%d"
    assert detect_column_format(tx, "Kind", "date") is None  # not a date


def test_every_mapped_date_field_gets_a_format(tmp_path):
    tx, cu = _write_files(tmp_path)
    assert fill_date_formats(_spec(tx, cu)) == {
        "txn_date": "%d/%m/%Y",
        "fx_rate_date": "%Y-%m-%d",
        "onboarding_date": "%Y-%m-%d",
    }
    sent = _spec(tx, cu) | {"date_formats": {"txn_date": "%d/%m/%Y", "onboarding_date": "%d-%m-%Y"}}
    assert fill_date_formats(sent)["onboarding_date"] == "%d-%m-%Y"  # a format the wizard sent is kept


def test_parquet_sources_need_no_format(tmp_path):
    duckdb = pytest.importorskip("duckdb")
    p = tmp_path / "c.parquet"
    duckdb.connect().execute(f"COPY (SELECT 'a' AS Cust, DATE '2025-01-01' AS Joined) TO '{p}' (FORMAT parquet)")
    assert detect_column_format(p, "Joined", "date") is None


def test_csv_with_iso_onboarding_date_builds_and_turns_the_onboarding_module_on(tmp_path):
    tx, cu = _write_files(tmp_path)
    spec_path, ds_yaml, out = tmp_path / "spec.json", tmp_path / "up_dates_case.yaml", tmp_path / "engine"
    spec_path.write_text(json.dumps(_spec(tx, cu)))
    env = os.environ | {"SIGNAL_CACHE_DIR": str(tmp_path / "cache"), "SIGNAL_REPORT_DIR": str(tmp_path / "reports")}

    def run(*args: str) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, "-m", "engine", *args], cwd=ROOT, env=env, capture_output=True, text=True)

    r = run("wizard-yaml", "--spec", str(spec_path), "--out", str(ds_yaml))
    assert r.returncode == 0, r.stderr[-1500:]
    formats = yaml.safe_load(ds_yaml.read_text())["date_formats"]
    assert formats == {"txn_date": "%d/%m/%Y", "fx_rate_date": "%Y-%m-%d", "onboarding_date": "%Y-%m-%d"}

    r = run("ingest", "--dataset", str(ds_yaml))
    assert r.returncode == 0, r.stderr[-1500:]  # used to fail: "onboarding_date is text in the source"
    r = run("build", "--dataset", str(ds_yaml), "--out", str(out))
    assert r.returncode == 0, r.stderr[-1500:]

    mods = [json.loads(p.read_text()) for p in sorted((out / "up_dates_case").glob("*/modules.json"))]
    onboarding = [next(m for m in f["modules"] if m["id"] == "onboarding") for f in mods]
    assert any(m["enabled"] for m in onboarding), [m["detail"] for m in onboarding]
    assert any("customers onboarded within" in m["detail"] for m in onboarding if m["enabled"])
