"""Customer profile facts at a scoring date (feedback 3): channels, products held, and possible reasons for going quiet.

Everything comes from data on or before the scoring date. These are facts for staff; they explain and never change
the action (that is engine/decide.py). Settings come from config/definitions.json "profile"; channel names are
dataset values from that file, never literals here.

profiles.json, column-wise and compact:
  channels         the dataset's channel names (indexes below refer to this list)
  highlight        index of the channel the bank wants to see used (e.g. internet banking), or null
  products         product names (indexes below)
  byPid[pid] = [recent, before, products, reasons, next_step]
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
                    ["slowing", before, recent]  fewer transactions in the 90 days before going quiet than the 90 before
                    ["sudden", before, recent]   steady activity right up to the last transaction, then a sudden stop
                    ["big_last", date, times]    the last transaction was much larger than their usual amount
    next_step       one concrete next step that follows the engine's action, as [code, ...args]:
                    ["resolve_issue", type] · ["update_kyc", status] · ["fix_status", status] ·
                    ["checkin_channel", channel index, date] · ["checkin_payment"] · ["checkin_digital", channel index] ·
                    ["visit"] · ["checkin"] · ["propose", product] · ["control_check"] · ["welcome"] ·
                    ["wait_evidence"] · ["none"]
                    It never suggests an offer unless the action is Sell (and then only for approval).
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

    pattern = _activity_pattern(store, as_of, pc)

    products: list[str] = []
    pidx: dict[str, int] = {}
    out: dict[str, list] = {}
    share_min, stop_min = float(pc["main_channel_share"]), int(pc["stopped_min_events"])
    dec = {d.pid: d for d in decisions}
    hl_idx = cidx.get(highlight) if highlight else None
    digital = [cidx[c] for c in pc.get("digital_channels", []) if c in cidx]
    high_tiers = set(store.cfg.get("sell_tiers", []))  # the valuable tiers within a segment (engine/config.yaml)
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
        for c, v in sorted(u.items(), key=lambda kv: (-kv[1]["before"], kv[0])):
            if v["recent"] == 0 and v["before"] >= stop_min and total_before and v["before"] / total_before >= share_min:
                reasons.append(["channel", cidx[c], v["last"]])
        if bool(f.get("recurring_missed", False)) and _f(f.get("recurring_days_overdue")) is not None:
            reasons.append(["recurring", int(f["recurring_days_overdue"])])
        if pid in fees:
            reasons.append(["fees", round(float(fees[pid]) * 100, 2)])
        if pid in drawdown:
            reasons.append(["balance", round(float(drawdown[pid]) * 100)])
        reasons.extend(pattern.get(pid, []))
        out[pid] = [recent, before, held, reasons, _next_step(dec[pid], reasons, recent, hl_idx, digital, high_tiers)]

    return {
        "as_of": str(as_of),
        "note": pc["note"],
        "recent_days": recent_d,
        "before_days": before_d,
        "channels": channels,
        "digital": [cidx[c] for c in pc.get("digital_channels", []) if c in cidx],
        "highlight": cidx.get(highlight) if highlight else None,
        "products": products,
        "columns": ["recent", "before", "products", "reasons", "next_step"],
        "byPid": out,
    }


def _activity_pattern(store: Store, as_of: date, pc: dict) -> dict[str, list[list]]:
    """How a customer's activity ended, from their own transactions up to the scoring date (facts, never a cause):
    slowing down before the last transaction, a sudden stop after steady use, or a last transaction much larger than
    their usual amount. Only for customers silent at least `pattern_min_silent_days`."""
    min_before, slow, steady = int(pc["pattern_min_before"]), float(pc["slowing_ratio"]), float(pc["steady_ratio"])
    big, quiet = float(pc["big_last_ratio"]), int(pc["pattern_min_silent_days"])
    usd = store.usd() if store.has_fx else "NULL::DOUBLE"
    df = store.con.execute(f"""
        WITH ev AS (SELECT customer_id, txn_date AS d, txn_seq, abs({usd}) AS usd FROM canon
                    WHERE is_activity AND is_completed AND txn_date <= DATE '{as_of}'),
             l AS (SELECT customer_id, max(d) AS last FROM ev GROUP BY 1
                   HAVING date_diff('day', max(d), DATE '{as_of}') >= {quiet})
        SELECT e.customer_id, CAST(l.last AS VARCHAR) AS last,
               count(*) FILTER (WHERE e.d > l.last - 90) AS n_recent,
               count(*) FILTER (WHERE e.d <= l.last - 90 AND e.d > l.last - 180) AS n_before,
               median(e.usd) FILTER (WHERE e.d < l.last AND e.d > l.last - 365) AS med,
               arg_max(e.usd, e.txn_seq) AS last_usd
        FROM ev e JOIN l USING (customer_id) GROUP BY 1, 2""").df()
    out: dict[str, list[list]] = {}
    for r in df.itertuples():
        found: list[list] = []
        nb, nr = int(r.n_before), int(r.n_recent)
        if nb >= min_before and nr <= slow * nb:
            found.append(["slowing", nb, nr])
        elif nb >= min_before and nr >= steady * nb:
            found.append(["sudden", nb, nr])
        if not pd.isna(r.med) and r.med and not pd.isna(r.last_usd) and r.last_usd >= big * r.med:
            found.append(["big_last", r.last, round(float(r.last_usd / r.med), 1)])
        if found:
            out[r.customer_id] = found
    return out


def _next_step(d: Decision, reasons: list[list], recent: list[int], highlight: int | None, digital: list[int],
               high_tiers: set[str]) -> list:
    """The concrete next step for staff. It follows the action; it never changes it and never adds an offer."""
    first = {r[0]: r for r in reversed(reasons)}  # the first reason of each kind
    if d.rule_id == "SVC_OPEN_ISSUE" and "issue" in first:
        return ["resolve_issue", first["issue"][1]]
    if d.action == "Service first":
        if "kyc" in first:
            return ["update_kyc", first["kyc"][1]]
        if "status" in first:
            return ["fix_status", first["status"][1]]
        return ["checkin"]
    if d.action == "Sell":
        return ["propose", d.suggested_product]
    if d.action == "Investigate":
        return ["control_check"]
    if d.action == "Help":
        if "channel" in first:
            return ["checkin_channel", first["channel"][1], first["channel"][2]]
        if "recurring" in first:
            return ["checkin_payment"]
        no_digital = bool(digital) and not any(i in recent for i in digital)
        if no_digital and d.value.tier_segment in high_tiers:
            return ["visit"]
        if highlight is not None and no_digital:
            return ["checkin_digital", highlight]
        return ["checkin"]
    if d.rule_id == "ONBOARDING_CHECKIN":
        return ["welcome"]
    if d.rule_id == "WAIT_EVIDENCE":
        return ["wait_evidence"]
    return ["none"]

