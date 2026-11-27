"""Profile facts (engine/profiles.py) as written to outputs: leak-free, consistent with the decisions, well-formed."""

import json
from pathlib import Path

import pytest

OUT = Path(__file__).resolve().parents[1] / "outputs" / "engine"
DATES = sorted(p.parent for p in OUT.glob("*/*/profiles.json"))
CODES = {"issue", "kyc", "status", "channel", "recurring", "fees", "balance"}


def _worklist_rules(d: Path) -> dict[str, str]:
    w = json.loads((d / "worklist.json").read_text())
    c = w["columns"]
    i = c.index("rule_id")
    dict_cols = set(w["dict_columns"])
    return {r[c.index("pid")]: (w["dicts"]["rule_id"][r[i]] if "rule_id" in dict_cols else r[i]) for r in w["rows"]}


@pytest.mark.parametrize("d", DATES, ids=lambda p: f"{p.parent.name}/{p.name}")
def test_profiles_are_leak_free_and_well_formed(d):
    p = json.loads((d / "profiles.json").read_text())
    as_of = d.name
    n_ch, n_pr = len(p["channels"]), len(p["products"])
    for pid, (recent, before, held, reasons) in p["byPid"].items():
        assert all(0 <= i < n_ch for i in recent + before) and all(0 <= i < n_pr for i in held)
        for r in reasons:
            assert r[0] in CODES
            if r[0] in ("issue", "channel"):
                assert r[2] <= as_of, (pid, r)  # nothing after the scoring date
            if r[0] == "channel":
                assert r[1] in before and r[1] not in recent


@pytest.mark.parametrize("d", DATES, ids=lambda p: f"{p.parent.name}/{p.name}")
def test_open_issue_reason_matches_the_decision(d):
    p = json.loads((d / "profiles.json").read_text())
    rules = _worklist_rules(d)
    assert set(p["byPid"]) == set(rules)  # one profile per eligible customer
    for pid, rule in rules.items():
        if rule == "SVC_OPEN_ISSUE":
            assert any(r[0] == "issue" for r in p["byPid"][pid][3]), pid
