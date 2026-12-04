"""J4 threshold sandbox: re-run the decision rules at one scoring date with changed thresholds.

It writes nothing and never changes the live config. Output: action counts and the observed 90-day inactivity
rate per action (historical, at that date) for the live and the sandbox thresholds, plus the early-warning
flag count and precision. "Historical precision" describes past data; it is not a forecast.
"""

from __future__ import annotations

import json
from collections import Counter
from datetime import date

from .config import _merge, sandbox_overrides
from .decide import ACTION_ORDER, decide, make_context
from .features import Store, build_features


def _summarise(decisions, outcome) -> dict:
    c = Counter(d.action for d in decisions)
    rate = {}
    for a in ACTION_ORDER:
        ys = [outcome[d.pid] for d in decisions if d.action == a and outcome.get(d.pid) is not None]
        rate[a] = round(sum(ys) / len(ys), 6) if ys else None
    ew = [d for d in decisions if d.early_warning]
    ys = [outcome[d.pid] for d in ew if outcome.get(d.pid) is not None]
    return {"actions": {a: c.get(a, 0) for a in ACTION_ORDER}, "inactive_rate": rate,
            "early_warning": {"flagged": len(ew), "precision": round(sum(ys) / len(ys), 6) if ys else None}}


def run(dataset: str, as_of: str, flat: dict[str, float], *, store: Store | None = None) -> dict:
    store = store or Store(dataset)
    d = date.fromisoformat(as_of)
    over = sandbox_overrides(flat)
    sand_cfg = _merge(store.cfg, over)
    # the bands keep their live order (from config), and their edges must still increase
    order = sorted(store.cfg["risk_band_edges"], key=store.cfg["risk_band_edges"].get)
    vals = [sand_cfg["risk_band_edges"][b] for b in order]
    if any(a >= b for a, b in zip(vals, vals[1:])):
        raise ValueError(f"risk-band edges must increase in the order {' < '.join(order)}")
    f = build_features(d, store=store, cache=False)
    ctx = make_context(f, store, d)
    sctx = ctx.model_copy(update={"cfg": sand_cfg})
    rows = f[f["eligible"]].to_dict("records")
    outcome = {r["customer_id"]: (None if r["inactive_90"] is None or r["inactive_90"] != r["inactive_90"]
                                  else int(r["inactive_90"])) for r in rows}
    live = [decide(r, ctx) for r in rows]
    sand = [decide(r, sctx) for r in rows]
    moved = Counter((a.action, b.action) for a, b in zip(live, sand) if a.action != b.action)
    return {
        "dataset": store.ds.name, "as_of": as_of, "overrides": flat,
        "live": _summarise(live, outcome), "sandbox": _summarise(sand, outcome),
        "moved": [{"from": a, "to": b, "n": n} for (a, b), n in sorted(moved.items())],
        "note": "Sandbox only: the live configuration is unchanged. Inactive rates are historical at this scoring date, not a forecast.",
    }


def main(dataset: str, as_of: str, overrides: str) -> None:
    print(json.dumps(run(dataset, as_of, json.loads(overrides))))
