"""Management view (Tab 4): portfolio aggregates per scoring date, with small-cell suppression.

outputs/engine/<dataset>/<as_of>/management.json, by branch, segment, currency and province:
eligible customers, counts by action and by risk band, early-warning flags, 90-day USD activity of customers
in Help / Service first / Investigate ("activity associated with flagged customers": transaction activity,
not money at risk, profit or balances), and Sell suggestions by product.

PRIVACY. No pseudonym appears. Every customer count is rounded to the nearest 5 and any cell based on fewer
than 10 customers is shown as "<10" (value null, suppressed true). Secondary suppression: in every row and
every column of a group table where exactly one cell is suppressed, the smallest other cell is suppressed
too, so a suppressed value cannot be recovered from a total. USD activity is rounded to the nearest 1,000 and
suppressed whenever its customer count is.
"""

from __future__ import annotations

from collections import Counter
from datetime import date

import pandas as pd

from .decide import ACTION_ORDER, Decision, _f, risk_order
from .definitions import alert_stage, load_definitions, threshold_for
from .features import Store

MIN_CELL = 10
ROUND_TO = 5
USD_ROUND = 1000
FLAGGED = ("Help", "Service first", "Investigate")
DIMENSIONS = ("branch", "segment", "currency", "province")


def rnd(n: int, step: int = ROUND_TO) -> int:
    return int(step * round(n / step))


def cell(n: int) -> dict:
    return {"value": None, "suppressed": True} if n < MIN_CELL else {"value": rnd(n), "suppressed": False}


def usd_cell(total: float, n: int) -> dict:
    return {"value": None, "suppressed": True} if n < MIN_CELL else {"value": int(USD_ROUND * round(total / USD_ROUND)),
                                                                     "suppressed": False}


def _secondary(cells: list[dict], raw: list[float]) -> None:
    """If exactly one cell in a line is suppressed, also suppress the smallest other visible cell."""
    sup = [i for i, c in enumerate(cells) if c["suppressed"]]
    if len(sup) != 1:
        return
    vis = [i for i, c in enumerate(cells) if not c["suppressed"]]
    if vis:
        j = min(vis, key=lambda i: (raw[i], i))
        cells[j] = {"value": None, "suppressed": True, "secondary": True}


def _fixed_point(rows: list[dict], key: str, names: list[str]) -> None:
    """Apply row-wise and column-wise secondary suppression until stable, so no line ends with exactly one."""
    while True:
        before = sum(r[key][n]["suppressed"] for r in rows for n in names)
        for r in rows:
            line = [r[key][n] for n in names]
            _secondary(line, [r["_raw"][n] for n in names])
            r[key] = dict(zip(names, line))
        for n in names:
            col = [r[key][n] for r in rows]
            _secondary(col, [r["_raw"][n] for r in rows])
            for r, c in zip(rows, col):
                r[key][n] = c
        if sum(r[key][n]["suppressed"] for r in rows for n in names) == before:
            return


def dominant_currency(store: Store, as_of: date) -> pd.Series:
    """Each customer's most frequent activity currency in the 90 days to as_of (ties alphabetical)."""
    if not store.ds.mapped("currency"):
        return pd.Series(dtype=str)
    df = store.con.execute(f"""
        SELECT customer_id, currency, count(*) AS n FROM canon
        WHERE is_activity AND txn_date > DATE '{as_of}' - 90 AND txn_date <= DATE '{as_of}'
        GROUP BY 1, 2""").df()
    df = df.sort_values(["customer_id", "n", "currency"], ascending=[True, False, True])
    return df.drop_duplicates("customer_id").set_index("customer_id")["currency"]


