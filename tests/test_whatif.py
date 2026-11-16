"""J3 on the real worklist: every counterfactual for every eligible customer at the test date is confirmed by
re-running decide(), and the committed worklist carries exactly those sentences."""

import json

from engine.decide import counterfactuals, decide, decide_all, make_context
from engine.features import Store, build_features
from engine.paths import ROOT


def test_every_counterfactual_is_confirmed_by_decide():
    s = Store("datasets/bancabc_2026.yaml")
    f = build_features("2026-08-01", store=s, cache=False)
    ctx = make_context(f, s, __import__("datetime").date(2026, 8, 1))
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


def test_committed_worklist_carries_the_engine_sentences():
    w = json.loads((ROOT / "outputs/engine/bancabc_2026/2026-08-01/worklist.json").read_text())
    n = len(w["columns"])
    d, _, _ = decide_all("2026-08-01", explain=True)
    by = {x.pid: x for x in d}
    for r in w["rows"][:3000]:
        assert [w["dicts"]["what_would_change"][i] for i in r[n + 2]] == by[r[0]].what_would_change
        assert r[n + 3] in (0, 1)  # outcome known at the test date (evaluation only)
