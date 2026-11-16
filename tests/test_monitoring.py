"""J5: PSI and the drift report."""

import json
import re

import numpy as np

from engine.monitoring import MATERIAL, psi
from engine.paths import ROOT


def test_psi_known_answers():
    rng = np.random.default_rng(1)
    a = rng.normal(0, 1, 20000)
    assert psi(a, a) == 0.0
    assert psi(a, rng.normal(0, 1, 20000)) < 0.01  # same distribution
    assert psi(a, rng.normal(1, 1, 20000)) > MATERIAL  # a one-SD shift is material
    assert psi(np.array([1.0] * 5), np.array([2.0])) is None  # too few values to bin


def test_drift_report_shape_and_privacy():
    for ds in ("bancabc_2026", "synthetic_alt"):
        text = (ROOT / "outputs/engine" / ds / "drift.json").read_text()
        assert not re.search(r"\bC-\d{5}\b", text)
        d = json.loads(text)
        idx = json.loads((ROOT / "outputs/engine/index.json").read_text())
        dates = sorted(x["as_of"] for x in next(x for x in idx["datasets"] if x["name"] == ds)["dates"])
        assert [(p["from"], p["to"]) for p in d["pairs"]] == list(zip(dates, dates[1:]))
        for p in d["pairs"]:
            for f in p["features"]:
                if f["psi"] is not None:
                    assert (f["flag"] == "material shift: review thresholds") == (f["psi"] > MATERIAL)
