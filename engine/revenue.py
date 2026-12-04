"""Estimated fee revenue, revenue at risk and lost, value tiers, time to churn and alert stages, per scoring date.

Writes outputs/engine/<dataset>/<as_of>/revenue.json and alerts.json. Definitions come from engine/definitions.py
(seeds in config/definitions.json, IT overrides via SIGNAL_DEFINITIONS):

  estimated revenue  fees the tariff table puts on each completed customer transaction in the 365 days to the date, in USD,
                     plus monthly product fees (x12); taxes such as IMTT are never counted. ZiG converts at the dataset's
                     own dated rate unless IT sets one rate.
  actual fees        bank-initiated fee rows in the same window, in USD, shown beside the estimate.
  ARPU               average estimated revenue per active customer (silent for less than their dormancy threshold).
  revenue at risk    a customer's estimated revenue x the share of customers in the same risk band who were still silent
                     90 days later, measured at the most recent earlier scoring date whose 90-day outcome is complete.
  revenue lost       estimated revenue (12 months before going quiet) of customers who crossed their threshold in the
                     last 12 months.
  value tier         top 10%, next 30% and the rest, by estimated revenue among active customers (names in the definitions).
  time to churn      share of similar customers (same risk band and segment) still silent 90 days later; not a
                     per-customer probability.
  alerts             three stages (early warning, at risk, dormant) against each customer's own threshold, an "unusual for them" tag,
                     and "new" when the stage differs from the previous scoring date.
Leak-free: only transactions on or before the date; the band rates use an earlier date whose outcome window has closed.
Group figures follow the Management privacy rules (counts to the nearest 5, cells under 10 suppressed, USD to 1,000).
"""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd

from .decide import risk_band
from .definitions import alert_stage, monthly_rules, threshold_for, unusual, value_tiers
from .features import Store
from .management import MIN_CELL, cell, usd_cell

OUTCOME_DAYS = 90
GROUPS = ("currency", "segment", "branch", "province")


def _q(s: str) -> str:
    return "'" + str(s).replace("'", "''") + "'"


def fixed_rates(defs: dict) -> dict[str, float]:
    """IT's fixed exchange rates (units of each currency per US dollar). A currency without one uses each transaction's
    own dated rate from the data. The older single ZiG setting still counts when ZWG is not in the table."""
    rv = defs["revenue"]
    rates = {c: float(v) for c, v in (rv.get("fx_rates") or {}).items() if v}
    if rv.get("zig_per_usd") and "ZWG" not in rates:
        rates["ZWG"] = float(rv["zig_per_usd"])
    return rates


def fee_sql(store: Store, defs: dict) -> tuple[str, str]:
    """(fee in USD, rule id) SQL expressions for one canon row; the first matching rule wins, like definitions.rule_for."""
    rv = defs["revenue"]
    ccy = "currency" if store.ds.mapped("currency") else "'USD'"
    fx = store.has_fx
    rates = fixed_rates(defs)
    dated = "fx_rate" if fx else "NULL"
    rate = (f"CASE {ccy} " + " ".join(f"WHEN {_q(c)} THEN {v}" for c, v in rates.items()) + f" ELSE {dated} END"
            if rates else dated)
    fee_parts, id_parts = [], []
    for r in defs["tariffs"]["rules"]:
        if r["basis"] != "per_transaction" or r.get("pct") is None or not r["txn_types"]:
            continue
        types = ", ".join(_q(t) for t in r["txn_types"])
        if r["currency"] == "ZWG":
            cond = f"{ccy} = 'ZWG'"
            amt = "abs(amount_native)"
            to_usd = f" / ({rate})"
        else:
            others = rv.get("apply_usd_rules_to_other_currencies") and (fx or bool(rates))
            cond = f"{ccy} = 'USD'" + (f" OR {ccy} NOT IN ('USD', 'ZWG')" if others else "")
            amt = (f"CASE WHEN {ccy} = 'USD' THEN abs(amount_native) ELSE abs(amount_native) / ({rate}) END"
                   if others else "abs(amount_native)")
            to_usd = ""
        fee = f"({amt}) * {float(r['pct'])} / 100.0"
        if r.get("min") is not None:
            fee = f"greatest({fee}, {float(r['min'])})"
        if r.get("max") is not None:
            fee = f"least({fee}, {float(r['max'])})"
        when = f"txn_type IN ({types}) AND ({cond})"
        fee_parts.append(f"WHEN {when} THEN ({fee}){to_usd}")
        id_parts.append(f"WHEN {when} THEN {_q(r['id'])}")
    if not fee_parts:
        return "0.0", "NULL"
    return "CASE " + " ".join(fee_parts) + " ELSE 0.0 END", "CASE " + " ".join(id_parts) + " END"


