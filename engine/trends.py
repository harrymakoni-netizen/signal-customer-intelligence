"""Monthly dormancy trend (outputs/engine/<dataset>/trends.json).

Headline, per calendar month:
  churn rate = customers who crossed their dormancy threshold during the month
               / customers active at the start of the month (silent for less than their threshold at the previous month-end)
Secondary: share currently dormant = customers dormant at the month-end / customers with any activity by then.
There is no 365-day base. Each customer's threshold comes from their account type (engine/definitions.py: current 90,
savings 180, tobacco farmers 360, else the default 90). Split by currency (main activity currency over the 365 days to the
month-end, else over all history), branch, province and segment when present. Leak-free: a month uses only transactions up to its end.
Branch, province, segment and account type are the customer's current attributes.

PRIVACY: counts are rounded to the nearest 5 and any cell under 10 customers is "<10" (value null, suppressed true), with
the Management tab's secondary suppression. A rate is shown only when its numerator and denominator are both at least 10.
"""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd

from .definitions import is_dormant, load_definitions, threshold_for
from .features import Store
from .management import MIN_CELL, _secondary, cell

WINDOW_DAYS = 365
DIMENSIONS = ("currency", "branch", "province", "segment")
COUNTS = ("active_start", "newly_dormant", "returned", "dormant", "known")
# "Sparse history": the leading months before the first month whose active customers average more than this many
# transactions. There the data holds about one row per customer per month, so silence cannot be told from missing rows;
# the chart starts at the first full month.
SPARSE_MAX = 1.5


def month_points(first: date, last: date, lead_days: int) -> list[tuple[date, date]]:
    """(previous month-end, month-end) pairs from the first month-end at least `lead_days` after the first activity,
    up to `last`; the final month ends at `last` when the data stops mid-month."""
    out, start = [], first + timedelta(days=lead_days)
    y, m = start.year, start.month
    prev = date(y, m, 1) - timedelta(days=1)
    while True:
        nxt = date(y + (m == 12), m % 12 + 1, 1)
        end = min(nxt - timedelta(days=1), last)
        if end >= start and end > prev:
            out.append((prev, end))
        if end >= last:
            break
        prev, y, m = nxt - timedelta(days=1), nxt.year, nxt.month
    return out


def _rate(num: int, den: int) -> float | None:
    return None if num < MIN_CELL or den < MIN_CELL else round(num / den, 4)


def _shown(raw: dict[str, int]) -> dict:
    return {**{k: cell(v) for k, v in raw.items()},
            "churn_rate": _rate(raw["newly_dormant"], raw["active_start"]),
            "share_dormant": _rate(raw["dormant"], raw["known"])}


def _counts(x: pd.DataFrame) -> dict[str, int]:
    return {k: int(x[k].sum()) for k in COUNTS}


