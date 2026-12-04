"""Recompute wallet features and decisions, check leakage and reproduce the shipped synthetic datasets."""

import json
import shutil
from datetime import date

import duckdb
import pandas as pd
import pytest

from engine.decide import ACTION_ORDER, counts, decide_all
from engine.features import FEATURE_SCHEMA, Store, build_features, historical
from engine.paths import ROOT

DATASET = "datasets/synthetic_wallet.yaml"
SCOPE = "2026-08-31"
WALLET = ROOT / "outputs" / "engine" / "synthetic_wallet"


@pytest.fixture(scope="module")
def features(wallet_store):
    store, _, _ = wallet_store
    return {day: build_features(day, store=store, cache=False)
            for day in ["2025-12-31", "2026-02-28", "2026-05-31", SCOPE]}


@pytest.mark.parametrize("day", ["2025-12-31", "2026-02-28", "2026-05-31", SCOPE])
def test_period_features_match_decision_summary_and_evidence(features, day):
    frame = features[day]
    summary = json.loads((WALLET / day / "summary.json").read_text())
    eligible = frame[frame.eligible]
    assert summary["eligible"] == len(eligible)
    assert summary["reactivation_group"] == int((~frame.eligible).sum())
    assert {k: v for k, v in summary["evidence_mix"].items() if v} == eligible.evidence.value_counts().to_dict()
    assert (frame.recency >= 0).all()
    assert (pd.to_datetime(frame["last"]) <= pd.Timestamp(day)).all()


def cut_store(store, as_of, tmp_path):
    cache = tmp_path / "cache"
    dest = cache / store.ds.name
    dest.mkdir(parents=True)
    with duckdb.connect() as con:
        con.execute(
            f"COPY (SELECT * FROM '{store.canon}' WHERE txn_date <= DATE '{as_of}') "
            f"TO '{dest / 'canonical.parquet'}' (FORMAT parquet)"
        )
    shutil.copy(store.customers, dest / "customers.parquet")
    return Store(DATASET, cache_root=cache)


def test_features_and_decisions_do_not_use_future_rows(wallet_store, features, tmp_path):
    store = wallet_store[0]
    reduced = cut_store(store, SCOPE, tmp_path)
    current = features[SCOPE]
    truncated = build_features(SCOPE, store=reduced, cache=False)
    labels = ["inactive_90", "inactive_30", "inactive_60"]
    pd.testing.assert_frame_equal(
        historical(current).drop(columns=labels).reset_index(drop=True),
        historical(truncated).drop(columns=labels).reset_index(drop=True),
    )
    full_decisions, full_ranks, _ = decide_all(SCOPE, store=store, feats=current)
    cut_decisions, cut_ranks, _ = decide_all(SCOPE, store=reduced, feats=truncated)
    assert [row.model_dump_json() for row in full_decisions] == [row.model_dump_json() for row in cut_decisions]
    pd.testing.assert_frame_equal(full_ranks, cut_ranks)


def test_outcomes_unknown_without_full_window(wallet_store):
    frame = build_features("2026-11-15", store=wallet_store[0], cache=False)
    assert frame.inactive_90.isna().all()


def test_value_profile_and_current_only_fields(features):
    frame = features[SCOPE]
    assert set(frame.consistency.unique()) <= {"Insufficient", "Sustained", "Concentrated"}
    assert (frame.loc[frame.activity_events_90 < 3, "consistency"] == "Insufficient").all()
    assert frame.top_share.dropna().between(0, 1, inclusive="right").all()
    assert frame.loc[frame.eligible, "tier_segment"].notna().all()
    assert frame.loc[~frame.eligible, "tier_segment"].isna().all()
    for col in ["segment", "products_held", "kyc_status", "risk_rating", "customer_status", "branch", "tier_segment"]:
        assert FEATURE_SCHEMA[col]["current_only"]
    assert FEATURE_SCHEMA["inactive_90"]["kind"] == "outcome"


def test_actions_counts_and_order_reproduce_generated_worklist(wallet_store, features):
    decisions, ranks, _ = decide_all(SCOPE, store=wallet_store[0], feats=features[SCOPE])
    summary = json.loads((WALLET / SCOPE / "summary.json").read_text())
    assert counts(decisions) == summary["actions"]
    by = {row.pid: row for row in decisions}
    order = [ACTION_ORDER.index(by[pid].action) for pid in ranks.sort_values("rank_usd").index]
    assert order == sorted(order)
    assert sorted(ranks.rank_raw) == list(range(1, len(decisions) + 1))


def test_fresh_wallet_build_matches_every_committed_file(built_wallet):
    result, out = built_wallet
    assert result["privacy_check"] == "passed"
    fresh = out / "synthetic_wallet"
    names = sorted(path.relative_to(fresh) for path in fresh.rglob("*.json"))
    assert names == sorted(path.relative_to(WALLET) for path in WALLET.rglob("*.json") if path.name != "validation_v2.json")
    for name in names:
        assert (fresh / name).read_bytes() == (WALLET / name).read_bytes(), str(name)


def test_merchant_view_uses_only_prior_completed_purchases(wallet_store):
    from engine.merchants import merchant_customers

    as_of = date(2026, 8, 31)
    store = wallet_store[0]
    out = merchant_customers(store, as_of)
    expected = store.con.execute("""
        SELECT payee_id, customer_id, CAST(max(txn_date) AS VARCHAR), count(*)
        FROM canon WHERE txn_type = 'MERCHANT_PAYMENT' AND is_completed
          AND txn_date BETWEEN DATE '2025-08-31' AND DATE '2026-08-31'
        GROUP BY payee_id, customer_id HAVING max(txn_date) <= DATE '2026-08-01'
    """).fetchall()
    actual = [(m["id"], r["pid"], r["last_purchase"], r["purchases"])
              for m in out["merchants"] for r in m["rows"]]
    assert sorted(actual) == sorted(expected)
    assert out["synthetic"] is True