def _main_currency(store: Store, as_of: date, window: int) -> pd.Series:
    if not store.ds.mapped("currency"):
        return pd.Series(dtype=str)
    df = store.con.execute(f"""
        SELECT customer_id, currency FROM (
            SELECT customer_id, currency, row_number() OVER (PARTITION BY customer_id ORDER BY count(*) DESC, currency) AS rk
            FROM canon WHERE is_activity AND txn_date <= DATE '{as_of}' AND txn_date > DATE '{as_of}' - {window}
            GROUP BY 1, 2) WHERE rk = 1""").df()
    return df.set_index("customer_id")["currency"]


def _band(rec: int, edges: dict) -> str | None:
    return risk_band(int(rec), edges) if rec <= max(edges.values()) else None


def band_rates(prior: pd.DataFrame | None, edges: dict, min_group: int, col: str = "inactive_90") -> tuple[dict, dict]:
    """Share still silent `col` days later (30, 60 or 90), per risk band and per (band, segment), among eligible
    customers at a past date. A group below `min_group` customers is left out (never interpolated)."""
    if prior is None or col not in prior.columns:
        return {}, {}
    e = prior[prior["eligible"] & prior[col].notna()].copy()
    if e.empty:
        return {}, {}
    e["band"] = [_band(r, edges) for r in e["recency"]]
    e["y"] = e[col].astype(int)
    by_band = {b: {"rate": round(float(g["y"].mean()), 4), "n": int(len(g))} for b, g in e.groupby("band") if len(g) >= min_group}
    seg = e["segment"].fillna("Not recorded") if "segment" in e.columns else pd.Series("All", index=e.index)
    by_bs = {f"{b}|{s}": {"rate": round(float(g["y"].mean()), 4), "n": int(len(g))}
             for (b, s), g in e.groupby([e["band"], seg]) if len(g) >= min_group}
    return by_band, by_bs


def _stage_frame(f: pd.DataFrame, defs: dict) -> pd.DataFrame:
    acct = f["account_type"] if "account_type" in f.columns else pd.Series(None, index=f.index)
    th = [threshold_for(a, defs) for a in acct]
    st = [alert_stage(int(r), t, None if pd.isna(o) else float(o), defs) for r, t, o in zip(f["recency"], th, f["overdue_ratio"])]
    return pd.DataFrame({"customer_id": f["customer_id"].to_numpy(), "threshold": th, "stage": st}).set_index("customer_id")


