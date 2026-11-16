"""J6 consistency review: action rates by segment, province and branch, against the overall rate.

outputs/engine/<dataset>/<as_of>/consistency.json. A group whose Help or Sell rate differs from the overall rate by
more than a factor of 2 is marked "review" — a prompt to look at the inputs and rules, not a verdict. Small cells
are suppressed: a rate is shown only if both the group (>= 10 customers) and the numerator (>= 10) are large enough;
counts are rounded to the nearest 5. Personal attributes (gender, age, ...) are not in the data pipeline and must
not be added; this review uses operational groupings only.
"""

from __future__ import annotations

import pandas as pd

from .decide import ACTION_ORDER, Decision
from .management import MIN_CELL, cell

REVIEWED = ("Help", "Sell")
FACTOR = 2.0
DIMENSIONS = ("segment", "province", "branch")
STATEMENT = ("Personal attributes such as gender or age are not in the SIGNAL data pipeline and must not be added. "
             "This review compares operational groupings only, and a 'review' mark is a prompt to check inputs and "
             "rules, not a finding of unfair treatment.")


def build_consistency(decisions: list[Decision], feats: pd.DataFrame) -> dict:
    by = feats.set_index("customer_id")
    df = pd.DataFrame([{"action": d.action, **{k: by.at[d.pid, k] if k in by.columns else None for k in DIMENSIONS}}
                       for d in decisions])
    n = len(df)
    overall = {a: (float((df["action"] == a).mean()) if n else None) for a in ACTION_ORDER}

    def table(dim: str) -> dict:
        if dim not in df.columns or df[dim].isna().all():
            return {"available": False, "detail": f"no {dim} field in this dataset"}
        rows = []
        for g, x in df.groupby(df[dim].fillna("Not recorded"), sort=True):
            r = {"group": str(g), "customers": cell(len(x)), "rates": {}, "review": []}
            for a in ACTION_ORDER:
                k = int((x["action"] == a).sum())
                if len(x) < MIN_CELL or k < MIN_CELL:
                    r["rates"][a] = {"rate": None, "count": cell(k), "suppressed": True}
                    continue
                rate = k / len(x)
                ratio = rate / overall[a] if overall[a] else None
                r["rates"][a] = {"rate": round(rate, 4), "count": cell(k), "suppressed": False,
                                 "ratio_to_overall": None if ratio is None else round(ratio, 3)}
                if a in REVIEWED and ratio is not None and (ratio > FACTOR or ratio < 1 / FACTOR):
                    r["review"].append(f"{a} rate {rate:.1%} vs {overall[a]:.1%} overall ({ratio:.2f}x)")
            rows.append(r)
        return {"available": True, "rows": rows}

    return {"overall": {a: None if v is None else round(v, 4) for a, v in overall.items()}, "eligible": cell(n),
            "reviewed_actions": list(REVIEWED), "factor": FACTOR,
            "by": {d: table(d) for d in DIMENSIONS}, "statement": STATEMENT,
            "privacy": "rates shown only when the group and the numerator both have at least 10 customers; counts rounded to 5"}
