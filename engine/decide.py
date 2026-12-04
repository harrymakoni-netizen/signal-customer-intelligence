"""The decision engine: the ONE place every decision rule lives.

The dashboard, the HTTP endpoints and exports all consume what this module produces; no rule logic
exists anywhere else. Thresholds come from engine/config.yaml (overridable per
dataset); dataset codes (KYC/status pass values, credit products, segment
restrictions, credit-blocking risk ratings) come from the dataset yaml's value_maps.

Rules, first match wins:
  1 WAIT_EVIDENCE  evidence Insufficient                                    -> Wait
  2 HELP_GAP       risk band in help_risk_bands and gap_excess >= min            -> Help   (experimental)
  3 Sell candidate risk band in sell_risk_bands, tier in sell_tiers, n_products <= max, evidence not Insufficient
    a SVC_KYC      KYC or account status does not pass                      -> Service first
    b SELL_GAP     first product in pref[segment] not held and allowed      -> Sell   (experimental)
                   (none allowed: fall through)
  4 WAIT_DEFAULT                                                            -> Wait
  5 INVESTIGATE_RESTRICTED_ACTIVE  (experimental; a data-control check, not a prediction)
                   a decision that would otherwise be Wait, account status in the dataset's restricted
                   codes and customer-initiated activity within investigate_recent_days -> Investigate
                   It never takes customers from Help, Service first or Sell.
Help customers with a restricted status keep Help and get a failed "account_restriction" gate (caution only).
  6 SVC_OPEN_ISSUE (only when the dataset has a service-issues file) an unresolved complaint or service issue
                   dated within service_open_days before the scoring date turns Help or Sell into Service first:
                   resolve it first, no product offer. Every decision then carries an "open_service_issue" gate.
"""

from __future__ import annotations

from collections import Counter
from datetime import date
from typing import Literal

import numpy as np
import pandas as pd
from pydantic import BaseModel

from . import __version__
from .features import Store, build_features
from .ingest import capabilities

Action = Literal["Help", "Service first", "Sell", "Investigate", "Wait"]
ACTION_ORDER: list[str] = ["Help", "Service first", "Sell", "Investigate", "Wait"]
INVESTIGATE_NOTE = "INVESTIGATE_RESTRICTED_ACTIVE (experimental data-control check): restricted account with recent customer activity"


class Gate(BaseModel):
    name: str
    passed: bool | None  # None = not assessable (input data missing)
    detail: str


class Value(BaseModel):
    usd_value_90: float | None
    raw_value_90: float
    tier_segment: str | None
    consistency: str
    n_products: int | None


class Decision(BaseModel):
    pid: str
    action: Action
    reason: str
    rule_id: str
    suggested_product: str | None = None
    gates: list[Gate]
    evidence: Literal["Adequate", "Limited", "Insufficient"]
    risk_band: str
    early_warning: bool
    value: Value
    experimental: list[str]
    what_would_change: list[str] = []  # J3: rule-derived counterfactuals (filled by decide_all(explain=True))


class Context(BaseModel):
    """Everything decide() needs besides the row; computed once per scoring date."""

    as_of: date
    cfg: dict
    value_maps: dict
    caps: dict
    pref: dict[str, list[str]]  # segment -> products ordered by frequency (desc), then name
    engine_version: str = __version__
    service_known: bool = False  # the dataset has a service-issues file
    open_issues: dict[str, list[str]] = {}  # pid -> [type, date] of the latest unresolved issue in the window


def risk_band(recency: int, edges: dict[str, int]) -> str:
    """Bands from config, by ascending upper bound (inclusive)."""
    for band, upper in sorted(edges.items(), key=lambda kv: kv[1]):
        if recency <= upper:
            return band
    raise ValueError(f"recency {recency} is outside the eligible range")


def risk_order(edges: dict[str, int]) -> list[str]:
    """Worklist order: most silent band first."""
    return [b for b, _ in sorted(edges.items(), key=lambda kv: -kv[1])]


def product_preferences(feats: pd.DataFrame) -> dict[str, list[str]]:
    """Per segment, among ELIGIBLE customers holding 3+ products: products by frequency, ties alphabetical."""
    if "products_held" not in feats.columns:
        return {}
    out: dict[str, list[str]] = {}
    e = feats[feats["eligible"] & (feats["n_products"] >= 3)]
    for seg, g in e.groupby(e["segment"].fillna("")):
        c = Counter(p for lst in g["products_held"] for p in lst)
        out[seg] = [p for p, _ in sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))]
    return out


