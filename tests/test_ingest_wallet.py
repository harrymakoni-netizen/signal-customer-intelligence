"""Canonical ingest and source reconciliation for the seeded synthetic wallet."""

from collections import Counter
from csv import DictReader


def test_wallet_ingest_reconciles_rows_currencies_and_customer_types(wallet_store):
    store, root, result = wallet_store
    report = result["report"]
    with (root / "synthetic_wallet" / "ledger.csv").open() as rows:
        ledger = list(DictReader(rows))
    with (root / "synthetic_wallet" / "wallets.csv").open() as rows:
        customers = list(DictReader(rows))
    assert report["status"] == "passed"
    assert report["errors"] == []
    assert report["rows"] == len(ledger)
    assert report["customers"] == len(customers)
    assert report["codes"]["txn_type"]["values"] == dict(Counter(r["Type"] for r in ledger))
    assert report["duplicate_txn_ids"] == report["missing_or_nonpositive_fx_rates"] == 0
    assert {r["Currency"] for r in ledger} == {"USD", "ZWG"}
    assert {r["Type"] for r in customers} == {"Personal", "Agent", "Merchant"}
    assert any("Rural" in r["Branch"] for r in customers) and any("Urban" in r["Branch"] for r in customers)
    canonical = store.con.execute("SELECT DISTINCT customer_id FROM canon").fetchall()
    assert all(pid.startswith("C-") and len(pid) == 7 for (pid,) in canonical)
    assert report["pseudonyms_differing_from_source_ids"] == len(customers)


def test_wallet_activity_is_the_explicit_customer_initiated_list(wallet_store):
    store, _, result = wallet_store
    seen = dict(store.con.execute("SELECT txn_type, bool_and(is_activity) FROM canon GROUP BY 1").fetchall())
    assert set(seen) == {"AIRTIME", "BILL_PAYMENT", "P2P", "CASH_IN", "CASH_OUT", "MERCHANT_PAYMENT"}
    assert all(seen.values())
    assert result["report"]["unknown_type_rows"] == result["report"]["bank_initiated_rows"] == 0


def test_wallet_uses_its_scoring_dates_and_synthetic_label(wallet_store):
    _, _, result = wallet_store
    dates = result["summary"]["dates"]
    assert [dates[k] for k in ("train", "validation", "test", "evidence_demo")] == [
        "2026-02-28", "2026-05-31", "2026-08-31", "2025-12-31"
    ]
    assert result["summary"]["engineering_test_only"] is True
    assert result["summary"]["capabilities"]["currency_audit"]["enabled"] is True
