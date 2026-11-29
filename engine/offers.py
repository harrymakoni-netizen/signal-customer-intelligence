"""Product offers per customer at a scoring date: the facts for each customer, then decide.product_fits (the rules).

offers.json, compact:
  products   product names (indexes below refer to this list)
  byPid[pid] = [offers, blocked]; each entry [product index, reason]; a blocked entry also carries what would fit
Only active customers (those with a value tier) appear, and only when at least one product fits. Facts come from data
on or before the scoring date. A missing fact (no balance data, no onboarding date) means that rule is not assessed.
Nothing is contacted: staff propose, a Branch Manager approves (see docs).
"""

from __future__ import annotations

from datetime import date

import pandas as pd

from .decide import _f, product_fits
from .features import Store
from .modules import BALANCE_MIN_CONSISTENCY, balance_consistency


def build_offers(store: Store, as_of: date, feats: pd.DataFrame, rev: dict, open_issues: dict, defs: dict) -> dict:
    pr = defs["products"]
    catalogue, st = pr["catalogue"], pr["settings"]
    vm = store.ds.value_maps
    cu = rev["customers"]
    tier = dict(zip(cu["pids"], cu["tier"]))
    pids = [p for p in cu["pids"] if tier.get(p) is not None]
    by = feats.set_index("customer_id")
    con, ds = store.con, store.ds

    digital: set[str] | None = None
    if ds.mapped("channel"):
        names = ", ".join("'" + c.replace("'", "''") + "'" for c in st["digital_channels"])
        digital = set(con.execute(f"""
            SELECT DISTINCT customer_id FROM canon
            WHERE is_activity AND is_completed AND channel IN ({names})
              AND txn_date <= DATE '{as_of}' AND txn_date > DATE '{as_of}' - 90""").df()["customer_id"])

    types = ", ".join("'" + t.replace("'", "''") + "'" for t in st["forex_types"])
    fx = con.execute(f"""
        SELECT customer_id, count(*) FILTER (WHERE txn_type IN ({types})) AS n, count(*) AS total FROM canon
        WHERE is_activity AND is_completed AND txn_date <= DATE '{as_of}'
          AND txn_date > DATE '{as_of}' - {int(st['forex_window_days'])} GROUP BY 1""").df()
    forex: dict[str, tuple[int, int]] | None = (
        {r.customer_id: (int(r.n), int(r.total)) for r in fx.itertuples()} if ds.mapped("txn_type") else None)

    income: set[str] | None = None
    if ds.mapped("dr_cr") and vm.credit_codes:
        cr = ", ".join("'" + c.replace("'", "''") + "'" for c in vm.credit_codes)
        months, need = int(st["income_months"]), float(st["income_min_usd"])
        rate = "COALESCE(NULLIF(fx_rate, 0), 1.0)" if ds.mapped("fx_rate") else "1.0"
        df = con.execute(f"""
            SELECT customer_id, count(DISTINCT CAST(floor((DATE '{as_of}' - txn_date) / 30.0) AS INTEGER)) AS m
            FROM canon
            WHERE dr_cr IN ({cr}) AND is_completed AND txn_date <= DATE '{as_of}'
              AND txn_date > DATE '{as_of}' - {months * 30} AND amount_native / {rate} >= {need}
            GROUP BY 1""").df()
        income = set(df.loc[df["m"] >= months, "customer_id"])

    balance: dict[str, float] | None = None
    if ds.mapped("balance_after"):
        bc = balance_consistency(store)
        if bc is not None and bc[1] and bc[0] / bc[1] >= BALANCE_MIN_CONSISTENCY:
            rate = "COALESCE(NULLIF(fx_rate, 0), 1.0)" if ds.mapped("fx_rate") else "1.0"
            b = con.execute(f"""
                SELECT customer_id, arg_max(balance_after / {rate}, txn_seq) AS b FROM canon
                WHERE balance_after IS NOT NULL AND txn_date <= DATE '{as_of}' GROUP BY 1""").df()
            balance = dict(zip(b["customer_id"], b["b"]))

    restricted = set(vm.restricted or [])
    index: dict[str, int] = {}
    out: dict[str, list] = {}
    for pid in pids:
        if pid not in by.index:
            continue
        r = by.loc[pid]
        raw = r.get("products_held")
        held = set() if raw is None or isinstance(raw, (float, str)) else set(raw)
        onb = r.get("onboarding_date")
        tenure = None
        if onb is not None and not pd.isna(onb):
            tenure = (pd.Timestamp(as_of) - pd.Timestamp(onb)).days / 365.25
        status = _f(r.get("customer_status"))
        facts = {
            "held": held, "segment": _f(r.get("segment")), "tier": tier[pid], "tenure_years": tenure,
            "digital_used": None if digital is None else pid in digital,
            "forex_n": None if forex is None else forex.get(pid, (0, 0))[0],
            "forex_share": None if forex is None else (lambda t: t[0] / t[1] if t[1] else 0.0)(forex.get(pid, (0, 0))),
            "income": None if income is None else pid in income,
            "balance_usd": None if balance is None else balance.get(pid),
            "credit_blocked": None if _f(r.get("credit_blocked")) is None else bool(r["credit_blocked"]),
            "kyc_pass": None if _f(r.get("kyc_pass")) is None else bool(r["kyc_pass"]),
            "restricted": status is not None and status in restricted,
            "open_issue": pid in open_issues,
        }
        res = product_fits(facts, catalogue, st)
        if not res["offers"] and not res["blocked"]:
            continue
        enc = lambda xs: [[index.setdefault(x["product"], len(index)), x["reason"], *([x["would_fit"]] if "would_fit" in x else [])] for x in xs]  # noqa: E731
        out[pid] = [enc(res["offers"]), enc(res["blocked"])]
    products = sorted(index, key=lambda k: index[k])
    return {"as_of": str(as_of), "note": pr["note"], "products": products,
            "assessed": {"digital": digital is not None, "forex": forex is not None,
                         "income": income is not None, "balances": balance is not None},
            "byPid": out}
