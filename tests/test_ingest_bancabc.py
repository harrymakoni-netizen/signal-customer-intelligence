"""Stage 0.5 on the real competition extract (skipped when the data is not present)."""

from pathlib import Path

import duckdb
import pytest

from engine.check import CUST_FILE, TXN_FILE
from engine.ingest import ingest
from engine.paths import data_dir

pytestmark = pytest.mark.skipif(
    not (data_dir() / TXN_FILE).exists() or not (data_dir() / CUST_FILE).exists(),
    reason="competition parquet files not present in SIGNAL_DATA",
)


@pytest.fixture(scope="module")
def run(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("bancabc")
    return ingest("datasets/bancabc_2026.yaml", cache_root=tmp / "cache", out_root=tmp / "out")


def test_validation(run):
    r = run["report"]
    assert r["status"] == "passed" and not r["warnings"] and not r["errors"]
    assert r["rows"] == 1_048_575 and r["customers"] == 50_000
    assert r["duplicate_txn_ids"] == 0
    assert r["missing_or_nonpositive_fx_rates"] == 0 and r["rate_date_mismatches"] == 0
    assert r["usd_reconciliation"]["rows_over_0_01"] == 0
    assert abs(r["usd_reconciliation"]["max_abs_diff"] - 0.0064) < 0.0001
    assert all(not v["unknown"] for v in r["codes"].values())


def test_activity_is_the_explicit_list(run):
    r = run["report"]
    types = r["codes"]["txn_type"]["values"]
    assert r["bank_initiated_rows"] == types["SERVICE FEE"] == 174_763
    assert r["activity_rows"] == sum(n for t, n in types.items() if t != "SERVICE FEE") == 873_812
    assert r["unknown_type_rows"] == 0


def test_pseudonyms_and_order_unchanged(run):
    assert run["report"]["pseudonyms_differing_from_source_ids"] == 0
    canon = Path(run["cache"]) / "canonical.parquet"
    con = duckdb.connect()
    # canonical txn_seq follows the source txn_seq order exactly
    assert con.execute(f"SELECT bool_and(CAST(txn_id AS BIGINT) = txn_seq) FROM '{canon}'").fetchone()[0]
    assert con.execute(f"SELECT count(*) FROM '{canon}' WHERE NOT regexp_full_match(customer_id, 'C-\\d{{5}}')").fetchone()[0] == 0


def test_customer_attributes(run):
    cust = Path(run["cache"]) / "customers.parquet"
    con = duckdb.connect()
    n, kyc, status, blocked, products = con.execute(
        f"SELECT count(*), sum(kyc_pass::INT), sum(status_pass::INT), sum(credit_blocked::INT), sum(n_products) FROM '{cust}'"
    ).fetchone()
    raw = data_dir() / CUST_FILE
    exp = con.execute(
        f"SELECT sum((kyc_status='Verified')::INT), sum((customer_status='Active')::INT), sum((risk_rating='High')::INT),"
        f" sum(len(string_split(products_held, ' | '))) FROM '{raw}'"
    ).fetchone()
    assert n == 50_000 and (kyc, status, blocked, products) == exp


def test_dates_are_the_published_ones(run):
    d = run["summary"]["dates"]
    assert (d["train"], d["validation"], d["test"]) == ("2026-01-31", "2026-05-02", "2026-08-01")
    assert (d["audit_start"], d["audit_end"], d["evidence_demo"]) == ("2026-07-01", "2026-09-30", "2025-11-15")
    assert d["data_end"] == "2026-10-30"


def test_defaults_alone_reproduce_the_published_dates():
    """Even without the yaml overrides, the data-driven defaults give the same dates."""
    from datetime import date

    from engine.config import load_dataset, thresholds
    from engine.dates import resolve_dates
    from engine.schema import DateOverrides

    ds = load_dataset("datasets/bancabc_2026.yaml")
    ds.dates = DateOverrides()
    d = resolve_dates(ds, date(2026, 10, 30), thresholds(ds))
    assert [str(d[k]) for k in ("train", "validation", "test", "audit_start", "audit_end")] == [
        "2026-01-31", "2026-05-02", "2026-08-01", "2026-07-01", "2026-09-30"]


def test_all_capabilities_on(run):
    assert all(c["enabled"] for c in run["summary"]["capabilities"].values())