def build_revenue(store: Store, as_of: date, feats: pd.DataFrame, history: list[tuple[date, pd.DataFrame]],
                  defs: dict, edges: dict) -> tuple[dict, dict]:
    rv, window = defs["revenue"], int(defs["revenue"]["window_days"])
    fee, rule_id = fee_sql(store, defs)
    win = f"txn_date > DATE '{as_of}' - {window} AND txn_date <= DATE '{as_of}'"
    usd = store.usd() if store.has_fx else "CASE WHEN currency = 'USD' THEN amount_native END"
    est = store.con.execute(f"""
        SELECT customer_id, sum({fee}) AS est FROM canon WHERE is_activity AND is_completed AND {win} GROUP BY 1""").df()
    rules = store.con.execute(f"""
        SELECT rid, count(*) AS n, sum(f) AS usd FROM (
            SELECT {rule_id} AS rid, {fee} AS f FROM canon WHERE is_activity AND is_completed AND {win})
        WHERE rid IS NOT NULL GROUP BY 1 ORDER BY 1""").fetchall()
    actual = store.con.execute(f"""
        SELECT customer_id, sum(abs({usd})) AS fees FROM canon
        WHERE is_bank_initiated AND is_completed AND {win} GROUP BY 1""").df()

    avg = store.con.execute(f"""
        SELECT avg(abs({usd})) FILTER (WHERE is_bank_initiated), avg(abs({usd})) FILTER (WHERE is_activity)
        FROM canon WHERE is_completed AND {win}""").fetchone()
    fee_avg, act_avg = (avg[0], avg[1]) if avg else (None, None)
    implausible = bool(fee_avg and act_avg and fee_avg >= 0.5 * act_avg)
    fees_note = (f"Fee rows in this data average US${fee_avg:,.0f}, about the same as ordinary transactions (US${act_avg:,.0f}), "
                 "so they do not look like real fees; the estimate uses the tariff table instead." if implausible else
                 "Fees the data records as bank-initiated rows, for comparison with the estimate.")

    f = feats[["customer_id", "recency", "overdue_ratio", "eligible", *[c for c in ("segment", "branch", "province",
              "account_type", "products_held") if c in feats.columns]]].copy()
    f = f.merge(est, on="customer_id", how="left").merge(actual, on="customer_id", how="left")
    f["est"] = f["est"].fillna(0.0)
    f["fees"] = f["fees"].fillna(0.0)
    monthly = [r for r in monthly_rules(defs) if r["currency"] == "USD"]
    if monthly and "products_held" in f.columns:
        for r in monthly:
            want = set(r["products"])
            held = f["products_held"].map(lambda lst: lst is not None and len(want.intersection(list(lst))) > 0)
            f.loc[held, "est"] += 12 * float(r["fixed"])
    st = _stage_frame(f, defs)
    f["threshold"] = st["threshold"].to_numpy()
    f["stage"] = st["stage"].to_numpy()
    f["active"] = f["recency"] < f["threshold"]
    f["currency"] = f["customer_id"].map(_main_currency(store, as_of, window))

    # band rates from the latest earlier date whose outcome window has closed (leak-free), for each horizon
    horizons = [int(h) for h in defs["time_to_churn"]["horizons"]]
    min_group = int(defs["time_to_churn"]["min_group"])
    f["band"] = [(_band(r, edges) if e else None) for r, e in zip(f["recency"], f["eligible"])]
    seg = f["segment"].fillna("Not recorded") if "segment" in f.columns else pd.Series("All", index=f.index)
    prior_dates: dict[int, date | None] = {}
    by_band, prior_date = {}, None
    for h in horizons:
        col, p_date, p_frame = f"inactive_{h}", None, None
        for d, pf in sorted(history, key=lambda x: x[0], reverse=True):
            if d + timedelta(days=h) <= as_of and col in pf.columns and pf[col].notna().any():
                p_date, p_frame = d, pf
                break
        bb, bs = band_rates(p_frame, edges, min_group, col)
        prior_dates[h] = p_date
        f[f"ttc{h}"] = [(bs.get(f"{b}|{s}") or bb.get(b) or {}).get("rate") if b else None for b, s in zip(f["band"], seg)]
        if h == OUTCOME_DAYS:
            by_band, prior_date = bb, p_date
            f["band_rate"] = [bb.get(b, {}).get("rate") if b else None for b in f["band"]]
    f["ttc"] = f[f"ttc{OUTCOME_DAYS}"]
    f["at_risk"] = np.where(f["active"] & f["band_rate"].notna(), f["est"] * f["band_rate"].fillna(0.0), 0.0)

    # revenue lost: crossed the threshold in the last 12 months; revenue estimated over the 12 months before going quiet
    f["last"] = pd.Timestamp(as_of) - pd.to_timedelta(f["recency"], unit="D")
    crossed = f["last"] + pd.to_timedelta(f["threshold"], unit="D")
    lost = f[(~f["active"]) & (crossed > pd.Timestamp(as_of) - pd.Timedelta(days=window)) & (crossed <= pd.Timestamp(as_of))]
    f["lost"] = 0.0
    if len(lost):
        store.con.register("lost_df", lost[["customer_id", "last"]].assign(last=lost["last"].dt.date))
        lr = store.con.execute(f"""
            SELECT c.customer_id, sum({fee.replace('amount_native', 'c.amount_native').replace('txn_type', 'c.txn_type')
                                        .replace('currency', 'c.currency').replace('fx_rate', 'c.fx_rate')}) AS lost
            FROM canon c JOIN lost_df l USING (customer_id)
            WHERE c.is_activity AND c.is_completed AND c.txn_date > l.last - {window} AND c.txn_date <= l.last
            GROUP BY 1""").df()
        store.con.unregister("lost_df")
        f = f.merge(lr, on="customer_id", how="left", suffixes=("", "_x"))
        f["lost"] = f["lost_x"].fillna(0.0)
        f = f.drop(columns=["lost_x"])
    f["is_lost"] = f["customer_id"].isin(set(lost["customer_id"]))

    act = f[f["active"]]
    tiers = value_tiers(act.set_index("customer_id")["est"], defs)
    f["tier"] = f["customer_id"].map(tiers)

    def agg(x: pd.DataFrame) -> dict:
        a = x[x["active"]]
        n_act, n_lost = len(a), int(x["is_lost"].sum())
        return {"active_customers": cell(n_act),
                "estimated_revenue_usd": usd_cell(float(a["est"].sum()), n_act),
                "actual_fees_usd": usd_cell(float(a["fees"].sum()), n_act),
                "arpu_usd": round(float(a["est"].mean()), 2) if n_act >= MIN_CELL else None,
                "revenue_at_risk_usd": usd_cell(float(a["at_risk"].sum()), n_act),
                "lost_customers": cell(n_lost),
                "revenue_lost_usd": usd_cell(float(x.loc[x["is_lost"], "lost"].sum()), n_lost)}

    by = {}
    for g in GROUPS:
        if g in f.columns and f[g].notna().any():
            by[g] = {str(k): agg(x) for k, x in f.groupby(f[g].fillna("Not recorded").astype(str), sort=True)}
    keep = f[f["active"] | f["is_lost"]].sort_values("customer_id")
    r2 = lambda s: [None if pd.isna(v) else round(float(v), 2) for v in s]
    revenue = {
        "label": rv["label"], "as_of": str(as_of), "window_days": window,
        "zig_rate": (f"{fixed_rates(defs)['ZWG']:g} ZiG per USD" if "ZWG" in fixed_rates(defs)
                     else "each transaction's own dated rate"),
        "fx_rates": fixed_rates(defs) or "each transaction's own dated rate",
        "outcome_date_for_band_rates": None if prior_date is None else str(prior_date),
        "time_to_churn_dates": {str(h): (None if d is None else str(d)) for h, d in prior_dates.items()},
        "actual_fees_plausible": not implausible, "actual_fees_note": fees_note,
        "totals": agg(f),
        "band_rates": by_band,
        "tiers": {t: cell(int((tiers == t).sum())) for t in [c["name"] for c in defs["tiers"]["cuts"]] + [defs["tiers"]["rest"]]},
        "tariff_rules_applied": [{"id": r, "transactions": int(n), "estimated_usd": round(float(u or 0), 2)} for r, n, u in rules],
        "by": by,
        "customers": {
            "pids": keep["customer_id"].tolist(),
            "estimated_revenue_usd": r2(keep["est"]),
            "actual_fees_usd": r2(keep["fees"]),
            "tier": [None if pd.isna(t) else t for t in keep["tier"]],
            "revenue_at_risk_usd": r2(keep["at_risk"]),
            "revenue_lost_usd": r2(np.where(keep["is_lost"], keep["lost"], np.nan)),
            "threshold_days": [int(t) for t in keep["threshold"]],
            "time_to_churn_share": [None if pd.isna(v) else round(float(v), 4) for v in keep["ttc"]],
            **{f"time_to_churn_{h}": [None if pd.isna(v) else round(float(v), 4) for v in keep[f"ttc{h}"]]
               for h in horizons if h != OUTCOME_DAYS},
            "risk_band": [None if b is None or (isinstance(b, float) and pd.isna(b)) else b for b in keep["band"]],
        },
    }

    # alerts, with "new" against the previous scoring date
    prev = sorted([h for h in history if h[0] < as_of], key=lambda x: x[0])
    prev_date, prev_stage = (prev[-1][0], _stage_frame(prev[-1][1], defs)["stage"]) if prev else (None, pd.Series(dtype=object))
    a = f[f["stage"].notna()].copy()
    a["days_to_dormancy"] = (a["threshold"] - a["recency"]).clip(lower=0)
    a["unusual"] = [unusual(None if pd.isna(o) else float(o), defs) for o in a["overdue_ratio"]]
    a["new"] = [s != prev_stage.get(c) for c, s in zip(a["customer_id"], a["stage"])]
    early, risk, dormant = defs["alerts"]["stages"]
    order = {risk: 0, early: 1, dormant: 2}
    a = a.sort_values(by=["stage", "days_to_dormancy", "est"], key=lambda s: s.map(order) if s.name == "stage" else s,
                      ascending=[True, True, False])
    # Keep alert order. Monthly risk is defined for active customers with a historical band rate.
    crossed_this_month = (crossed >= pd.Timestamp(as_of.replace(day=1))) & (crossed <= pd.Timestamp(as_of))
    a["monthly_revenue_at_risk_usd"] = (a["at_risk"] / 12).where(a["active"] & a["band_rate"].notna())
    alerts = {
        "as_of": str(as_of), "previous_date": None if prev_date is None else str(prev_date),
        "stages": {s: cell(int((a["stage"] == s).sum())) for s in defs["alerts"]["stages"]},
        "new": cell(int(a["new"].sum())),
        "explain": defs["alerts"]["explain"],
        "quiet_this_month_pids": sorted(f.loc[crossed_this_month, "customer_id"]),
        "list": {
            "pids": a["customer_id"].tolist(), "stage": a["stage"].tolist(),
            "days_silent": [int(x) for x in a["recency"]], "threshold_days": [int(x) for x in a["threshold"]],
            "days_to_dormancy": [int(x) for x in a["days_to_dormancy"]], "unusual": [bool(x) for x in a["unusual"]],
            "new": [bool(x) for x in a["new"]], "tier": [None if pd.isna(t) else t for t in a["tier"]],
            "estimated_revenue_usd": r2(a["est"]), "revenue_at_risk_usd": r2(a["at_risk"]),
            "monthly_revenue_at_risk_usd": r2(a["monthly_revenue_at_risk_usd"]),
        },
    }
    return revenue, alerts
