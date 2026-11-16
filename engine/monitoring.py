"""J5 monitoring: data and score drift between consecutive scoring dates of a dataset.

outputs/engine/<dataset>/drift.json: for each pair of consecutive dates (chronological), the population stability
index (PSI) of recency, med_gap, overdue_ratio and usd_value_90 among eligible customers, the action-mix change
and capability changes. PSI > 0.2 is flagged "material shift: review thresholds" (a prompt for review, not a
verdict). Bins: deciles of the earlier date; empty shares floored at 1e-4.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

FEATURES = ["recency", "med_gap", "overdue_ratio", "usd_value_90"]
MATERIAL = 0.2
EPS = 1e-4


def psi(expected: np.ndarray, actual: np.ndarray, bins: int = 10) -> float | None:
    e = expected[~np.isnan(expected)]
    a = actual[~np.isnan(actual)]
    if len(e) < bins or len(a) == 0:
        return None
    edges = np.unique(np.quantile(e, np.linspace(0, 1, bins + 1)))
    if len(edges) < 2:
        return 0.0
    edges[0], edges[-1] = -np.inf, np.inf
    pe = np.histogram(e, edges)[0] / len(e)
    pa = np.histogram(a, edges)[0] / len(a)
    pe, pa = np.maximum(pe, EPS), np.maximum(pa, EPS)
    return float(np.sum((pa - pe) * np.log(pa / pe)))


def build_drift(feats: dict[str, pd.DataFrame], dates: dict[str, object], summaries: dict[str, dict]) -> dict:
    roles = sorted(feats, key=lambda r: str(dates[r]))
    pairs = []
    for r0, r1 in zip(roles, roles[1:]):
        f0, f1 = feats[r0][feats[r0]["eligible"]], feats[r1][feats[r1]["eligible"]]
        rows = []
        for c in FEATURES:
            if c not in f0.columns or f0[c].isna().all():
                rows.append({"feature": c, "psi": None, "flag": "not available"})
                continue
            v = psi(f0[c].to_numpy(dtype=float), f1[c].to_numpy(dtype=float))
            rows.append({"feature": c, "psi": None if v is None else round(v, 4),
                         "median_from": _r(f0[c].median()), "median_to": _r(f1[c].median()),
                         "flag": "material shift: review thresholds" if v is not None and v > MATERIAL else "stable"})
        a0, a1 = summaries[r0]["actions"], summaries[r1]["actions"]
        n0, n1 = max(sum(a0.values()), 1), max(sum(a1.values()), 1)
        mix = [{"action": k, "from": a0[k], "to": a1[k], "share_from": round(a0[k] / n0, 4), "share_to": round(a1[k] / n1, 4),
                "share_change": round(a1[k] / n1 - a0[k] / n0, 4)} for k in a0]
        c0, c1 = summaries[r0]["capabilities"], summaries[r1]["capabilities"]
        caps = [{"capability": k, "from": c0[k]["enabled"], "to": c1.get(k, {}).get("enabled")}
                for k in c0 if c0[k]["enabled"] != c1.get(k, {}).get("enabled")]
        pairs.append({"from": str(dates[r0]), "to": str(dates[r1]), "from_role": r0, "to_role": r1,
                      "eligible": {"from": int(len(f0)), "to": int(len(f1))}, "features": rows, "action_mix": mix,
                      "capability_changes": caps,
                      "material": any(x["flag"].startswith("material") for x in rows)})
    return {"threshold": MATERIAL, "features": FEATURES, "pairs": pairs,
            "note": "Population stability index between consecutive scoring dates (eligible customers; bins = deciles "
                    "of the earlier date). PSI > 0.2 = material shift: review thresholds. A prompt for review, not a verdict."}


def _r(x):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), 4)
