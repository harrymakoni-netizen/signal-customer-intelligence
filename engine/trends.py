"""Monthly dormancy trend (outputs/engine/<dataset>/trends.json).

BancABC's definition, used everywhere: "A customer is dormant after 90 days with no customer-initiated transaction."

For every month-end from (first activity + 90 days) to the end of the data (plus the data end itself when it is not a
month-end):
  base            customers with any customer-initiated activity in the 365 days to that date
  dormant         base customers silent for more than 90 days
  dormancy_rate   dormant / base
  newly_dormant   dormant now, and not dormant at the previous point (crossed 90 days since then)
  returned        dormant at the previous point, active since

Split by currency (each customer's main activity currency over the trailing 365 days), branch, province and segment when
the dataset has them. Leak-free: every point uses only transactions on or before its date. Branch, province and segment
are the customer's current attributes (end-of-file positions), so a customer is placed in today's group at every point.

PRIVACY: counts are rounded to the nearest 5 and any cell under 10 customers is "<10" (value null, suppressed true),
with the same secondary suppression as the Management tab. A rate is shown only when its base and its dormant count are
both at least 10.
"""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd

from .features import Store
from .management import MIN_CELL, _secondary, cell

DORMANT_DAYS = 90
WINDOW_DAYS = 365
DEFINITION = "A customer is dormant after 90 days with no customer-initiated transaction."
DIMENSIONS = ("currency", "branch", "province", "segment")
COUNTS = ("base", "dormant", "newly_dormant", "returned")


def month_ends(first: date, last: date) -> list[date]:
    """Month-ends from first + 90 days up to last, then `last` itself if it is not a month-end."""
    out, start = [], first + timedelta(days=DORMANT_DAYS)
    y, m = start.year, start.month
    while True:
        nxt = date(y + (m == 12), m % 12 + 1, 1)
        end = nxt - timedelta(days=1)
        if end > last:
            break
        if end >= start:
            out.append(end)
        y, m = nxt.year, nxt.month
    if last >= start and (not out or out[-1] < last):
        out.append(last)
    return out


def _frame(con, d: date, attrs: pd.DataFrame | None, dims: list[str]) -> pd.DataFrame:
    """One row per base customer at date d: last activity, main currency and the static attributes."""
    f = con.execute(f"""
        WITH act AS (SELECT customer_id, txn_date, currency FROM canon
                     WHERE is_activity AND txn_date <= DATE '{d}' AND txn_date > DATE '{d}' - {WINDOW_DAYS}),
             last AS (SELECT customer_id, max(txn_date) AS last FROM act GROUP BY 1),
             cur AS (SELECT customer_id, currency FROM (
                         SELECT customer_id, currency, row_number() OVER (PARTITION BY customer_id ORDER BY count(*) DESC, currency) AS rk
                         FROM act GROUP BY 1, 2) WHERE rk = 1)
        SELECT l.customer_id, l.last, c.currency FROM last l LEFT JOIN cur c USING (customer_id)""").df()
    f["last"] = pd.to_datetime(f["last"])
    if attrs is not None:
        f = f.merge(attrs, on="customer_id", how="left")
    for dim in dims:
        if dim not in f.columns:
            f[dim] = None
    return f.set_index("customer_id")


def _counts(sub: pd.DataFrame) -> dict[str, int]:
    return {k: int(sub[k].sum()) for k in COUNTS}


def _rate(base: int, dormant: int) -> float | None:
    return None if base < MIN_CELL or dormant < MIN_CELL else round(dormant / base, 4)


def _shown(raw: dict[str, int]) -> dict:
    return {**{k: cell(v) for k, v in raw.items()}, "dormancy_rate": _rate(raw["base"], raw["dormant"])}


def compute_trends(con, attrs: pd.DataFrame | None, first: date, last: date, dims: list[str]) -> dict:
    """`con` has a `canon` view (customer_id, txn_date, currency, is_activity); attrs holds customer_id + static attributes."""
    points, prev, prev_d = [], None, None
    raw_groups: list[dict[str, dict[str, dict[str, int]]]] = []
    for d in month_ends(first, last):
        f = _frame(con, d, attrs, dims)
        silent = (pd.Timestamp(d) - f["last"]).dt.days
        f["base"] = True
        f["dormant"] = silent > DORMANT_DAYS
        if prev is None:
            f["newly_dormant"] = False
            f["returned"] = False
        else:
            ts = pd.Timestamp(prev_d)
            f["newly_dormant"] = f["dormant"] & ((ts - f["last"]).dt.days <= DORMANT_DAYS)
            was = prev.index[prev["dormant"].to_numpy()]
            f["returned"] = f.index.isin(was) & (f["last"] > ts)
        raw_all = _counts(f)
        groups: dict[str, dict[str, dict[str, int]]] = {}
        for dim in dims:
            col = f[dim]
            if col.isna().all():
                continue
            groups[dim] = {str(g): _counts(x) for g, x in f.groupby(col.fillna("Not recorded").astype(str), sort=True)}
        points.append({"as_of": d.isoformat(), "partial": False, "all": _shown(raw_all)})
        raw_groups.append({"all": {"all": raw_all}, **groups})
        prev, prev_d = f, d
    if points and last.isoformat() == points[-1]["as_of"] and (last + timedelta(days=1)).day != 1:
        points[-1]["partial"] = True  # the data ends mid-month: the last point is month-to-date
    # group tables with secondary suppression per point, dimension and count
    for p, rg in zip(points, raw_groups):
        p["by"] = {}
        for dim, g in rg.items():
            if dim == "all":
                continue
            names = sorted(g)
            shown = {n: _shown(g[n]) for n in names}
            for k in ("dormant", "newly_dormant", "returned"):
                cells = [shown[n][k] for n in names]
                _secondary(cells, [g[n][k] for n in names])
                for n, c in zip(names, cells):
                    shown[n][k] = c
                    if c["suppressed"] and k == "dormant":
                        shown[n]["dormancy_rate"] = None
            p["by"][dim] = shown
    return {"label": "Monthly dormancy trend", "definition": DEFINITION, "dormant_after_days": DORMANT_DAYS,
            "base_window_days": WINDOW_DAYS, "dimensions": sorted({d for rg in raw_groups for d in rg if d != "all"}),
            "attributes_note": "Branch, province and segment are each customer's current attributes.",
            "points": points}


def build_trends(store: Store) -> dict:
    cols = [d for d in DIMENSIONS if d != "currency" and store.ds.mapped(d)]
    attrs = None
    if cols and store.ds.customers:
        sel = ", ".join(["customer_id", *cols])
        attrs = store.con.execute(f"SELECT {sel} FROM read_parquet('{store.customers}')").df()
    dims = (["currency"] if store.ds.mapped("currency") else []) + cols
    first = store.con.execute("SELECT min(txn_date) FROM canon WHERE is_activity").fetchone()[0]
    if first is None:
        return {"label": "Monthly dormancy trend", "definition": DEFINITION, "points": [], "dimensions": []}
    return compute_trends(store.con, attrs, first, store.data_end, dims)
