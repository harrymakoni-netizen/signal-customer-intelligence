"""Customer profile facts at a scoring date (feedback 3): channels, products held, and possible reasons for going quiet.

Everything comes from data on or before the scoring date. These are facts for staff; they explain and never change
the action (that is engine/decide.py). Settings come from config/definitions.json "profile"; channel names are
dataset values from that file, never literals here.

profiles.json, column-wise and compact:
  channels         the dataset's channel names (indexes below refer to this list)
  highlight        index of the channel the bank wants to see used (e.g. internet banking), or null
  products         product names (indexes below)
  byPid[pid] = [recent, before, products, reasons]
    recent, before  channel indexes used in the last recent_days / in the before_days window before that
    products        product indexes held
    reasons         list of [code, ...args], most important first:
                    ["issue", type, date]        unresolved complaint or service issue (decide.py rule 6 window)
                    ["kyc", status]              KYC does not pass
                    ["status", status]           account status does not pass
                    ["channel", index, date]     a main channel stopped: last used on date
                    ["recurring", days]          a recurring payment is overdue while other activity continues
                    ["fees", points]             fees and taxes rose by this many points of 90-day activity
                    ["balance", percent]         sustained balance drawdown over 90 days
"""

from __future__ import annotations

from datetime import date

import pandas as pd

from .decide import Context, Decision, _f
from .features import Store
from .modules import BALANCE_MIN_CONSISTENCY, balance_consistency, balance_trend, fee_tax


def build_profiles(store: Store, as_of: date, feats: pd.DataFrame, decisions: list[Decision], ctx: Context,
                   defs: dict) -> dict:
    pc = defs["profile"]
    recent_d, before_d = int(pc["recent_days"]), int(pc["before_days"])
    pids = [d.pid for d in decisions]
    by = feats.set_index("customer_id")

    channels: list[str] = []
    use: dict[str, dict[str, dict]] = {}
    if store.ds.mapped("channel"):
        df = store.con.execute(f"""
            SELECT customer_id, channel,
                   count(*) FILTER (WHERE txn_date > DATE '{as_of}' - {recent_d}) AS n_recent,
                   count(*) FILTER (WHERE txn_date <= DATE '{as_of}' - {recent_d}) AS n_before,
                   CAST(max(txn_date) AS VARCHAR) AS last
            FROM canon
            WHERE is_activity AND is_completed AND channel IS NOT NULL
              AND txn_date <= DATE '{as_of}' AND txn_date > DATE '{as_of}' - {recent_d + before_d}
            GROUP BY 1, 2""").df()
        channels = sorted(df["channel"].unique().tolist())
        for r in df.itertuples():
            use.setdefault(r.customer_id, {})[r.channel] = {"recent": int(r.n_recent), "before": int(r.n_before),
                                                            "last": r.last}
    cidx = {c: i for i, c in enumerate(channels)}
    highlight = pc.get("highlight_channel")

    fees: dict[str, float] = {}
    if store.ds.mapped("fee_for_txn_id") or store.ds.mapped("tax_amount"):
        ft = fee_tax(store, as_of)
        rise = float(pc["fee_rise_points"]) / 100
        fees = {r.customer_id: r.trend for r in ft.itertuples() if not pd.isna(r.trend) and r.trend >= rise}
    drawdown: dict[str, float] = {}
    if store.ds.mapped("balance_after"):
        bc = balance_consistency(store)
        if bc is not None and bc[0] / bc[1] >= BALANCE_MIN_CONSISTENCY:
            bt = balance_trend(store, as_of)
            drawdown = {r.customer_id: r.trend_90 for r in bt[bt["drawdown"]].itertuples()}

    products: list[str] = []
    pidx: dict[str, int] = {}
    out: dict[str, list] = {}
    share_min, stop_min = float(pc["main_channel_share"]), int(pc["stopped_min_events"])
    for pid in pids:
        f = by.loc[pid]
        u = use.get(pid, {})
        recent = sorted(cidx[c] for c, v in u.items() if v["recent"] > 0)
        before = sorted(cidx[c] for c, v in u.items() if v["before"] > 0)
        held = []
        raw = f.get("products_held")
        for p in ([] if raw is None or isinstance(raw, (float, str)) else list(raw)):
            if p not in pidx:
                pidx[p] = len(products)
                products.append(p)
            held.append(pidx[p])

        reasons: list[list] = []
        issue = ctx.open_issues.get(pid)
        if issue:
            reasons.append(["issue", issue[0], issue[1]])
        if _f(f.get("kyc_status")) is not None and _f(f.get("kyc_pass")) is not None and not bool(f["kyc_pass"]):
            reasons.append(["kyc", str(f["kyc_status"])])
        if _f(f.get("customer_status")) is not None and _f(f.get("status_pass")) is not None and not bool(f["status_pass"]):
            reasons.append(["status", str(f["customer_status"])])
        total_before = sum(v["before"] for v in u.values())
        for c, v in sorted(u.items(), key=lambda kv: -kv[1]["before"]):
            if v["recent"] == 0 and v["before"] >= stop_min and total_before and v["before"] / total_before >= share_min:
                reasons.append(["channel", cidx[c], v["last"]])
        if bool(f.get("recurring_missed", False)) and _f(f.get("recurring_days_overdue")) is not None:
            reasons.append(["recurring", int(f["recurring_days_overdue"])])
        if pid in fees:
            reasons.append(["fees", round(float(fees[pid]) * 100, 2)])
        if pid in drawdown:
            reasons.append(["balance", round(float(drawdown[pid]) * 100)])
        out[pid] = [recent, before, held, reasons]

    return {
        "as_of": str(as_of),
        "note": pc["note"],
        "recent_days": recent_d,
        "before_days": before_d,
        "channels": channels,
        "digital": [cidx[c] for c in pc.get("digital_channels", []) if c in cidx],
        "highlight": cidx.get(highlight) if highlight else None,
        "products": products,
        "columns": ["recent", "before", "products", "reasons"],
        "byPid": out,
    }
