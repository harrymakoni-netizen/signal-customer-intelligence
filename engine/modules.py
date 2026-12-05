"""Stage I data-ready modules. Each switches ON only when the dataset has the fields it needs AND the data passes a
sufficiency condition; otherwise it is OFF with the exact requirement. None of them claims a prediction the data
cannot support; on engineering-test data they prove the module works, not that it predicts.

  I1 win-back track      silent 90+ days (the reactivation group); descriptive ordering always, a return-likelihood
                         score only if >= 200 customers returned after 90+ days of silence on a historical date
  I2 onboarding          onboarding_date with >= 10 customers onboarded within 180 days of the scoring date; the rule
                         (in engine/decide.py) turns "Insufficient evidence" into an onboarding check-in
  I3 recurring payments  payee_id with >= 10 customers holding a recurring payee; flags a missed recurring payment
                         while other activity continues (evidence; optional Help rule, off by default)
  I4 fee and tax burden  fee_for_txn_id and/or tax_amount; fees and taxes as % of 90-day activity, and the trend
  I5 balance trend       balance_after consistent with amounts for >= 95% of rows; 90-day trend, sustained drawdown

outputs/engine/<dataset>/<as_of>/modules.json holds the status of every module and its per-customer evidence.
"""

from __future__ import annotations

from collections import Counter
from datetime import date, timedelta

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score

from .features import Store
from .merchants import GAP_DAYS, merchant_purchase_history

WINBACK_MIN_RETURNERS = 200
ONBOARDING_DAYS = 180
ONBOARDING_MIN = 10
RECURRING_MIN = 10
BALANCE_MIN_CONSISTENCY = 0.95
TOP = 300


def _status(mid: str, title: str, on: bool, requirement: str, detail: str, adds: str) -> dict:
    # "title", not "name": the engine's privacy check forbids personal-field keys such as "name" in any output
    return {"id": mid, "title": title, "enabled": on, "requirement": requirement, "detail": detail, "adds": adds}


def _mapped(store: Store, *fields: str) -> bool:
    return all(store.ds.mapped(f) for f in fields)


# ------------------------------------------------------------------------------------------- I1 win-back


def _silent(store: Store, feats: pd.DataFrame, as_of: date) -> pd.DataFrame:
    """The reactivation group with its prior 90-day USD activity before going silent and its rhythm regularity."""
    s = feats[~feats["eligible"]].copy()
    if s.empty:
        return s
    usd = store.usd()
    prior = store.con.execute(f"""
        WITH last AS (SELECT customer_id, max(txn_date) AS last FROM canon
                      WHERE is_activity AND txn_date <= DATE '{as_of}' GROUP BY 1)
        SELECT c.customer_id, sum(CASE WHEN c.is_completed THEN {usd} END) AS prior_usd_90
        FROM canon c JOIN last l USING (customer_id)
        WHERE c.is_activity AND c.txn_date > l.last - 90 AND c.txn_date <= l.last GROUP BY 1""").df()
    s = s.merge(prior, on="customer_id", how="left")
    s["prior_usd_90"] = s["prior_usd_90"].fillna(0.0)
    s["regularity"] = (s["iqr_gap"] / s["med_gap"]).where(s["med_gap"] > 0)
    return s


