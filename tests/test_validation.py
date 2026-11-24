"""Stage E: the pre-registered validation programme (docs/PREREGISTRATION.md).

Gate logic on synthetic inputs, ECE, the artifact-feature ban, determinism, and the committed
bancabc_2026 results checked against the published figures they must reproduce."""

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from engine.paths import ROOT
from engine.validation import (ARTIFACT_FEATURES, E1_A, E1_B, E2_FEATURES, Prep, choose_calibrator, display_gate,
                               e1_pass, ece_table)

OUT = ROOT / "outputs" / "engine"


def test_e1_gate_logic():
    assert e1_pass(0.30, 0.35, 0.01) is True
    assert e1_pass(0.30, 0.35, 0.0) is False       # CI must be strictly above 0
    assert e1_pass(0.30, 0.35, -0.02) is False
    assert e1_pass(0.35, 0.35, 0.05) is False      # B must beat A on validation
    assert e1_pass(0.40, 0.35, 0.05) is False
    assert e1_pass(None, 0.35, 0.05) is False


def test_e2_gate_and_calibrator_choice():
    assert display_gate(0.05, 0.19, 0.20) is True
    assert display_gate(0.0501, 0.19, 0.20) is False
    assert display_gate(0.01, 0.20, 0.20) is False  # Brier must be strictly lower
    assert choose_calibrator({"platt": 0.02, "isotonic": 0.03}) == "platt"
    assert choose_calibrator({"platt": 0.03, "isotonic": 0.02}) == "isotonic"
    assert choose_calibrator({"platt": 0.02, "isotonic": 0.02}) == "platt"  # tie -> Platt


def test_ece_equal_frequency_bins():
    y = np.array([0, 0, 0, 0, 0, 1, 1, 1, 1, 1] * 10)
    p = np.repeat(np.linspace(0.05, 0.95, 10), 10)
    ece, table = ece_table(y, p)
    assert len(table) == 10 and sum(r["n"] for r in table) == 100
    perfect = ece_table(np.array([0, 1] * 50), np.full(100, 0.5))[0]
    assert perfect == pytest.approx(0.0)
    assert ece >= 0


def test_no_artifact_features_in_any_model():
    for cols in (E1_A, E1_B, E2_FEATURES):
        assert not set(cols) & ARTIFACT_FEATURES
    with pytest.raises(AssertionError):
        Prep(["recency", "n_total"], set())
    with pytest.raises(AssertionError):
        Prep(["span"], set())


def test_prep_fits_on_train_only():
    tr = pd.DataFrame({"recency": [1.0, 2.0, 3.0], "overdue_ratio": [0.0, np.inf, 2.0]})
    te = pd.DataFrame({"recency": [100.0], "overdue_ratio": [np.nan]})
    p = Prep(["recency", "overdue_ratio"], {"overdue_ratio"}).fit(tr)
    x = p.transform(te)
    assert np.isfinite(x).all()  # non-finite values imputed with the train median
    assert p.med[1] == pytest.approx(1.0)


@pytest.fixture(scope="module")
def banc():
    p = OUT / "bancabc_2026" / "validation_v2.json"
    return json.loads(p.read_text())


def test_bancabc_results_reproduce_published_figures(banc):
    e1 = banc["e1_early_warning"]
    t = e1["by_date"]["test"]
    # Model A is monotone in recency, so its PR-AUC equals the published recency PR-AUC (30-day window).
    assert t["n"] == 13012 and t["pr_auc_a"] == pytest.approx(0.449, abs=5e-4)
    assert e1["test_bootstrap_b_minus_a"]["samples"] == 1000
    assert e1["passed"] == (e1["by_date"]["validation"]["pr_auc_b"] > e1["by_date"]["validation"]["pr_auc_a"]
                            and e1["test_bootstrap_b_minus_a"]["ci95"][0] > 0)
    assert e1["label"] in ("PASS", "NOT PASSED")
    e2 = banc["e2_calibration"]
    ch = e2["results"][e2["chosen_calibrator"]]
    assert e2["display_gate"]["passed"] == (ch["test_ece"] <= 0.05 and ch["test_brier"] < e2["results"]["uncalibrated"]["test_brier"])
    e4 = banc["e4_artifacts"]
    assert e4["by_date"]["test"]["all_90_plus"] == {"silent": 30404, "returned": 0}
    assert e4["absorbing"] is True
    onb = next(r for r in e4["regularities"] if r["name"] == "onboarding_dates")
    assert (onb["min"], onb["max"]) == ("2014-03-01", "2022-03-01")
    bills = next(r for r in e4["regularities"] if r["name"] == "bill_payment_categories")
    assert len(bills["shares"]) == 3
    # The current IQR floor (0.25) reproduces the Help count.
    assert next(r for r in banc["e3_sensitivity"]["iqr_floor"] if r["floor_fraction"] == 0.25)["help_count_test"] == 5963
    assert banc["engineering_test_only"] is False


def test_synthetic_is_labelled_engineering_test():
    v = json.loads((OUT / "synthetic_alt" / "validation_v2.json").read_text())
    assert v["engineering_test_only"] is True and v["label"].startswith("ENGINEERING TEST ONLY")


def test_determinism_same_seed_byte_identical(tmp_path):
    """Two runs of the suite give byte-identical JSON (synthetic_alt, for speed)."""
    from engine.validation import run_suite

    if not (ROOT / "data" / "cache" / "synthetic_alt" / "canonical.parquet").exists():
        pytest.skip("synthetic_alt not ingested (run make engine)")
    a, b = tmp_path / "a", tmp_path / "b"
    run_suite("datasets/synthetic_alt.yaml", out_root=a)
    run_suite("datasets/synthetic_alt.yaml", out_root=b)
    fa, fb = (a / "synthetic_alt" / "validation_v2.json").read_bytes(), (b / "synthetic_alt" / "validation_v2.json").read_bytes()
    assert fa == fb
    assert fa == (OUT / "synthetic_alt" / "validation_v2.json").read_bytes()  # committed output is reproducible


def test_fit_lr_explains_a_single_outcome_class():
    """A training group where everyone has the same outcome must give a clear error, not sklearn's 'multiclass' one."""
    import pandas as pd
    import pytest

    from engine.validation import NoOutcomeVariation, fit_lr

    df = pd.DataFrame({"recency": [1, 2, 3, 4], "inactive_90": [1, 1, 1, 1]})
    with pytest.raises(NoOutcomeVariation, match="same 90-day outcome"):
        fit_lr(df, ["recency"], set())