def make_context(feats: pd.DataFrame, store: Store, as_of: date) -> Context:
    from .modules import onboarding_status

    caps = capabilities(store.ds)
    onb = onboarding_status(feats, as_of, store.ds.mapped("onboarding_date"))
    caps["onboarding_module"] = {"enabled": onb["enabled"], "detail": onb["detail"]}
    known, open_issues = open_service_issues(store, as_of, int(store.cfg.get("service_open_days", 180)))
    return Context(as_of=as_of, cfg=store.cfg, value_maps=store.ds.value_maps.model_dump(),
                   caps=caps, pref=product_preferences(feats), service_known=known, open_issues=open_issues)


def open_service_issues(store: Store, as_of: date, days: int) -> tuple[bool, dict[str, list[str]]]:
    """Latest unresolved service issue per customer dated in (as_of - days, as_of]. Nothing after as_of is used;
    the file records only each issue's current status, so an issue resolved later still counts as resolved."""
    p = store.dir / "service_events.parquet"
    if not p.exists():
        return False, {}
    df = store.con.execute(
        f"""SELECT customer_id, arg_max(event_type, event_date) AS t, CAST(max(event_date) AS VARCHAR) AS d
            FROM read_parquet('{p}')
            WHERE resolved = FALSE AND event_date <= DATE '{as_of}' AND event_date > DATE '{as_of}' - INTERVAL {days} DAY
            GROUP BY 1""").df()
    return True, {r.customer_id: [str(r.t), str(r.d)] for r in df.itertuples()}


def _f(v):
    return None if v is None or (isinstance(v, float) and pd.isna(v)) or v is pd.NA else v


def _modules(d: Decision, row: dict, ctx: Context) -> Decision:
    """Stage I rules (switched on by data): I2 onboarding check-in, I3 recurring payment missed."""
    mcfg = ctx.cfg.get("modules", {})
    if d.rule_id == "WAIT_EVIDENCE" and ctx.caps.get("onboarding_module", {}).get("enabled"):
        od = _f(row.get("onboarding_date"))
        if od is not None:
            age = (ctx.as_of - pd.Timestamp(od).date()).days
            if 0 <= age <= mcfg.get("onboarding_days", 180):
                d = d.model_copy(update=dict(
                    rule_id="ONBOARDING_CHECKIN", experimental=["onboarding_module"],
                    reason=f"Onboarding check-in: joined {age} days ago, too little history to judge "
                           f"({int(row['n_total'])} events)"))
    if row.get("recurring_missed") in (True, 1):
        detail = f"a recurring payment is {int(row.get('recurring_days_overdue') or 0)} days overdue while other activity continues"
        if d.action == "Help":
            d.gates.append(Gate(name="recurring_payment", passed=False, detail=detail))
        elif mcfg.get("recurring_help_rule") and d.action == "Wait" and d.evidence != "Insufficient":
            d.gates.append(Gate(name="recurring_payment", passed=False, detail=detail))
            d = d.model_copy(update=dict(action="Help", rule_id="HELP_RECURRING_STOPPED",
                                         experimental=["recurring_payment_rule"],
                                         reason=f"Recurring payment stopped: {detail}"))
    return d


def _long_date(iso: str) -> str:
    d = date.fromisoformat(iso[:10])
    return f"{d.day} {d:%B %Y}"


def _service(d: Decision, row: dict, ctx: Context) -> Decision:
    """Rule 6: an open complaint or service issue comes before any check-in call or product offer."""
    if not ctx.service_known:
        return d
    issue = ctx.open_issues.get(d.pid)
    days = int(ctx.cfg.get("service_open_days", 180))
    detail = (f"unresolved {issue[0]} since {_long_date(issue[1])}" if issue
              else f"no unresolved service issue in the last {days} days")
    # right after the core gates, so every row keeps the same gate order (module gates follow)
    at = next((i + 1 for i, g in enumerate(d.gates) if g.name == "product_available"), len(d.gates))
    d.gates.insert(at, Gate(name="open_service_issue", passed=issue is None, detail=detail))
    if issue is None or d.action not in ("Help", "Sell"):
        return d
    since = _long_date(issue[1])
    if d.action == "Help":
        med = _f(row.get("med_gap"))
        why = f"silent {int(row['recency'])} days vs usual {med:.0f} days" if med is not None else "gone quiet"
        reason = f"Unresolved {issue[0]} since {since}: resolve it first, then check in ({why}). No product offer."
    else:
        reason = f"Unresolved {issue[0]} since {since}: resolve it first; no product offer yet."
    return d.model_copy(update=dict(action="Service first", rule_id="SVC_OPEN_ISSUE", suggested_product=None,
                                    experimental=["service_issue_rule"], reason=reason))