def winback(store: Store, feats: pd.DataFrame, as_of: date, train_feats: pd.DataFrame | None, train_date: date | None) -> dict:
    s = _silent(store, feats, as_of)
    returned_hist = None
    if train_feats is not None and train_date is not None and train_feats["inactive_90"].notna().any():
        t = train_feats[~train_feats["eligible"] & train_feats["inactive_90"].notna()]
        returned_hist = {"date": str(train_date), "silent": int(len(t)), "returned": int((t["inactive_90"] == 0).sum())}
    predictive = returned_hist is not None and returned_hist["returned"] >= WINBACK_MIN_RETURNERS
    status = _status(
        "winback", "Win-back track (silent 90+ days)", True,
        f"always available; a return-likelihood score needs at least {WINBACK_MIN_RETURNERS} customers who returned after 90+ days of silence on a historical date",
        ("predictive mode: " if predictive else "descriptive mode: ")
        + (f"{returned_hist['returned']:,} of {returned_hist['silent']:,} silent customers returned within 90 days at {returned_hist['date']}"
           if returned_hist else "no historical date with a complete outcome window"),
        "A separate worklist of silent customers (never mixed into the eligible worklist counts).")
    out: dict = {"status": status, "silent": int(len(s)), "mode": "predictive" if predictive else "descriptive", "validation": None}
    if not predictive:
        n = returned_hist["silent"] if returned_hist else len(s)
        out["note"] = (f"No customer returned after 90+ days of silence in this extract (0 of {len(s):,} at this date), so no return "
                       "prediction is made." if returned_hist and returned_hist["returned"] == 0 else
                       f"Too few returns after 90+ days of silence to validate a score (need {WINBACK_MIN_RETURNERS}; {n:,} silent customers checked).")
    if s.empty:
        out["rows"] = []
        return out
    if predictive:
        t = _silent(store, train_feats, train_date)
        t = t[t["inactive_90"].notna()]
        X = lambda df: np.column_stack([np.log1p(df["recency"]), np.log1p(df["prior_usd_90"]), df["regularity"].fillna(df["regularity"].median() if df["regularity"].notna().any() else 0)])  # noqa: E731
        m = LogisticRegression(C=1.0, solver="liblinear", random_state=20261120).fit(X(t), (t["inactive_90"] == 0).astype(int))
        s["score"] = m.predict_proba(X(s))[:, 1]
        if s["inactive_90"].notna().all():
            y = (s["inactive_90"] == 0).astype(int)
            if 0 < y.sum() < len(y):
                out["validation"] = {"date": str(as_of), "pr_auc": round(float(average_precision_score(y, s["score"])), 4),
                                     "prevalence": round(float(y.mean()), 4),
                                     "note": "PR-AUC of the score on this date's silent customers (fitted on the train date). An ordering, not a calibrated probability."}
        s = s.sort_values(["score", "customer_id"], ascending=[False, True])
        out["note"] = "Ordered by a return-likelihood score fitted on the train date (logistic regression on days silent, prior activity and regularity). Experimental."
    else:
        s = s.sort_values(["prior_usd_90", "regularity", "recency", "customer_id"], ascending=[False, True, True, True], na_position="last")
        out["ordering"] = "prior 90-day USD activity before going silent (high first), then rhythm regularity (regular first), then days silent (fewer first)"
    out["rows"] = [{"pid": r.customer_id, "days_silent": int(r.recency), "prior_usd_90": round(float(r.prior_usd_90), 2),
                    "regularity": None if pd.isna(r.regularity) else round(float(r.regularity), 3),
                    **({"score": round(float(r.score), 4)} if predictive else {})}
                   for r in s.head(TOP).itertuples()]
    return out


# ------------------------------------------------------------------------------------------ I2 onboarding


def onboarding_status(feats: pd.DataFrame, as_of: date, mapped: bool) -> dict:
    req = f"onboarding_date, with at least {ONBOARDING_MIN} customers onboarded within {ONBOARDING_DAYS} days of the scoring date"
    adds = "Recently onboarded customers with too little history get an 'Onboarding check-in' instead of a plain Wait."
    if not mapped or "onboarding_date" not in feats.columns:
        return _status("onboarding", "New-customer onboarding", False, req, "no onboarding_date field", adds) | {"recent": 0}
    od = pd.to_datetime(feats["onboarding_date"], errors="coerce")
    age = (pd.Timestamp(as_of) - od).dt.days
    recent = int(((age >= 0) & (age <= ONBOARDING_DAYS)).sum())
    last = od.max()
    on = recent >= ONBOARDING_MIN
    detail = (f"{recent:,} customers onboarded within {ONBOARDING_DAYS} days" if on else
              f"no customers onboarded since {last.date().isoformat()}" if recent == 0 and pd.notna(last) else
              f"only {recent} customers onboarded within {ONBOARDING_DAYS} days")
    return _status("onboarding", "New-customer onboarding", on, req, detail, adds) | {"recent": recent}


# ------------------------------------------------------------------------------------ I3 recurring payments


def recurring(store: Store, as_of: date) -> pd.DataFrame:
    """Per customer: recurring payees (>= 3 payments, median gap 20-40 days, IQR <= 25% of the median) and whether one
    was missed (expected date + tolerance passed) while other activity continued after the expected date."""
    df = store.con.execute(f"""
        WITH p AS (SELECT customer_id, payee_id, txn_date,
                          date_diff('day', lag(txn_date) OVER (PARTITION BY customer_id, payee_id ORDER BY txn_date, txn_seq), txn_date) AS gap
                   FROM canon WHERE is_activity AND payee_id IS NOT NULL AND txn_date <= DATE '{as_of}'),
        s AS (SELECT customer_id, payee_id, count(*) AS n, max(txn_date) AS last,
                     quantile_cont(gap, 0.5) AS med, quantile_cont(gap, 0.75) - quantile_cont(gap, 0.25) AS iqr
              FROM p GROUP BY 1, 2),
        r AS (SELECT * FROM s WHERE n >= 3 AND med BETWEEN 20 AND 40 AND iqr <= 0.25 * med),
        a AS (SELECT customer_id, max(txn_date) AS last_any FROM canon
              WHERE is_activity AND txn_date <= DATE '{as_of}' GROUP BY 1)
        SELECT r.customer_id, count(*) AS recurring_payees,
               max(CASE WHEN DATE '{as_of}' > r.last + CAST(r.med + greatest(5, r.iqr) AS INTEGER)
                         AND a.last_any > r.last + CAST(r.med AS INTEGER)
                        THEN date_diff('day', r.last + CAST(r.med AS INTEGER), DATE '{as_of}') END) AS days_overdue
        FROM r JOIN a USING (customer_id) GROUP BY 1""").df()
    df["recurring_missed"] = df["days_overdue"].notna()
    return df


