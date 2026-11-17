"""Stage A regression: the engine's data layer (outputs/engine) reproduces every published figure
that Tabs 1 and 2 show. Uses only committed files, so it runs without the raw parquet."""

import csv
import json
from pathlib import Path

import pytest

from engine.paths import ROOT

ENG = ROOT / "outputs" / "engine"
PUB = ROOT / "outputs"
DS = ENG / "bancabc_2026"


def load(p: Path):
    return json.loads(p.read_text())


def read_csv(name: str) -> list[dict]:
    with open(PUB / name, newline="") as f:
        return list(csv.DictReader(f))


@pytest.fixture(scope="module")
def evaluation():
    return load(DS / "evaluation.json")


def test_index_lists_datasets_and_dates():
    idx = load(ENG / "index.json")
    names = {d["name"]: d for d in idx["datasets"]}
    assert idx["default_dataset"] == "bancabc_2026"
    assert [x["as_of"] for x in names["bancabc_2026"]["dates"]] == ["2025-11-15", "2026-01-31", "2026-05-02", "2026-08-01"]
    assert names["bancabc_2026"]["default_as_of"] == "2026-08-01"
    assert names["synthetic_alt"]["engineering_test_only"] is True
    assert names["synthetic_alt"]["capabilities"]["product_gap_rule"]["enabled"] is False
    for d in idx["datasets"]:
        for x in d["dates"]:
            assert (ENG / d["name"] / x["as_of"] / "worklist.json").exists()


def test_test_date_counts_unchanged():
    s = load(DS / "2026-08-01" / "summary.json")
    assert s["actions"] == {"Help": 5963, "Service first": 1503, "Sell": 477, "Investigate": 3074, "Wait": 8579}
    assert s["eligible"] == 19596 and s["reactivation_group"] == 30404


def test_rule_rankings_reproduce_published_metrics_exactly(evaluation):
    pub = {(r["ranking"], r["K"]): r for r in read_csv("metrics_table.csv")}
    rows = evaluation["rule_rankings"]
    assert [r["key"] for r in rows] == ["recency", "raw", "usd", "rhythm"]
    for r in rows:
        for k, v in r["values"].items():
            p = pub[(r["ranking"], k)]
            assert v["precision"] == float(p["precision_at_k"])
            assert v["ci_low"] == float(p["ci95_low"]) and v["ci_high"] == float(p["ci95_high"])
            assert v["lift"] == float(p["lift_at_k"])
            assert r["pr_auc"] == float(p["pr_auc"])
            assert r["evaluated"] == int(p["evaluated"]) and r["coverage"] == float(p["coverage"])


def test_published_models_carried_with_provenance(evaluation):
    pm = evaluation["published_models"]
    assert "not re-run" in pm["source"]
    pub = {(r["ranking"], r["K"]): r for r in read_csv("metrics_table.csv")}
    assert {m["key"] for m in pm["models"]} == {"model", "ablation"}
    for m in pm["models"]:
        for k, v in m["values"].items():
            assert v["precision"] == float(pub[(m["ranking"], k)]["precision_at_k"])
    summ = load(PUB / "summary.json")
    assert pm["brier"] == summ["test"]["brier"] and pm["gate1"] == summ["gate1_clean"]
    assert len(pm["calibration_bins"]) == len(read_csv("calibration_bins.csv"))


def test_periods_match_published_summary(evaluation):
    summ = load(PUB / "summary.json")
    p = {x["role"]: x for x in evaluation["periods"]}
    for role in ("train", "validation", "test"):
        sp = summ["splits"][role]
        assert p[role]["as_of"] == sp["cutoff"] and p[role]["window_end"] == sp["window_end"]
        assert p[role]["prevalence"] == sp["prevalence"]
        assert p[role]["evaluated_n"] == sp["eligible_evaluated"]
        assert {k: v for k, v in p[role]["evidence"].items() if v} == summ["evidence_by_split"][role]
    d = p["evidence_demo"]
    assert d["evaluated"] is False and d["prevalence"] is None
    assert d["eligible"] == summ["evidence_demo"]["eligible"]
    assert {k: v for k, v in d["evidence"].items() if v} == summ["evidence_demo"]["mix"]
    assert p["test"]["reactivation_group"] == summ["test"]["already_inactive_90plus_reactivation_group"]


