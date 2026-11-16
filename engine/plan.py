"""J1 capacity plan support: the historical precision of the worklist ordering at each review capacity.

outputs/engine/<dataset>/<as_of>/plan.json holds, for the actionable part of the worklist (the plan actions,
in worklist order), the share of the top-K customers who went inactive within 90 days, for a grid of K. It is the
historical precision of the ORDERING at that scoring date, not a forecast. The allocation itself (customers per
branch within capacity) is a deterministic ordering done by the server; it never changes an action.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .decide import Decision


def k_grid(n: int) -> list[int]:
    ks = list(range(5, 1001, 5)) + list(range(1050, 5001, 50)) + list(range(5500, 20001, 500))
    return [k for k in ks if k <= n] + ([n] if n and (not ks or n not in ks) else [])


def build_plan(decisions: list[Decision], ranks: pd.DataFrame, feats: pd.DataFrame, cfg: dict) -> dict:
    p = cfg["plan"]
    acts = set(p["actions"])
    chosen = sorted((d for d in decisions if d.action in acts), key=lambda d: int(ranks.at[d.pid, "rank_usd"]))
    out = feats.set_index("customer_id")["inactive_90"]
    known = out.notna().all() if len(out) else False
    curve = None
    if chosen and known:
        y = np.array([int(out.loc[d.pid]) for d in chosen])
        cum = np.cumsum(y)
        ks = k_grid(len(chosen))
        curve = {"k": ks, "precision": [round(float(cum[k - 1] / k), 6) for k in ks]}
    return {
        "default_capacity_per_branch": p["capacity_per_branch"],
        "actions": p["actions"],
        "n_actionable": len(chosen),
        "precision_at_capacity": curve,
        "note": ("Historical precision of the worklist ordering at this scoring date: the share of the top-K "
                 "planned customers who went inactive within 90 days. Not a forecast."
                 if curve else "No outcome window for this scoring date: precision not available."),
    }