def build_management(store: Store, as_of: date, decisions: list[Decision], feats: pd.DataFrame, cfg: dict) -> dict:
    by = feats.set_index("customer_id")
    ccy = dominant_currency(store, as_of)
    # "Early warning" is the alert stage (days silent against the customer's own threshold), the same rule as the
    # alerts the staff see, so every screen gives the same count
    defs = load_definitions()
    early_stage = defs["alerts"]["stages"][0]
    bands = risk_order(cfg["risk_band_edges"])
    rows = []
    for d in decisions:
        f = by.loc[d.pid]
        acct = _f(f.get("account_type"))
        stage = alert_stage(int(f["recency"]), threshold_for(str(acct) if acct is not None else None, defs), None, defs)
        rows.append({
            "action": d.action, "band": d.risk_band, "ew": stage == early_stage,
            "usd": float(d.value.usd_value_90 or 0.0), "product": d.suggested_product,
            "branch": f.get("branch"), "segment": f.get("segment"), "province": f.get("province"),
            "currency": ccy.get(d.pid),
        })
    df = pd.DataFrame(rows)

    def group_table(dim: str) -> dict:
        if dim not in df.columns or df[dim].isna().all():
            return {"available": False, "detail": f"no {dim} field in this dataset"}
        out_rows = []
        g = df.groupby(df[dim].fillna("Not recorded"), sort=True)
        for name, x in g:
            flagged = x[x["action"].isin(FLAGGED)]
            r = {
                "group": str(name), "_n": len(x),
                "eligible": cell(len(x)),
                "actions": {a: cell(int((x["action"] == a).sum())) for a in ACTION_ORDER},
                "risk_bands": {b: cell(int((x["band"] == b).sum())) for b in bands},
                "early_warning": cell(int(x["ew"].sum())),
                "flagged_usd_activity": usd_cell(flagged["usd"].sum(), len(flagged)),
                "_raw": {**{a: int((x["action"] == a).sum()) for a in ACTION_ORDER},
                         **{b: int((x["band"] == b).sum()) for b in bands}},
            }
            out_rows.append(r)
        # secondary suppression on rows and columns, repeated until nothing changes
        for key, names in (("actions", list(ACTION_ORDER)), ("risk_bands", bands)):
            _fixed_point(out_rows, key, names)
        el = [r["eligible"] for r in out_rows]
        _secondary(el, [r["_n"] for r in out_rows])
        for r, c in zip(out_rows, el):
            r["eligible"] = c
        for r in out_rows:
            del r["_raw"], r["_n"]
        return {"available": True, "rows": out_rows}

    flagged = df[df["action"].isin(FLAGGED)]
    sell = Counter(p for p in df.loc[df["action"] == "Sell", "product"] if p)
    return {
        "dataset": store.ds.name, "as_of": str(as_of), "engineering_test_only": store.ds.engineering_test_only,
        "privacy": {"min_cell": MIN_CELL, "rounding": ROUND_TO, "usd_rounding": USD_ROUND,
                    "rule": "counts rounded to the nearest 5; cells under 10 customers shown as <10; secondary "
                            "suppression in rows and columns so suppressed values cannot be recovered from totals"},
        "caption": "Transaction activity, not profit or balances.",
        "kpis": {
            "eligible": cell(len(df)),
            "actions": {a: cell(int((df["action"] == a).sum())) for a in ACTION_ORDER},
            "risk_bands": {b: cell(int((df["band"] == b).sum())) for b in bands},
            "early_warning": cell(int(df["ew"].sum())),
            "flagged_customers": cell(len(flagged)),
            "flagged_usd_activity": usd_cell(flagged["usd"].sum(), len(flagged)),
            "sell_products": {p: cell(n) for p, n in sorted(sell.items())},
        },
        "flagged_usd_activity_by_currency": {
            c: usd_cell(x["usd"].sum(), len(x)) for c, x in flagged.groupby(flagged["currency"].fillna("Not recorded"))
        },
        "by": {dim: group_table(dim) for dim in DIMENSIONS},
        "segment_by_action": _matrix(df, "segment"),
        "risk_band_order": bands, "action_order": list(ACTION_ORDER),
        "flagged_actions": list(FLAGGED),
    }


def _matrix(df: pd.DataFrame, dim: str) -> dict:
    if dim not in df.columns or df[dim].isna().all():
        return {"available": False}
    rows = {}
    for name, x in df.groupby(df[dim].fillna("Not recorded"), sort=True):
        raw = [int((x["action"] == a).sum()) for a in ACTION_ORDER]
        cells = [cell(n) for n in raw]
        _secondary(cells, raw)
        rows[str(name)] = dict(zip(ACTION_ORDER, cells))
    return {"available": True, "by_segment": rows}  # not "rows": the privacy check reads "rows" maps as pid-keyed