# ------------------------------------------------------------------------------------- I4 fee and tax burden


def fee_tax(store: Store, as_of: date) -> pd.DataFrame:
    fee = "fee_for_txn_id IS NOT NULL" if store.ds.mapped("fee_for_txn_id") else "FALSE"
    tax = "coalesce(tax_amount, 0)" if store.ds.mapped("tax_amount") else "0"
    def q(lo: int, hi: int) -> str:
        return f"""
        SELECT customer_id,
               sum(CASE WHEN is_activity THEN amount_native ELSE 0 END) AS activity,
               sum(CASE WHEN {fee} THEN amount_native ELSE 0 END) + sum({tax}) AS charges
        FROM canon WHERE txn_date > DATE '{as_of}' - {hi} AND txn_date <= DATE '{as_of}' - {lo} GROUP BY 1"""

    now = store.con.execute(q(0, 90)).df().set_index("customer_id")
    prev = store.con.execute(q(90, 180)).df().set_index("customer_id")
    out = pd.DataFrame({"burden_90": now["charges"] / now["activity"].where(now["activity"] > 0)})
    out["burden_prior_90"] = (prev["charges"] / prev["activity"].where(prev["activity"] > 0)).reindex(out.index)
    out["trend"] = out["burden_90"] - out["burden_prior_90"]
    return out[out["burden_90"].notna() & (out["burden_90"] > 0)].reset_index()


# ---------------------------------------------------------------------------------------- I5 balance trend


def balance_consistency(store: Store) -> tuple[int, int] | None:
    """(consistent, pairs) over consecutive transactions with a balance.

    Per account when account_id is mapped (else per customer), in time order (txn_ts when mapped, else txn_date,
    then txn_seq). A pair is consistent when balance_after(previous) + signed amount = balance_after within 0.01,
    where credit codes add and debit codes subtract (value_maps). Without a direction field the amount may have
    either sign.
    """
    ds, vm = store.ds, store.ds.value_maps
    part = "account_id" if ds.mapped("account_id") else "customer_id"
    order = ("txn_ts, " if ds.mapped("txn_ts") else "txn_date, ") + "txn_seq"
    if ds.mapped("dr_cr") and vm.credit_codes and vm.debit_codes:
        cr = ", ".join("'" + c.replace("'", "''") + "'" for c in vm.credit_codes)
        dr = ", ".join("'" + c.replace("'", "''") + "'" for c in vm.debit_codes)
        signed = f"CASE WHEN dr_cr IN ({cr}) THEN amount_native WHEN dr_cr IN ({dr}) THEN -amount_native END"
        ok = "abs(prev + s - balance_after) <= 0.01"
    else:
        signed = "amount_native"
        ok = "abs(abs(balance_after - prev) - abs(s)) <= 0.01"
    r = store.con.execute(f"""
        WITH b AS (SELECT balance_after, {signed} AS s,
                          lag(balance_after) OVER (PARTITION BY {part} ORDER BY {order}) AS prev
                   FROM canon WHERE balance_after IS NOT NULL AND {part} IS NOT NULL)
        SELECT count(*) FILTER (WHERE {ok}), count(*) FROM b WHERE prev IS NOT NULL""").fetchone()
    return None if not r[1] else (int(r[0]), int(r[1]))


def balance_trend(store: Store, as_of: date) -> pd.DataFrame:
    ends = [as_of - timedelta(days=k) for k in (90, 60, 30, 0)]
    cols = ", ".join(f"arg_max(balance_after, txn_seq) FILTER (WHERE txn_date <= DATE '{d}') AS b{i}" for i, d in enumerate(ends))
    df = store.con.execute(f"SELECT customer_id, {cols} FROM canon WHERE balance_after IS NOT NULL AND txn_date <= DATE '{as_of}' GROUP BY 1").df()
    df["trend_90"] = (df["b3"] - df["b0"]) / df["b0"].abs().where(df["b0"].abs() > 0)
    df["drawdown"] = (df["b1"] < df["b0"]) & (df["b2"] < df["b1"]) & (df["b3"] < df["b2"]) & (df["trend_90"] <= -0.2)
    return df


