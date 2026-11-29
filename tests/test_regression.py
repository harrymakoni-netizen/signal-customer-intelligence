"""Stage 1 regression targets on the real extract (skipped when the data is not present).

The pack's published figures, plus the reactivation group, plus a per-customer
cross-check of every feature against the published pipeline snapshots in outputs/.
"""

import shutil
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd
import pytest

from engine.check import CUST_FILE, TXN_FILE
from engine.features import FEATURE_SCHEMA, Store, audit, build_features, dq_report, gap_stats, historical
from engine.ingest import ingest
from engine.paths import ROOT, data_dir

pytestmark = pytest.mark.skipif(
    not (data_dir() / TXN_FILE).exists() or not (data_dir() / CUST_FILE).exists(),
    reason="competition parquet files not present in SIGNAL_DATA",
)
DATASET = "datasets/bancabc_2026.yaml"


@pytest.fixture(scope="module")
def cache(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("reg")
    ingest(DATASET, cache_root=tmp / "cache", out_root=tmp / "out")
    return tmp


@pytest.fixture(scope="module")
def store(cache):
    return Store(DATASET, cache_root=cache / "cache")


@pytest.fixture(scope="module")
def feats(store):
    return {d: build_features(d, store=store, cache=False) for d in ["2026-08-01", "2026-05-02", "2026-01-31", "2025-11-15"]}


def evaluated(f):
    e = f[f.eligible]
    return e[e.evidence != "Insufficient"]


def test_balance_reconciliation_figure(store):
    """balance_after per account, in txn_ts then txn_seq order: previous balance +CR / -DR amount, within 0.01.
    1,048,575 rows over 98,475 accounts give 950,100 consecutive pairs; only 1 reconciles, so the Balance trend
    module stays off with a data-quality blocker."""
    from engine.modules import balance_consistency

    assert store.ds.mapped("account_id") and store.ds.mapped("balance_after") and store.ds.mapped("dr_cr")
    assert balance_consistency(store) == (1, 950_100)


def test_dq(store, cache):
    r = dq_report(store, out_root=cache / "out")
    assert r["max_abs_usd_diff"] <= 0.01 and abs(r["max_abs_usd_diff"] - 0.0064) < 0.0001
    assert r["rows_over_0_01"] == 0


def test_audit(store):
    a = audit(store=store)
    assert a["window"] == ["2026-07-01", "2026-09-30"]
    assert a["customers"] == 6513 and a["multi_currency_customers"] == 0
    k = {t["K"]: t for t in a["topk"]}
    assert k[500]["in_both"] == 105 and round(k[500]["replaced_share"], 2) == 0.79
    assert k[20]["in_both"] == 5
    assert (k[50]["in_both"], k[100]["in_both"]) == (11, 21)


def test_audit_matches_published_rankings(store):
    pub = pd.read_csv(ROOT / "outputs/audit_rankings.csv").set_index("pid")
    ours = audit(store=store)["ranks"].set_index("customer_id").loc[pub.index]
    assert (ours.raw_rank == pub.raw_rank).all() and (ours.usd_rank == pub.usd_rank).all()
    assert np.allclose(ours.native_total, pub.native_total) and np.allclose(ours.usd_total, pub.usd_total)


def test_test_date(feats):
    f = feats["2026-08-01"]
    e = f[f.eligible]
    assert len(e) == 19_596
    assert (e.evidence == "Adequate").all()
    assert abs(e.inactive_90.astype(float).mean() - 0.5054) <= 0.0005


def test_reactivation_group(feats):
    f = feats["2026-08-01"]
    reactivation = int((f.recency >= 90).sum())
    assert reactivation == 30_404
    assert int(f.eligible.sum()) + reactivation == 50_000


def test_validation_date(feats):
    f = feats["2026-05-02"]
    assert int(f.eligible.sum()) == len(evaluated(f)) == 29_645
    assert round(evaluated(f).inactive_90.astype(float).mean(), 4) == 0.3354


def test_train_date(feats):
    f = feats["2026-01-31"]
    assert int(f.eligible.sum()) == 39_668
    ev = evaluated(f)
    assert len(ev) == 39_660
    assert round(ev.inactive_90.astype(float).mean(), 4) == 0.2502


def test_gap_stats(store):
    g = gap_stats(store=store)
    assert abs(g["share_iqr_zero"] - 0.23) < 0.005
    assert abs(g["share_iqr_below_quarter_median"] - 0.45) < 0.005


def test_evidence_demo_date(feats):
    e = feats["2025-11-15"][feats["2025-11-15"].eligible]
    assert len(e) == 40_950
    assert int((e.evidence == "Insufficient").sum()) == 29_580
    assert round((e.evidence == "Insufficient").mean() * 100, 1) == 72.2


COMPARE = ["last", "first", "n_total", "recency", "span", "n_30", "n_90", "n_180", "med_gap", "iqr_gap", "floor",
           "overdue_ratio", "gap_excess", "raw_value_90", "usd_value_90", "eligible", "evidence", "inactive_90"]


@pytest.mark.parametrize("as_of,snap", [("2026-08-01", "test"), ("2026-05-02", "validation"),
                                        ("2026-01-31", "train"), ("2025-11-15", "demo")])
def test_every_feature_matches_published_snapshot(feats, as_of, snap):
    pub = pd.read_csv(ROOT / f"outputs/snapshot_{snap}.csv", parse_dates=["last", "first"]).set_index("pid")
    ours = feats[as_of].set_index("customer_id")
    assert set(ours.index) == set(pub.index)
    ours = ours.loc[pub.index]
    for c in COMPARE:
        a, b = ours[c], pub[c]
        if c in ("last", "first"):
            assert (pd.to_datetime(a) == b).all(), c
        elif c == "evidence":
            assert (a == b).all(), c
        else:
            assert np.allclose(a.astype(float), b.astype(float), equal_nan=True, rtol=0, atol=1e-6), c


def test_leakage_rows_after_as_of_change_nothing(store, cache, tmp_path):
    """Features at D are identical whether or not rows after D exist (outcome excluded)."""
    as_of = "2026-05-02"
    full = historical(build_features(as_of, store=store, cache=False)).drop(columns=["inactive_90", "inactive_30", "inactive_60"])
    trunc = tmp_path / "cache" / store.ds.name
    trunc.mkdir(parents=True)
    duckdb.connect().execute(
        f"COPY (SELECT * FROM '{store.canon}' WHERE txn_date <= DATE '{as_of}') TO '{trunc / 'canonical.parquet'}' (FORMAT parquet)")
    shutil.copy(store.customers, trunc / "customers.parquet")
    cut = Store(DATASET, cache_root=tmp_path / "cache")
    part = historical(build_features(as_of, store=cut, cache=False)).drop(columns=["inactive_90", "inactive_30", "inactive_60"])
    pd.testing.assert_frame_equal(full.reset_index(drop=True), part.reset_index(drop=True))


def test_outcome_unknown_without_full_window(store):
    f = build_features("2026-09-15", store=store, cache=False)  # 90 days later is past the data end
    assert f.inactive_90.isna().all()


def test_value_profile(feats):
    f = feats["2026-08-01"]
    assert set(f.consistency.unique()) <= {"Insufficient", "Sustained", "Concentrated"}
    assert (f.loc[f.activity_events_90 < 3, "consistency"] == "Insufficient").all()
    ts = f.top_share.dropna()
    assert ((ts > 0) & (ts <= 1)).all()
    e = f[f.eligible]
    assert e.tier_segment.notna().all() and f.loc[~f.eligible, "tier_segment"].isna().all()
    for _, g in e.groupby("segment"):  # cut at 80 / 95 percentiles within each segment
        share = g.tier_segment.value_counts(normalize=True)
        assert abs(share["Core"] - 0.80) < 0.01 and abs(share["Top value"] - 0.05) < 0.01


def test_current_only_marked():
    assert all(FEATURE_SCHEMA[c]["current_only"] for c in ["segment", "products_held", "kyc_status", "risk_rating",
                                                            "customer_status", "branch", "tier_segment"])
    assert FEATURE_SCHEMA["inactive_90"]["kind"] == "outcome"


# ---- Stage 2: decision engine on the real data ----


@pytest.fixture(scope="module")
def decided(store, feats):
    from engine.decide import decide_all

    return decide_all("2026-08-01", store=store, feats=feats["2026-08-01"])


def test_decision_counts(decided):
    from collections import Counter

    from engine.decide import counts

    d, ranks, _ = decided
    assert counts(d) == {"Help": 5963, "Service first": 1503, "Sell": 477, "Investigate": 3074, "Wait": 8579}
    assert len(d) == 19_596
    assert Counter(x.suggested_product for x in d if x.action == "Sell") == {"Credit Card": 310, "Digital Banking": 167}


def test_investigate_and_restriction_counts(decided):
    """Stage C: restricted eligible 4,872 = Help 1,420 + Service first 60 + 3,392 that would otherwise Wait;
    3,074 of those have customer activity within 30 days and become Investigate."""
    from collections import Counter

    d, _, _ = decided
    restricted = [x for x in d if any(g.name == "status_ok" and g.detail == "status Restricted" for g in x.gates)]
    assert len(restricted) == 4872
    assert Counter(x.action for x in restricted) == {"Help": 1420, "Service first": 60, "Investigate": 3074, "Wait": 318}
    helps = [x for x in d if x.action == "Help" and any(g.name == "account_restriction" for g in x.gates)]
    assert len(helps) == 1420
    assert all(g.passed is False and g.detail.endswith("Check restriction scope before contact")
               for x in helps for g in x.gates if g.name == "account_restriction")
    inv = [x for x in d if x.action == "Investigate"]
    assert all(x.rule_id == "INVESTIGATE_RESTRICTED_ACTIVE" and x.experimental == ["investigate_restricted_active"]
               for x in inv)


def test_worklist_ordering(decided):
    from engine.decide import ACTION_ORDER

    d, ranks, _ = decided
    by = {x.pid: x for x in d}
    ordered = ranks.sort_values("rank_usd").index
    actions = [ACTION_ORDER.index(by[p].action) for p in ordered]
    assert actions == sorted(actions)  # Help, Service first, Sell, Investigate, Wait
    assert sorted(ranks.rank_raw) == list(range(1, len(d) + 1))


def test_decisions_leak_free(store, decided, tmp_path):
    """Decisions at D are byte-identical whether or not rows after D exist."""
    from engine.decide import decide_all

    d_full, r_full, _ = decided
    trunc = tmp_path / "cache" / store.ds.name
    trunc.mkdir(parents=True)
    duckdb.connect().execute(
        f"COPY (SELECT * FROM '{store.canon}' WHERE txn_date <= DATE '2026-08-01') TO '{trunc / 'canonical.parquet'}' (FORMAT parquet)")
    shutil.copy(store.customers, trunc / "customers.parquet")  # current_only attributes are the same file
    d_cut, r_cut, _ = decide_all("2026-08-01", store=Store(DATASET, cache_root=tmp_path / "cache"))
    assert [x.model_dump_json() for x in d_full] == [x.model_dump_json() for x in d_cut]
    assert r_full.equals(r_cut)


# ---- Stage 3: evaluation (reproduces the paper's validation) ----


@pytest.fixture(scope="module")
def ev(store, cache):
    from engine.evaluate import evaluate

    return evaluate(store=store, out_root=cache / "out")


def _cell(ev, split, w):
    return next(c for c in ev["cells"] if c["split"] == split and c["window"] == w)


def test_eval_full_cohort(ev):
    assert round(_cell(ev, "test", 89)["pr_auc"]["recency"], 3) == 0.916
    assert _cell(ev, "test", 89)["n"] == 19_596


def test_eval_30_day_window(ev):
    c = _cell(ev, "test", 30)
    assert c["n"] == 13_012
    assert round(c["pr_auc"]["recency"], 3) == 0.449 and round(c["pr_auc"]["overdue_ratio"], 3) == 0.609


def test_eval_14_day_window(ev):
    c = _cell(ev, "test", 14)
    assert round(c["pr_auc"]["recency"], 3) == 0.167 and round(c["pr_auc"]["overdue_ratio"], 3) == 0.305


def test_overdue_beats_recency_in_all_15_cells(ev):
    assert len(ev["cells"]) == 15 and all(c["overdue_beats_recency"] for c in ev["cells"])


def test_bootstrap(ev, cache):
    b30 = next(b for b in ev["bootstrap"] if b["window"] == 30)
    assert b30["samples"] == 500 and b30["ci95"][0] > 0
    assert ev["early_warning_result"]["holds"] is True
    assert (cache / "out" / "bancabc_2026" / "eval.json").exists()


# ---- Stage 4 / Stage A: build command and the engine data layer ----


@pytest.fixture(scope="module")
def built(store, ev, tmp_path_factory):
    from engine.build import build_dataset

    out = tmp_path_factory.mktemp("build") / "engine"
    return build_dataset(DATASET, out, store=store, ev=ev), out


def test_build_contract(built):
    import json

    r, out = built
    assert r["privacy_check"] == "passed" and r["display_customers"] == 1428
    assert r["actions_at_test"] == {"Help": 5963, "Service first": 1503, "Sell": 477, "Investigate": 3074, "Wait": 8579}
    assert r["dates"] == {"train": "2026-01-31", "validation": "2026-05-02", "test": "2026-08-01",
                          "evidence_demo": "2025-11-15"}
    s = json.loads((out / "bancabc_2026" / "2026-08-01" / "summary.json").read_text())
    assert s["reactivation_group"] == 30_404 and s["eligible"] + s["reactivation_group"] == 50_000
    assert {"C-06389", "C-47902", "C-09811", "C-00001"} <= set(s["display_customers"])
    demo = json.loads((out / "bancabc_2026" / "2025-11-15" / "worklist.json").read_text())
    row = dict(zip(demo["columns"], next(r for r in demo["rows"] if r[0] == "C-00001")))
    assert demo["dicts"]["rule_id"][row["rule_id"]] == "WAIT_EVIDENCE"


def test_committed_outputs_are_a_fresh_build(built):
    """A fresh build from the raw data is byte-identical to the committed outputs/engine/bancabc_2026."""
    _, out = built
    fresh = out / "bancabc_2026"
    committed = ROOT / "outputs" / "engine" / "bancabc_2026"
    names = sorted(str(p.relative_to(fresh)) for p in fresh.rglob("*.json"))
    # validation_v2.json comes from `engine evaluate --suite all`, not build (its reproducibility is tested in
    # tests/test_validation.py).
    assert names == sorted(str(p.relative_to(committed)) for p in committed.rglob("*.json")
                           if p.name != "validation_v2.json")
    for n in names:
        assert (fresh / n).read_bytes() == (committed / n).read_bytes(), n
