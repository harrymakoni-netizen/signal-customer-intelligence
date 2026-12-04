"""J4: the sandbox re-runs the rules without touching the live configuration; approved changes apply only
through SIGNAL_APPROVED_CONFIG_DIR (never set for the committed outputs)."""

import json

import pytest

from engine.config import ENGINE_CONFIG, load_dataset, sandbox_overrides, thresholds
from engine.decide import counts, decide_all
from engine.sandbox import run


DATASET = "datasets/synthetic_alt.yaml"
AS_OF = "2025-10-02"


def test_sandbox_matches_live_and_changes_only_what_it_should(synthetic_store):
    before = ENGINE_CONFIG.read_bytes()
    live = counts(decide_all(AS_OF, store=synthetic_store)[0])
    r = run(DATASET, AS_OF, {"help_gap_excess_min": 3}, store=synthetic_store)
    assert r["live"]["actions"] == live
    moved = live["Help"] - r["sandbox"]["actions"]["Help"]
    assert moved > 0
    assert r["moved"] == [{"from": "Help", "to": "Wait", "n": moved}]
    assert r["sandbox"]["actions"] == {**live, "Help": live["Help"] - moved, "Wait": live["Wait"] + moved}
    assert ENGINE_CONFIG.read_bytes() == before  # live config untouched
    assert thresholds(load_dataset(DATASET))["help_gap_excess_min"] == 2.0


def test_sandbox_validation(synthetic_store):
    with pytest.raises(KeyError):
        sandbox_overrides({"horizon_days": 30})
    with pytest.raises(ValueError):
        sandbox_overrides({"help_gap_excess_min": 99})
    with pytest.raises(ValueError, match="risk-band edges must increase"):
        run(DATASET, AS_OF, {"risk_band_edges.Watch": 70}, store=synthetic_store)
    assert sandbox_overrides({"early_warning.min_overdue_ratio": 1.5}) == {"early_warning": {"min_overdue_ratio": 1.5}}


def test_approved_config_applies_only_through_its_directory(tmp_path, monkeypatch):
    ds = load_dataset(DATASET)
    (tmp_path / "synthetic_alt.json").write_text(json.dumps({"overrides": {"help_gap_excess_min": 3}}))
    assert thresholds(ds)["help_gap_excess_min"] == 2.0
    monkeypatch.setenv("SIGNAL_APPROVED_CONFIG_DIR", str(tmp_path))
    assert thresholds(ds)["help_gap_excess_min"] == 3