def compute_trends(con, attrs: pd.DataFrame | None, first: date, last: date, dims: list[str], defs: dict) -> dict:
    """`con` has a `canon` view (customer_id, txn_date, currency, is_activity); attrs: customer_id + static attributes."""
    th = {}
    if attrs is not None and "account_type" in attrs.columns:
        th = {c: threshold_for(a, defs) for c, a in zip(attrs["customer_id"], attrs["account_type"])}
    default = int(defs["dormancy"]["default_days"])
    lead = min([default, *th.values()]) if th else default
    points, raw_groups = [], []
    for e0, e in month_points(first, last, lead):
        f = con.execute(f"""
            SELECT customer_id,
                   max(txn_date) FILTER (WHERE txn_date <= DATE '{e0}') AS last0,
                   max(txn_date) AS last1
            FROM canon WHERE is_activity AND txn_date <= DATE '{e}' GROUP BY 1""").df()
        cur = con.execute(f"""
            SELECT customer_id, currency FROM (
                SELECT customer_id, currency, row_number() OVER (PARTITION BY customer_id ORDER BY
                           count(*) FILTER (WHERE txn_date > DATE '{e}' - {WINDOW_DAYS}) DESC, count(*) DESC, currency) AS rk
                FROM canon WHERE is_activity AND txn_date <= DATE '{e}' GROUP BY 1, 2) WHERE rk = 1""").df()
        f = f.merge(cur, on="customer_id", how="left")
        if attrs is not None:
            f = f.merge(attrs, on="customer_id", how="left")
        n = f["customer_id"].map(th).fillna(default).astype(int) if th else pd.Series(default, index=f.index)
        s0 = (pd.Timestamp(e0) - pd.to_datetime(f["last0"])).dt.days
        s1 = (pd.Timestamp(e) - pd.to_datetime(f["last1"])).dt.days
        known0 = f["last0"].notna()
        dorm0 = known0 & is_dormant(s0, n)
        dorm1 = is_dormant(s1, n)
        f["active_start"] = known0 & ~dorm0
        f["newly_dormant"] = f["active_start"] & dorm1
        f["returned"] = dorm0 & (pd.to_datetime(f["last1"]) > pd.Timestamp(e0))
        f["dormant"] = dorm1
        f["known"] = True
        for dim in dims:
            if dim not in f.columns:
                f[dim] = None
        groups: dict[str, dict[str, dict[str, int]]] = {}
        for dim in dims:
            col = f[dim]
            if col.isna().all():
                continue
            groups[dim] = {str(g): _counts(x) for g, x in f.groupby(col.fillna("Not recorded").astype(str), sort=True)}
        rows, custs = con.execute(f"""SELECT count(*), count(DISTINCT customer_id) FROM canon
                                       WHERE is_activity AND txn_date > DATE '{e0}' AND txn_date <= DATE '{e}'""").fetchone()
        per = round(rows / custs, 3) if custs else None
        points.append({"month": e.strftime("%Y-%m"), "as_of": e.isoformat(), "partial": (e + timedelta(days=1)).day != 1,
                       "txns_per_active_customer": per, "sparse": False,
                       "all": _shown(_counts(f))})
        raw_groups.append(groups)
    # sparse history = the leading run of months before the first month with more than SPARSE_MAX rows per active customer
    k = next((i for i, p in enumerate(points) if (p["txns_per_active_customer"] or 0) > SPARSE_MAX), None)
    for i in range(k or 0):
        points[i]["sparse"] = True
    for p, rg in zip(points, raw_groups):
        p["by"] = {}
        for dim, g in rg.items():
            names = sorted(g)
            shown = {k: _shown(g[k]) for k in names}
            for c in ("newly_dormant", "returned", "dormant"):
                cells = [shown[k][c] for k in names]
                _secondary(cells, [g[k][c] for k in names])
                for k, x in zip(names, cells):
                    shown[k][c] = x
            for k in names:  # a rate is never shown beside a hidden count
                if shown[k]["newly_dormant"]["suppressed"] or shown[k]["active_start"]["suppressed"]:
                    shown[k]["churn_rate"] = None
                if shown[k]["dormant"]["suppressed"] or shown[k]["known"]["suppressed"]:
                    shown[k]["share_dormant"] = None
            p["by"][dim] = shown
    dm = defs["dormancy"]
    return {
        "label": "Monthly churn into dormancy",
        "definition": dm["definition"].format(days=dm["default_days"]),
        "thresholds": {"default_days": int(dm["default_days"]), "by_account_type": dm["by_account_type"],
                       "note": dm["note"], "used_per_customer": bool(th)},
        "headline": "Churn rate: customers who crossed their dormancy threshold during the month, divided by customers "
                    "active at the start of the month.",
        "secondary": "Share currently dormant: customers dormant at the month-end, divided by every customer with any "
                     "activity by then.",
        "coverage_note": ("Months marked sparse hold about one transaction per active customer, so a quiet customer cannot "
                          "be told apart from missing rows; the chart starts after the last sparse month by default."),
        "first_full_month": next((p["month"] for p in points if not p["sparse"]), None),
        "dimensions": sorted({d for rg in raw_groups for d in rg}),
        "attributes_note": "Branch, province, segment and account type are each customer's current attributes.",
        "points": points,
    }


def build_trends(store: Store, defs: dict | None = None) -> dict:
    defs = defs or load_definitions()
    cols = [d for d in (*DIMENSIONS, "account_type") if d != "currency" and store.ds.mapped(d)]
    attrs = None
    if cols and store.ds.customers:
        attrs = store.con.execute(f"SELECT {', '.join(['customer_id', *cols])} FROM read_parquet('{store.customers}')").df()
    dims = (["currency"] if store.ds.mapped("currency") else []) + [c for c in cols if c != "account_type"]
    first = store.con.execute("SELECT min(txn_date) FROM canon WHERE is_activity").fetchone()[0]
    if first is None:
        return {"label": "Monthly churn into dormancy", "points": [], "dimensions": []}
    return compute_trends(store.con, attrs, first, store.data_end, dims, defs)
