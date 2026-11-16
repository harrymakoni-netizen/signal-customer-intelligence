"""J4: the sandbox re-runs the rules without touching the live configuration; approved changes apply only
through SIGNAL_APPROVED_CONFIG_DIR (never set for the committed outputs)."""

import json

import pytest

from engine.config import ENGINE_CONFIG, load_dataset, sandbox_overrides, thresholds
from engine.sandbox import run


def test_sandbox_matches_live_and_changes_only_what_it_should():
    before = ENGINE_CONFIG.read_bytes()
    r = run("datasets/bancabc_2026.yaml", "2026-08-01", {"help_gap_excess_min": 3})
    assert r["live"]["actions"] == {"Help": 5963, "Service first": 1503, "Sell": 477, "Investigate": 3074, "Wait": 8579}
    assert r["sandbox"]["actions"]["Help"] == 5401 and r["moved"] == [{"from": "Help", "to": "Wait", "n": 562}]
    assert ENGINE_CONFIG.read_bytes() == before  # live config untouched
    assert thresholds(load_dataset("datasets/bancabc_2026.yaml"))["help_gap_excess_min"] == 2.0


def test_sandbox_validation():
    with pytest.raises(KeyError):
        sandbox_overrides({"horizon_days": 30})
    with pytest.raises(ValueError):
        sandbox_overrides({"help_gap_excess_min": 99})
    with pytest.raises(ValueError):
        run("datasets/bancabc_2026.yaml", "2026-08-01", {"risk_band_edges.Watch": 70})  # Watch above Elevated
    assert sandbox_overrides({"early_warning.min_overdue_ratio": 1.5}) == {"early_warning": {"min_overdue_ratio": 1.5}}


def test_approved_config_applies_only_through_its_directory(tmp_path, monkeypatch):
    ds = load_dataset("datasets/bancabc_2026.yaml")
    (tmp_path / "bancabc_2026.json").write_text(json.dumps({"overrides": {"help_gap_excess_min": 3}}))
    assert thresholds(ds)["help_gap_excess_min"] == 2.0
    monkeypatch.setenv("SIGNAL_APPROVED_CONFIG_DIR", str(tmp_path))
    assert thresholds(ds)["help_gap_excess_min"] == 3
