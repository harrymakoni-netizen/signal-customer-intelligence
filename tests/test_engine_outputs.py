"""The checked-in synthetic engine files reproduce the seeded wallet build."""

import json

import pytest

from engine.paths import ROOT

ENG = ROOT / "outputs" / "engine"
DS = ENG / "synthetic_wallet"
AS_OF = "2026-08-31"


def load(path):
    return json.loads(path.read_text())


def test_index_lists_only_synthetic_presets_and_every_scoring_date():
    index = load(ENG / "index.json")
    entries = {row["name"]: row for row in index["datasets"]}
    assert index["default_dataset"] == "synthetic_wallet"
    assert set(entries) == {"demo_bank", "synthetic_alt", "synthetic_rich", "synthetic_wallet"}
    assert entries["synthetic_wallet"]["default_as_of"] == AS_OF
    assert entries["synthetic_alt"]["capabilities"]["product_gap_rule"]["enabled"] is False
    for entry in entries.values():
        assert entry["engineering_test_only"] is True
        for day in entry["dates"]:
            assert (ENG / entry["name"] / day["as_of"] / "worklist.json").is_file()


def test_engine_draws_every_wallet_summary_from_its_worklist():
    summary = load(DS / AS_OF / "summary.json")
    worklist = load(DS / AS_OF / "worklist.json")
    ix = worklist["columns"].index("action")
    dictionary = worklist["dicts"]["action"]
    actions = [dictionary[row[ix]] for row in worklist["rows"]]
    assert summary["eligible"] == len(actions)
    assert summary["actions"] == {key: actions.count(key) for key in summary["actions"]}


def test_rule_metrics_have_no_published_model_or_calibration_claim():
    evaluation = load(DS / "evaluation.json")
    assert evaluation["published_models"] is None
    assert evaluation["engineering_test_only"] is True
    assert [row["key"] for row in evaluation["rule_rankings"]] == ["recency", "raw", "usd", "rhythm"]
    for row in evaluation["rule_rankings"]:
        for value in row["values"].values():
            if value is not None:
                assert 0 <= value["ci_low"] <= value["precision"] <= value["ci_high"] <= 1
    assert next(p for p in evaluation["periods"] if p["role"] == "evidence_demo")["prevalence"] is None


def test_wallet_ranks_and_overlap_are_computed_from_the_index():
    audit = load(DS / "audit.json")
    rows = audit["rows"]
    assert audit["customers"] == len(rows)
    for criterion in audit["topk"]:
        size = criterion["K"]
        raw = {row[0] for row in rows if row[3] <= size}
        usd = {row[0] for row in rows if row[5] <= size}
        assert criterion["in_both"] == len(raw & usd)
        assert criterion["replaced"] == len(raw - usd)


@pytest.mark.parametrize("as_of", ["2025-12-31", "2026-02-28", "2026-05-31", AS_OF])
def test_rhythm_snapshots_match_a_rebuilt_wallet(as_of, built_wallet):
    _, out = built_wallet
    fresh = out / "synthetic_wallet" / as_of
    for name in ["rhythm.json", "summary.json", "worklist.json"]:
        assert load(fresh / name) == load(DS / as_of / name)


def test_timelines_and_display_customers_match_the_regenerated_wallet(built_wallet):
    _, out = built_wallet
    fresh = out / "synthetic_wallet"
    assert load(fresh / "timelines.json") == load(DS / "timelines.json")
    assert set(load(DS / AS_OF / "summary.json")["display_customers"]) <= set(load(DS / "timelines.json")["byPid"])


def test_worklist_encoding_round_trip():
    worklist = load(DS / AS_OF / "worklist.json")
    assert worklist["encoding"].startswith("columnar-v3")
    n = len(worklist["columns"])
    for row in worklist["rows"]:
        assert len(row) == n + 4
        flags = row[n]
        gates = len(worklist["gate_names"])
        assert len(flags) == gates and len(row[n + 1]) == gates - flags.count("x")
        assert "x" not in flags[:9]