def test_audit_matches_published_rankings():
    a = load(DS / "audit.json")
    pub = {r["pid"]: r for r in read_csv("audit_rankings.csv")}
    assert a["customers"] == len(pub) == 6513
    for pid, cur, native, raw_rank, usd, usd_rank in a["rows"]:
        p = pub[pid]
        assert (cur, raw_rank, usd_rank) == (p["currency"], int(p["raw_rank"]), int(p["usd_rank"]))
        assert native == round(float(p["native_total"]), 2) and usd == round(float(p["usd_total"]), 2)
    summ = load(PUB / "summary.json")
    assert [{k: t[k] for k in ("K", "in_both", "replaced")} for t in a["topk"]] == [
        {k: t[k] for k in ("K", "in_both", "replaced")} for t in summ["currency_audit"]["topk"]]
    checks = {c["check"]: c["rows"] for c in a["checks"]}
    dq = summ["data_quality"]
    assert checks["Rows checked"] == dq["rows"] and checks["Duplicate transaction IDs"] == dq["duplicate_tx_ids"]
    assert checks["One currency per customer in window"] == 6513


def test_display_customers_are_the_published_set():
    s = load(DS / "2026-08-01" / "summary.json")
    pub = {r["pid"] for r in read_csv("transactions_selected.csv")}
    assert set(s["display_customers"]) == pub and len(pub) == 1428


def test_timelines_match_published_transactions():
    t = load(DS / "timelines.json")
    tab, cols = t["tables"], t["columns"]
    pub: dict[str, list] = {}
    for r in read_csv("transactions_selected.csv"):
        pub.setdefault(r["pid"], []).append(r)
    assert set(t["byPid"]) == set(pub)
    for pid, rows in t["byPid"].items():
        assert len(rows) == len(pub[pid])
        for ours, p in zip(rows, pub[pid]):
            o = dict(zip(cols, ours))
            assert o["date"] == p["date"] and tab["type"][o["type"]] == p["type"]
            assert tab["currency"][o["currency"]] == p["currency"] and tab["channel"][o["channel"]] == p["channel"]
            assert o["amount_native"] == round(float(p["amount"]), 2) and o["usd"] == round(float(p["usd"]), 2)
            assert o["rate"] == round(float(p["rate"]), 5)
            assert bool(o["qualifying"]) == (p["qualifying"] == "True")
            assert bool(o["after_test_cutoff"]) == (p["after_test_cutoff"] == "True")


@pytest.mark.parametrize("as_of,snap", [("2026-08-01", "test"), ("2026-05-02", "validation"),
                                        ("2026-01-31", "train"), ("2025-11-15", "demo")])
def test_rhythm_matches_published_snapshots(as_of, snap):
    r = load(DS / as_of / "rhythm.json")
    cols = r["columns"]
    pub = {p["pid"]: p for p in read_csv(f"snapshot_{snap}.csv")}
    for pid, row in r["rows"].items():
        o, p = dict(zip(cols, row)), pub[pid]
        assert o["last"] == p["last"] and o["first"] == p["first"]
        assert (o["n_total"], o["recency"], o["span"]) == (int(p["n_total"]), int(p["recency"]), int(p["span"]))
        for c, dp in (("med_gap", 1), ("iqr_gap", 1), ("gap_excess", 3), ("overdue_ratio", 3)):
            assert o[c] == (round(float(p[c]), dp) if p[c] != "" else None), c
        assert o["evidence"] == p["evidence"] and o["eligible"] == (p["eligible"] == "True")
        assert o["inactive_90"] == int(p["inactive_90"])


def test_worklist_encoding_round_trip():
    w = load(DS / "2026-08-01" / "worklist.json")
    # Stage C: gate_names is the union (9 base gates + account_restriction + investigate_recent_activity);
    # 'x' marks a gate that is not in a row's own trace.
    assert len(w["rows"]) == 19596 and len(w["gate_names"]) == 11
    n = len(w["columns"])
    assert w["encoding"].startswith("columnar-v3")
    for r in w["rows"]:
        assert len(r) == n + 4  # scalars, gate flags, gate details, what_would_change, outcome
        assert len(r[n]) == 11 and len(r[n + 1]) == 11 - r[n].count("x")
        assert r[n][:9].count("x") == 0  # every base gate is always evaluated
    first = dict(zip(w["columns"], w["rows"][0]))
    assert first["pid"] == "C-06389" and w["dicts"]["rule_id"][first["rule_id"]] == "HELP_GAP"