# ------------------------------------------------------------------------------------------------- all


def channel_shift(store: Store, as_of: date) -> tuple[dict, dict[str, str]]:
    """Compare completed activity over two 30-day windows with at least five rows in each."""
    mid, title = "channel_shift", "Shift to agent cash-out"
    requirement = "channel, plus a code mapping for digital activity and agent cash-outs"
    adds = "Flags a move from app or USSD activity toward agent cash-out."
    mapping = store.ds.channel_shift
    if not store.ds.mapped("channel"):
        return _status(mid, title, False, requirement, "Channel data is unavailable.", adds), {}
    if mapping is None:
        return _status(mid, title, False, requirement, "Channel and cash-out codes are not configured.", adds) | {
            "blocker_kind": "data_quality",
        }, {}

    rows = store.con.execute("""
        WITH recent AS (
            SELECT customer_id, txn_date > ?::DATE - 30 AS is_recent,
                   channel IN (SELECT unnest(?)) AS digital,
                   channel IN (SELECT unnest(?)) AND txn_type IN (SELECT unnest(?)) AS agent_cash_out
            FROM canon
            WHERE is_activity AND is_completed AND channel IS NOT NULL AND trim(channel) <> ''
              AND txn_date > ?::DATE - 60 AND txn_date <= ?::DATE
        )
        SELECT customer_id,
               avg(digital::INT) FILTER (WHERE NOT is_recent),
               avg(digital::INT) FILTER (WHERE is_recent),
               avg(agent_cash_out::INT) FILTER (WHERE NOT is_recent),
               avg(agent_cash_out::INT) FILTER (WHERE is_recent)
        FROM recent
        GROUP BY customer_id
        HAVING count(*) FILTER (WHERE is_recent) >= 5 AND count(*) FILTER (WHERE NOT is_recent) >= 5
    """, [as_of, mapping.digital_channels, mapping.agent_channels, mapping.cash_out_types, as_of, as_of]).fetchall()
    evidence = {}
    for pid, digital_before, digital_now, agent_before, agent_now in rows:
        if digital_before - digital_now >= 0.20 - 1e-9 and agent_now - agent_before >= 0.20 - 1e-9:
            evidence[pid] = (f"Channel shift: digital share fell from {digital_before:.0%} to {digital_now:.0%} "
                             f"and agent cash-out share rose from {agent_before:.0%} to {agent_now:.0%} "
                             "in the latest 30 days compared with the previous 30 days.")
    detail = (f"{len(rows):,} customers with at least five completed transactions per period"
              if rows else "Comparable 30-day activity is unavailable.")
    return _status(mid, title, bool(rows), requirement, detail, adds) | {"customer_count": len(rows)}, evidence


def merchant_lapse(store: Store, as_of: date) -> tuple[dict, dict[str, str]]:
    """Use the same purchase-gap calculation as the merchant view."""
    mid, title = "merchant_lapse", "Merchant purchase gaps"
    requirement = "payee_id containing merchant IDs on configured merchant-purchase rows"
    adds = "Shows merchant purchase gaps of 30 days or more."
    if not store.ds.mapped("payee_id"):
        return _status(mid, title, False, requirement, "Merchant identifiers are unavailable.", adds), {}
    if not store.ds.merchant_activity_types:
        return _status(mid, title, False, requirement, "Merchant-purchase codes are not configured.", adds) | {
            "blocker_kind": "data_quality",
        }, {}
    rows = merchant_purchase_history(store, as_of)
    cutoff = (as_of - timedelta(days=GAP_DAYS)).isoformat()
    lapsed = Counter(pid for _, pid, last_purchase, _ in rows if last_purchase <= cutoff)
    evidence = {
        pid: f"Merchant purchase gap: {n} {'merchant' if n == 1 else 'merchants'} with no completed purchase in the past {GAP_DAYS} days."
        for pid, n in lapsed.items()
    }
    n = len({pid for _, pid, _, _ in rows})
    detail = f"{n:,} customers with completed merchant purchases in the last year" if n else "Merchant purchase history is unavailable."
    return _status(mid, title, bool(rows), requirement, detail, adds) | {"customer_count": n}, evidence