def decide(row: dict, ctx: Context) -> Decision:
    d = _service(_modules(_decide_core(row, ctx), row, ctx), row, ctx)
    vm, caps, cfg = ctx.value_maps, ctx.caps, ctx.cfg
    status = _f(row.get("customer_status"))
    restricted = status is not None and status in vm.get("restricted", [])
    if not restricted:
        return d
    rec, days = int(row["recency"]), cfg["investigate_recent_days"]
    if d.action == "Help":
        d.gates.append(Gate(name="account_restriction", passed=False,
                            detail=f"status {status}: Check restriction scope before contact"))
        return d
    if d.action == "Wait" and caps["investigate_rule"]["enabled"] and rec <= days:
        d.gates.append(Gate(name="account_restriction", passed=False, detail=f"status {status}"))
        d.gates.append(Gate(name="investigate_recent_activity", passed=True,
                            detail=f"customer-initiated activity {rec} days ago (≤ {days} needed)"))
        return d.model_copy(update=dict(
            action="Investigate", rule_id="INVESTIGATE_RESTRICTED_ACTIVE", suggested_product=None,
            experimental=["investigate_restricted_active"],
            reason=f"{status} account with customer activity {rec} days ago: "
                   "verify the restriction's scope and enforcement"))
    return d


def _decide_core(row: dict, ctx: Context) -> Decision:
    cfg, vm, caps = ctx.cfg, ctx.value_maps, ctx.caps
    rec, med, gx = int(row["recency"]), _f(row.get("med_gap")), float(row["gap_excess"])
    band = risk_band(rec, cfg["risk_band_edges"])
    evidence = row["evidence"]
    tier = _f(row.get("tier_segment"))
    has_products = caps["product_gap_rule"]["enabled"]
    n_products = int(row["n_products"]) if has_products and _f(row.get("n_products")) is not None else None
    held = list(row["products_held"]) if has_products and _f(row.get("products_held")) is not None else []
    segment = _f(row.get("segment"))
    kyc, status = _f(row.get("kyc_status")), _f(row.get("customer_status"))
    kyc_pass, status_pass = _f(row.get("kyc_pass")), _f(row.get("status_pass"))
    blocked = _f(row.get("credit_blocked"))
    help_min, max_p = cfg["help_gap_excess_min"], cfg["sell_max_products"]
    ew = cfg["early_warning"]

    gates: list[Gate] = []

    def gate(name: str, passed: bool | None, detail: str) -> bool | None:
        gates.append(Gate(name=name, passed=passed, detail=detail))
        return passed

    g_evidence = gate("evidence", evidence != "Insufficient",
                      f"{evidence}: {int(row['n_total'])} events over {int(row['span'])} days")
    hb, sb = cfg["help_risk_bands"], cfg["sell_risk_bands"]
    g_help_band = gate("help_risk_band", band in hb, f"risk band {band} ({' or '.join(hb)} needed)")
    g_help_gap = gate("help_gap_excess", gx >= help_min, f"gap excess {gx:.2f} (≥ {help_min} needed)")
    g_sell_band = gate("sell_risk_band", band in sb, f"risk band {band} ({' or '.join(sb)} needed)")
    g_tier = gate("sell_tier", tier in cfg["sell_tiers"], f"tier within segment: {tier or 'none'}")
    if has_products:
        g_products = gate("sell_products", n_products is not None and n_products <= max_p,
                          f"{n_products} products held (≤ {max_p} needed)")
    else:
        g_products = gate("sell_products", None, caps["product_gap_rule"]["detail"])
    kyc_detail = f"KYC {kyc}" if kyc is not None else "KYC not assessable (no kyc_status)"
    status_detail = f"status {status}" if status is not None else "status not assessable (no customer_status)"
    g_kyc = gate("kyc_ok", kyc_pass if kyc is not None else None, kyc_detail)
    g_status = gate("status_ok", status_pass if status is not None else None, status_detail)

    # product availability (evaluated for every row so the trace is complete)
    suggestion, skipped = None, []
    if has_products:
        for p in ctx.pref.get(segment or "", []):
            if p in held:
                continue
            if p in vm["credit_products"] and blocked is not False:  # blocked, or not assessable
                skipped.append(f"{p} (credit, risk {row.get('risk_rating') or 'not assessable'})")
                continue
            only = vm["segment_restricted_products"].get(p)
            if only is not None and segment != only:
                skipped.append(f"{p} ({only} only)")
                continue
            suggestion = p
            break
        detail = f"suggest {suggestion}" if suggestion else "no allowed product outside current holdings"
        if skipped:
            detail += "; skipped " + ", ".join(skipped)
        g_avail = gate("product_available", suggestion is not None, detail)
    else:
        g_avail = gate("product_available", None, caps["product_gap_rule"]["detail"])

    early = rec <= ew["max_recency"] and float(row["overdue_ratio"]) >= ew["min_overdue_ratio"]
    value = Value(usd_value_90=_f(row.get("usd_value_90")), raw_value_90=float(row["raw_value_90"]),
                  tier_segment=tier, consistency=row["consistency"], n_products=n_products)
    base = dict(pid=row["customer_id"], gates=gates, evidence=evidence, risk_band=band, early_warning=early, value=value)

    if not g_evidence:
        return Decision(**base, action="Wait", rule_id="WAIT_EVIDENCE", experimental=[],
                        reason=f"Insufficient evidence: {int(row['n_total'])} events over {int(row['span'])} days")
    if g_help_band and g_help_gap:
        return Decision(**base, action="Help", rule_id="HELP_GAP", experimental=["help_gap_heuristic"],
                        reason=f"Silent {rec} days vs usual {med:.0f} days")
    if g_sell_band and g_tier and g_products and g_evidence:
        checks = [g for g in (g_kyc, g_status) if g is not None]
        if g_kyc is None and g_status is None:
            return Decision(**base, action="Wait", rule_id="WAIT_DEFAULT", experimental=[],
                            reason="No offer: account checks not assessable (no KYC or status data)")
        if not all(checks):
            return Decision(**base, action="Service first", rule_id="SVC_KYC", experimental=["product_gap_rule"],
                            reason=f"Service first: KYC {kyc if kyc is not None else 'not assessable'}, status "
                                   f"{status if status is not None else 'not assessable'}: resolve before any offer")
        if g_avail:
            return Decision(**base, action="Sell", rule_id="SELL_GAP", suggested_product=suggestion,
                            experimental=["product_gap_rule"], reason=f"Product review: {suggestion}")
    return Decision(**base, action="Wait", rule_id="WAIT_DEFAULT", experimental=[],
                    reason="Normal activity or no justified intervention")


