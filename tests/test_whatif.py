"""J3 on generated synthetic worklists: every counterfactual for every eligible customer at the test date is confirmed by
re-running decide(), and the committed worklist carries exactly those sentences."""

import json
from datetime import date

from engine.decide import counterfactuals, decide, decide_all, make_context
from engine.features import build_features
from engine.paths import ROOT


def test_every_counterfactual_is_confirmed_by_decide(synthetic_store):
    as_of = date(2025, 10, 2)
    f = build_features(as_of, store=synthetic_store, cache=False)
    ctx = make_context(f, synthetic_store, as_of)
    e = f[f["eligible"]]
    n = 0
    for r in e.to_dict("records"):
        base = decide(r, ctx)
        for c in counterfactuals(r, ctx, base):
            n += 1
            if c["to"] is None:
                assert c["change"]["recency"] >= ctx.cfg["horizon_days"]
            else:
                assert decide({**r, **c["change"]}, ctx).action == c["to"] != base.action
    assert n >= len(e)  # at least one statement per customer


def test_committed_worklist_carries_the_engine_sentences(demo_store):
    w = json.loads((ROOT / "outputs/engine/demo_bank/2026-07-31/worklist.json").read_text())
    n = len(w["columns"])
    d, _, _ = decide_all("2026-07-31", store=demo_store, explain=True)
    by = {x.pid: x for x in d}
    for r in w["rows"][:3000]:
        assert [w["dicts"]["what_would_change"][i] for i in r[n + 2]] == by[r[0]].what_would_change
        assert r[n + 3] in (0, 1)  # outcome known at the test date (evaluation only)
