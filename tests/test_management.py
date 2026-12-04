"""Stage F: management aggregates — totals reconcile, suppression holds, no pseudonym anywhere."""

import json
import re

import pytest

from engine.management import MIN_CELL, _secondary, cell, rnd
from engine.paths import ROOT

OUT = ROOT / "outputs" / "engine"
FILES = sorted(OUT.glob("*/*/management.json"))
PID = re.compile(r"\bC-\d{5}\b")


def cells(o):
    if isinstance(o, dict):
        if set(o) >= {"value", "suppressed"}:
            yield o
        else:
            for v in o.values():
                yield from cells(v)
    elif isinstance(o, list):
        for v in o:
            yield from cells(v)


def test_cell_rule():
    assert cell(9) == {"value": None, "suppressed": True}
    assert cell(10) == {"value": 10, "suppressed": False}
    assert cell(12) == {"value": 10, "suppressed": False} and cell(13)["value"] == 15
    assert rnd(19596) == 19595


def test_secondary_suppression_hides_the_back_calculation():
    raw = [100, 3, 50, 40]
    cs = [cell(n) for n in raw]
    _secondary(cs, raw)
    assert sum(c["suppressed"] for c in cs) == 2 and cs[3]["suppressed"]  # the smallest other cell
    two = [cell(n) for n in (100, 3, 4, 40)]
    _secondary(two, [100, 3, 4, 40])
    assert sum(c["suppressed"] for c in two) == 2  # already two: nothing more


def test_files_exist_for_every_scoring_date():
    idx = json.loads((OUT / "index.json").read_text())
    want = {(d["name"], x["as_of"]) for d in idx["datasets"] for x in d["dates"]}
    assert {(f.parent.parent.name, f.parent.name) for f in FILES} == want


@pytest.mark.parametrize("f", FILES, ids=lambda f: f"{f.parent.parent.name}/{f.parent.name}")
def test_no_pid_and_suppression_holds(f):
    text = f.read_text()
    assert not PID.search(text), "a pseudonym appears in management output"
    m = json.loads(text)
    for c in cells(m):
        if c["suppressed"]:
            assert c["value"] is None
        else:
            assert c["value"] is not None
    # every visible customer count is a multiple of 5 and at least 10
    for t in m["by"].values():
        for r in t.get("rows", []):
            for c in [r["eligible"], r["early_warning"], *r["actions"].values(), *r["risk_bands"].values()]:
                if not c["suppressed"]:
                    assert c["value"] % 5 == 0 and c["value"] >= MIN_CELL
            # no row has exactly one suppressed action (secondary suppression)
            assert sum(c["suppressed"] for c in r["actions"].values()) != 1


@pytest.mark.parametrize("f", FILES, ids=lambda f: f"{f.parent.parent.name}/{f.parent.name}")
def test_totals_reconcile_with_worklist(f):
    m = json.loads(f.read_text())
    s = json.loads((f.parent / "summary.json").read_text())
    k = m["kpis"]
    assert abs(k["eligible"]["value"] - s["eligible"]) <= 2
    for a, n in s["actions"].items():
        c = k["actions"][a]
        assert (c["suppressed"] and n < MIN_CELL) or abs(c["value"] - n) <= 2, a
    # Early warning is the alert stage (days silent against the customer's own threshold), counted over the
    # customers SIGNAL still watches (silent < 90 days), so it matches the alerts staff see
    from engine.definitions import load_definitions
    al = json.loads((f.parent / "alerts.json").read_text())["list"]
    early = load_definitions()["alerts"]["stages"][0]
    want = sum(1 for st, ds in zip(al["stage"], al["days_silent"]) if st == early and ds < 90)
    assert (k["early_warning"]["suppressed"] and want < MIN_CELL) or abs(k["early_warning"]["value"] - want) <= 2
    # group tables cover every eligible customer: the visible eligible counts never exceed the total
    for t in m["by"].values():
        if t.get("available"):
            vis = sum(r["eligible"]["value"] or 0 for r in t["rows"])
            assert vis <= s["eligible"] + 3 * len(t["rows"])