# ------------------------------------------------------------------ J3: what would change this decision


def silence_features(rec: int, med, iqr, floor: float) -> dict:
    """recency-dependent features for a customer silent `rec` days (same formulas as features._derive)."""
    m = rec if med is None else med
    den = max(0.0 if iqr is None else iqr, floor)
    return {"recency": rec, "gap_excess": max(rec - m, 0) / den, "overdue_ratio": rec / max(m, floor)}


def counterfactuals(row: dict, ctx: Context, base: Decision | None = None) -> list[dict]:
    """The smallest change in each driver that changes the action, each verified by re-running decide().

    Drivers: more silence (recency grows; gap excess and overdue ratio follow), KYC passing, account status
    passing (e.g. a restriction lifted), more history (evidence), and the credit block. Returns dicts with the
    changed inputs (`change`), the new action and a sentence; nothing is reported that decide() does not confirm.
    """
    base = base or decide(row, ctx)
    cfg, vm = ctx.cfg, ctx.value_maps
    out: list[dict] = []

    def run(change: dict) -> Decision:
        return decide({**row, **change}, ctx)

    rec, horizon = int(row["recency"]), cfg["horizon_days"]
    med, iqr = _f(row.get("med_gap")), _f(row.get("iqr_gap"))
    floor = float(_f(row.get("floor")) or max(1.0, 0.25 * (med or 0)))
    cands = {u + 1 - rec for u in cfg["risk_band_edges"].values() if u >= rec}
    if med is not None:
        cands.add(int(np.ceil(med + cfg["help_gap_excess_min"] * max(iqr or 0.0, floor) - rec)))
    cands.add(cfg["investigate_recent_days"] + 1 - rec)
    for d in sorted(c for c in cands if 1 <= c < horizon - rec):
        ch = silence_features(rec + d, med, iqr, floor)
        new = run(ch)
        if new.action != base.action:
            out.append({"driver": "silence", "change": ch, "to": new.action,
                        "text": f"Becomes {new.action} if silent {d} more day{'s' if d > 1 else ''}"})
            break
    else:
        out.append({"driver": "silence", "change": silence_features(horizon, med, iqr, floor), "to": None,
                    "text": f"Leaves the eligible list (reactivation group) after {horizon - rec} more silent days"})

    def try_change(driver: str, change: dict, phrase: str):
        new = run(change)
        if new.action != base.action:
            out.append({"driver": driver, "change": change, "to": new.action, "text": f"Becomes {new.action} {phrase}"})

    if _f(row.get("kyc_status")) is not None and row.get("kyc_pass") is False and vm["kyc_pass"]:
        try_change("kyc", {"kyc_status": vm["kyc_pass"][0], "kyc_pass": True}, f"if KYC is {vm['kyc_pass'][0]}")
    status = _f(row.get("customer_status"))
    if status is not None and row.get("status_pass") is False and vm["customer_status_pass"]:
        ok = vm["customer_status_pass"][0]
        lifted = " (restriction lifted)" if status in vm.get("restricted", []) else ""
        try_change("status", {"customer_status": ok, "status_pass": True}, f"if the account status is {ok}{lifted}")
    if row.get("evidence") == "Insufficient":
        n = cfg["evidence"]["limited_min_events"]
        try_change("evidence", {"evidence": "Limited", "n_total": max(int(row["n_total"]), n)},
                   f"with more history (at least {n} qualifying events; has {int(row['n_total'])})")
    if row.get("credit_blocked") is True:
        try_change("credit", {"credit_blocked": False}, "if the risk rating did not block credit products")
    issue = ctx.open_issues.get(base.pid)
    if issue is not None:
        rest = ctx.model_copy(update=dict(open_issues={k: v for k, v in ctx.open_issues.items() if k != base.pid}))
        new = decide(row, rest)
        if new.action != base.action:
            out.append({"driver": "service_issue", "change": {}, "to": new.action,
                        "text": f"Becomes {new.action} once the {issue[0]} is resolved"})
    return out