def build_modules(store: Store, as_of: date, feats: pd.DataFrame, train_feats: pd.DataFrame | None,
                  train_date: date | None, eligible: set[str], rec: pd.DataFrame | None = None) -> dict:
    mods, evidence = [], {}
    wb = winback(store, feats, as_of, train_feats, train_date)
    mods.append(wb["status"])
    onb = onboarding_status(feats, as_of, store.ds.mapped("onboarding_date"))
    mods.append({k: v for k, v in onb.items() if k != "recent"} | {"customer_count": onb["recent"]})

    req3 = f"payee_id, with at least {RECURRING_MIN} customers holding a recurring payee"
    adds3 = "Flags a missed recurring payment while other activity continues (an early sign of moving bills or salary); evidence on Help, optional Help rule (off by default)."
    if _mapped(store, "payee_id"):
        rec = rec if rec is not None else recurring(store, as_of)
        n = int(len(rec))
        on = n >= RECURRING_MIN
        mods.append(_status("recurring", "Recurring-payment monitor", on, req3,
                            f"{n:,} customers with a recurring payee; {int(rec['recurring_missed'].sum()):,} missed one" if on else f"only {n} customers with a recurring payee", adds3) | {"customer_count": n})
        if on:
            for r in rec[rec["recurring_missed"] & rec["customer_id"].isin(eligible)].itertuples():
                evidence.setdefault(r.customer_id, []).append(
                    f"Recurring payment missed: {int(r.days_overdue)} days overdue while other activity continues")
    else:
        mods.append(_status("recurring", "Recurring-payment monitor", False, req3, "no payee_id field", adds3))

    req4 = "fee_for_txn_id (fees linked to transactions) and/or tax_amount"
    adds4 = "Fees and taxes as a share of 90-day activity, with the trend (evidence only until evaluate shows it adds value)."
    if store.ds.mapped("fee_for_txn_id") or store.ds.mapped("tax_amount"):
        ft = fee_tax(store, as_of)
        mods.append(_status("fee_tax", "Fee and tax burden", bool(len(ft)), req4,
                            f"{len(ft):,} customers with fees or taxes in the last 90 days", adds4)
                    | {"customer_count": len(ft)})
        for r in ft[ft["customer_id"].isin(eligible)].itertuples():
            t = "" if pd.isna(r.trend) else f" ({'+' if r.trend >= 0 else ''}{r.trend * 100:.2f} pts vs the prior 90 days)"
            evidence.setdefault(r.customer_id, []).append(f"Fees and taxes: {r.burden_90 * 100:.2f}% of 90-day activity{t}")
    else:
        mods.append(_status("fee_tax", "Fee and tax burden", False, req4, "fee rows are not linked to transactions and there is no tax_amount", adds4))

    req5 = f"balance_after, consistent with the amounts for at least {BALANCE_MIN_CONSISTENCY:.0%} of rows"
    adds5 = "90-day balance trend and a 'sustained drawdown' evidence line."
    if store.ds.mapped("balance_after"):
        bc = balance_consistency(store)
        rate = None if bc is None else bc[0] / bc[1]
        on = rate is not None and rate >= BALANCE_MIN_CONSISTENCY
        if bc is None:
            detail5 = "no balances"
        elif on:
            detail5 = f"balance arithmetic consistent for {rate:.1%} of rows"
        else:
            detail5 = (f"balance_after is present but does not follow from the transaction amounts (consistent for "
                       f"{bc[0]:,} of {bc[1]:,} consecutive transactions), so balance trends can't be trusted")
        mods.append(_status("balance", "Balance trend", on, req5, detail5, adds5)
                    | {"consistency_rate": None if rate is None else round(rate, 4),
                       "consistency_pairs": None if bc is None else {"consistent": bc[0], "pairs": bc[1]}})
        if on:
            bt = balance_trend(store, as_of)
            for r in bt[bt["drawdown"] & bt["customer_id"].isin(eligible)].itertuples():
                evidence.setdefault(r.customer_id, []).append(f"Sustained balance drawdown: {r.trend_90 * 100:.0f}% over 90 days, down in each 30-day period")
    else:
        mods.append(_status("balance", "Balance trend", False, req5, "no balance_after field (balances are not in this extract)", adds5))

    for build in (channel_shift, merchant_lapse):
        status, lines = build(store, as_of)
        mods.append(status)
        for pid, line in lines.items():
            evidence.setdefault(pid, []).append(line)

    return {"as_of": str(as_of), "modules": mods, "winback": {k: v for k, v in wb.items() if k != "status"},
            "onboarding": {"recent": onb["recent"], "enabled": onb["enabled"]},
            "evidence": {pid: lines for pid, lines in sorted(evidence.items())},
            "label": "Engineering test dataset: proves the module works, not that it predicts" if store.ds.engineering_test_only else None}
