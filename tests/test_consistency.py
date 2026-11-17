"""J6: consistency review — suppression, the 2x review rule, no pseudonyms, the statement."""

import json
import re

from engine.decide import Decision, Value
from engine.consistency import FACTOR, build_consistency
from engine.paths import ROOT

import pandas as pd


def _d(pid, action):
    return Decision(pid=pid, action=action, reason="r", rule_id="X", gates=[], evidence="Adequate", risk_band="Normal",
                    early_warning=False, experimental=[],
                    value=Value(usd_value_90=0.0, raw_value_90=0.0, tier_segment=None, consistency="x", n_products=None))


def test_review_rule_and_suppression_on_a_fixture():
    rows, decs = [], []
    # group A: 100 customers, 40 Help; group B: 100, 10 Help; group C: 5 customers (suppressed)
    for g, n, help_n in (("A", 100, 40), ("B", 100, 10), ("C", 5, 5)):
        for i in range(n):
            pid = f"T-{g}{i:03d}"
            rows.append({"customer_id": pid, "segment": g, "province": None, "branch": None})
            decs.append(_d(pid, "Help" if i < help_n else "Wait"))
    c = build_consistency(decs, pd.DataFrame(rows))
    t = {r["group"]: r for r in c["by"]["segment"]["rows"]}
    overall = 55 / 205
    assert c["overall"]["Help"] == round(overall, 4)
    assert t["A"]["review"] == [] and abs(t["A"]["rates"]["Help"]["ratio_to_overall"] - 0.4 / overall) < 1e-3
    assert t["B"]["review"] and t["B"]["review"][0].startswith("Help rate 10.0%")  # 0.1/0.268 < 1/2
    assert t["C"]["rates"]["Help"]["suppressed"] and t["C"]["rates"]["Help"]["rate"] is None
    assert c["by"]["province"]["available"] is False
    assert FACTOR == 2.0


def test_outputs_no_pid_statement_and_suppression():
    for f in sorted((ROOT / "outputs/engine").glob("*/*/consistency.json")):
        text = f.read_text()
        assert not re.search(r"\bC-\d{5}\b", text)
        c = json.loads(text)
        assert "gender or age are not in the SIGNAL data pipeline" in c["statement"]
        for t in c["by"].values():
            for r in t.get("rows", []):
                for x in r["rates"].values():
                    assert x["suppressed"] == (x["rate"] is None)
                    if not x["suppressed"]:
                        assert x["count"]["value"] >= 10