def decide_all(as_of: date | str, dataset: str = "datasets/synthetic_wallet.yaml", *, store: Store | None = None,
               feats: pd.DataFrame | None = None, explain: bool = False) -> tuple[list[Decision], pd.DataFrame, Context]:
    """Decisions for every ELIGIBLE customer, with the worklist ordering (rank_usd, rank_raw)."""
    as_of = date.fromisoformat(as_of) if isinstance(as_of, str) else as_of
    store = store or Store(dataset)
    feats = feats if feats is not None else build_features(as_of, store=store, cache=False)
    ctx = make_context(feats, store, as_of)
    elig = feats[feats["eligible"]]
    records = elig.to_dict("records")
    decisions = [decide(r, ctx) for r in records]
    if explain:
        for r, d in zip(records, decisions):
            d.what_would_change = [c["text"] for c in counterfactuals(r, ctx, d)]
    order = pd.DataFrame({
        "pid": [d.pid for d in decisions],
        "a": [ACTION_ORDER.index(d.action) for d in decisions],
        "b": [risk_order(ctx.cfg["risk_band_edges"]).index(d.risk_band) for d in decisions],
        "usd": elig["usd_value_90"].fillna(0).to_numpy(),
        "raw": elig["raw_value_90"].to_numpy(),
    })
    for col, name in (("usd", "rank_usd"), ("raw", "rank_raw")):
        o = order.sort_values(["a", "b", col, "pid"], ascending=[True, True, False, True])
        order.loc[o.index, name] = range(1, len(o) + 1)
    ranks = order.set_index("pid")[["rank_usd", "rank_raw"]].astype(int)
    return decisions, ranks, ctx


def counts(decisions: list[Decision]) -> dict:
    c = Counter(d.action for d in decisions)
    return {a: c.get(a, 0) for a in ACTION_ORDER}


# ------------------------------------------------------------------------------------------ product fit
# Which products fit a customer (the catalogue in config/definitions.json "products": editable rules with plain
# reasons). Nothing here changes the action or contacts anyone: it ranks suggestions for staff, and a Branch Manager
# approves every offer. A fact that is missing (None) means the rule cannot be assessed, so it never fires.


def product_fits(f: dict, catalogue: list[dict], settings: dict) -> dict:
    """Offers and blocked offers for one customer.

    f: held (set of product names), segment, tier, tenure_years, digital_used, forex_n, income (regular credits),
       balance_usd, credit_blocked, kyc_pass, restricted, open_issue (all but held/segment may be None = unknown).
    Returns {"offers": [{"product", "reason"}], "blocked": [{"product", "reason"}]}: blocked offers are products
    whose rule fits but that are held back, with the reason.
    """
    held, seg = f["held"], f.get("segment")
    credit_held = any(p["name"] in held for p in catalogue if p.get("credit"))
    block_all = "an unresolved complaint or service issue is open: resolve it first" if f.get("open_issue") else None
    block_credit = None
    if f.get("credit_blocked") is not False:
        block_credit = "credit risk is high or not assessable"
    if f.get("restricted"):
        block_credit = "the account is restricted"
    if f.get("kyc_pass") is False:
        block_credit = "KYC has not passed"
    offers, blocked = [], []
    for p in catalogue:
        name, rule = p["name"], p["rule"]
        if not p.get("active", True) or name in held:
            continue
        if p.get("segments") and seg not in p["segments"]:
            continue
        reason = _fit_reason(rule, f, held, settings, credit_held)
        if reason is None:
            continue
        why = block_all or (block_credit if p.get("credit") else None)
        (blocked if why else offers).append({"product": name, "reason": f"Held back: {why}." if why else reason})
        if why:
            blocked[-1]["would_fit"] = reason
    return {"offers": offers, "blocked": blocked}


def _fit_reason(rule: dict, f: dict, held: set, s: dict, credit_held: bool) -> str | None:
    k, pm = rule["kind"], rule.get("params", {})
    if k == "digital_gap":
        if f.get("digital_used") is False:
            return "Has not used any digital channel (the mobile app, internet banking or phone-menu banking) in the last 90 days."
        return None
    if k == "holds_lacks":
        if all(h in held for h in pm["holds"]) and not any(x in held for x in pm["lacks"]):
            return f"Holds a {' and '.join(pm['holds']).lower()} but no {' or '.join(pm['lacks']).lower()}."
        return None
    if k == "holds_lacks_income":
        if (all(h in held for h in pm["holds"]) and not any(x in held for x in pm["lacks"])
                and f.get("income") is True):
            return f"Has a {' and '.join(pm['holds']).lower()} and regular money coming in, but no {' or '.join(pm['lacks']).lower()}."
        return None
    if k == "balance_min":
        need, b = float(s[pm["setting"]]), f.get("balance_usd")
        if b is not None and b >= need:
            return f"Keeps a healthy balance (above US${need:,.0f}) and does not hold this product."
        return None
    if k == "forex_heavy":
        n, share = f.get("forex_n"), f.get("forex_share")
        if n is not None and share is not None and n >= int(s["forex_min_count"]) and share >= float(s["forex_min_share"]):
            return f"{share:.0%} of their activity in the last year was foreign-currency purchases ({n} of them)."
        return None
    if k == "income_no_credit":
        if f.get("income") is True and not credit_held:
            return "Has regular money coming in and no loan or credit product."
        return None
    if k == "tier_tenure":
        t, yrs = f.get("tier"), f.get("tenure_years")
        need = float(s["mortgage_min_tenure_years"])
        if t == pm["tier"] and yrs is not None and yrs >= need:
            return f"A {t.lower()}-value customer for {yrs:.0f} years."
        return None
    if k == "tier_lacks":
        if f.get("tier") == pm["tier"]:
            return f"A {pm['tier'].lower()}-value customer with no credit card."
        return None
    if k == "segment_only":
        if f.get("segment") == s["sme_segment"]:
            return "A small-business customer who does not hold this product."
        return None
    return None
