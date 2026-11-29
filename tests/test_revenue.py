"""Estimated revenue, actual fees, ARPU, revenue at risk and lost, tiers, time to churn and alert stages on a tiny ledger."""

import copy
from datetime import date, timedelta

import duckdb
import pandas as pd
import pytest

from engine.definitions import load_definitions
from engine.revenue import band_rates, build_revenue, fee_sql

DEFS = load_definitions()
EDGES = {"Normal": 14, "Watch": 30, "Elevated": 60, "High": 89}
AS_OF = date(2025, 12, 31)


class FakeStore:
    def __init__(self, rows):
        self.con = duckdb.connect()
        self.con.register("rows", pd.DataFrame(rows))
        self.con.execute("CREATE VIEW canon AS SELECT customer_id, CAST(txn_date AS DATE) AS txn_date, txn_type, currency, "
                         "amount_native, fx_rate, is_activity, is_completed, is_bank_initiated, tax_amount FROM rows")
        mapped = {"currency", "fx_rate"}
        self.ds = type("DS", (), {"mapped": staticmethod(lambda f: f in mapped)})()
        self.has_fx = True

    def usd(self):
        return "amount_native / fx_rate"


def tx(cid, day, typ, ccy, amt, rate=1.0, act=True, done=True, bank=False, tax=0.0):
    return {"customer_id": cid, "txn_date": AS_OF - timedelta(days=day), "txn_type": typ, "currency": ccy,
            "amount_native": amt, "fx_rate": rate, "is_activity": act, "is_completed": done, "is_bank_initiated": bank,
            "tax_amount": tax}


def feats(rows):
    return pd.DataFrame(rows, columns=["customer_id", "recency", "overdue_ratio", "eligible", "segment", "inactive_90"])


def test_fee_sql_matches_the_python_rule_on_every_priced_row():
    from engine.definitions import rule_for, tariff_fee
    rows = [tx("C-00001", 5, "POS_PURCHASE", "USD", 100), tx("C-00001", 5, "POS_PURCHASE", "USD", 5000),
            tx("C-00001", 5, "BILL_PAYMENT", "ZWG", 10_000, rate=25.0), tx("C-00001", 5, "ATM_WITHDRAWAL", "ZAR", 1800, rate=18.0)]
    st = FakeStore(rows)
    fee, _ = fee_sql(st, DEFS)
    got = [r[0] for r in st.con.execute(f"SELECT {fee} FROM canon").fetchall()]
    want = [tariff_fee(rule_for("POS_PURCHASE", "USD", DEFS), 100), tariff_fee(rule_for("POS_PURCHASE", "USD", DEFS), 5000),
            tariff_fee(rule_for("BILL_PAYMENT", "ZWG", DEFS), 10_000) / 25.0,
            tariff_fee(rule_for("ATM_WITHDRAWAL", "ZAR", DEFS), 1800 / 18.0)]
    assert got == pytest.approx(want)


def _book():
    rows = [tx("C-00001", 5, "POS_PURCHASE", "USD", 100, tax=50.0),              # fee 1.50; tax is never counted
            tx("C-00001", 5, "SERVICE FEE", "USD", 2.0, act=False, bank=True),    # an actual fee row
            tx("C-00002", 5, "BILL_PAYMENT", "ZWG", 10_000, rate=25.0),           # ZiG transfer 1% = 100 ZiG = US$4
            tx("C-00003", 400, "POS_PURCHASE", "USD", 100),                       # outside the 365-day window
            tx("C-00002", -5, "POS_PURCHASE", "USD", 1000),                       # after as_of: never used
            tx("C-00004", 100, "POS_PURCHASE", "USD", 1000)]                      # went quiet 100 days ago: lost
    return FakeStore(rows)


def test_estimate_tax_window_zig_and_actual_fees():
    f = feats([("C-00001", 5, 1.0, True, "Retail", None), ("C-00002", 5, 1.0, True, "Retail", None),
               ("C-00003", 400, 9.0, False, "Retail", None), ("C-00004", 100, 3.0, False, "Retail", None)])
    rev, _ = build_revenue(_book(), AS_OF, f, [], DEFS, EDGES)
    c = dict(zip(rev["customers"]["pids"], rev["customers"]["estimated_revenue_usd"]))
    assert c["C-00001"] == 1.5 and c["C-00002"] == 4.0
    assert c["C-00003"] == 0.0  # its only transaction is outside the 365-day window
    fees = dict(zip(rev["customers"]["pids"], rev["customers"]["actual_fees_usd"]))
    assert fees["C-00001"] == 2.0
    lost = dict(zip(rev["customers"]["pids"], rev["customers"]["revenue_lost_usd"]))
    assert lost["C-00004"] == 15.0  # POS 1.5% of 1,000, in the 12 months before going quiet
    assert lost["C-00003"] == 1.5   # crossed 90 days after its last transaction, 310 days ago: lost this year
    assert lost["C-00001"] is None  # still active


def test_one_zig_rate_set_by_it_replaces_the_dated_rates():
    d = copy.deepcopy(DEFS)
    d["revenue"]["zig_per_usd"] = 50
    f = feats([("C-00002", 5, 1.0, True, "Retail", None)])
    rev, _ = build_revenue(_book(), AS_OF, f, [], d, EDGES)
    assert dict(zip(rev["customers"]["pids"], rev["customers"]["estimated_revenue_usd"]))["C-00002"] == 2.0
    assert rev["zig_rate"] == "50 ZiG per USD"


def test_the_currency_table_set_by_it_replaces_the_dated_rates():
    d = copy.deepcopy(DEFS)
    d["revenue"]["fx_rates"] = {"ZWG": 50}
    f = feats([("C-00002", 5, 1.0, True, "Retail", None)])
    rev, _ = build_revenue(_book(), AS_OF, f, [], d, EDGES)
    assert dict(zip(rev["customers"]["pids"], rev["customers"]["estimated_revenue_usd"]))["C-00002"] == 2.0
    assert rev["fx_rates"] == {"ZWG": 50.0}


def test_band_rates_come_from_an_earlier_date_whose_outcome_has_closed():
    prior = feats([(f"P{i}", 5, 1.0, True, "Retail", 1 if i < 3 else 0) for i in range(10)] +
                  [(f"Q{i}", 70, 3.0, True, "Retail", 1) for i in range(10)])
    b, bs = band_rates(prior, EDGES, 10)
    assert b["Normal"]["rate"] == 0.3 and b["High"]["rate"] == 1.0 and bs["Normal|Retail"]["rate"] == 0.3
    now = feats([("C-00001", 5, 1.0, True, "Retail", None)])
    hist = [(AS_OF - timedelta(days=95), prior), (AS_OF - timedelta(days=30), prior.assign(inactive_90=None))]
    rev, _ = build_revenue(_book(), AS_OF, now, hist, DEFS, EDGES)
    assert rev["outcome_date_for_band_rates"] == str(AS_OF - timedelta(days=95))  # the 30-day-old date is not complete
    c = rev["customers"]
    assert c["time_to_churn_share"][0] == 0.3 and c["revenue_at_risk_usd"][0] == round(1.5 * 0.3, 2)


def test_alert_stages_unusual_and_new_since_the_previous_date():
    now = feats([("A", 65, 1.0, True, "Retail", None), ("B", 35, 3.0, True, "Retail", None),
                 ("C", 95, 2.0, False, "Retail", None), ("D", 5, 1.0, True, "Retail", None)])
    before = feats([("A", 65, 1.0, True, "Retail", None), ("B", 5, 1.0, True, "Retail", None)])
    _, al = build_revenue(_book(), AS_OF, now, [(AS_OF - timedelta(days=91), before)], DEFS, EDGES)
    r = al["list"]
    got = dict(zip(r["pids"], zip(r["stage"], r["unusual"], r["new"])))
    assert got["A"] == ("At risk", False, False)        # same stage as last time: not new
    assert got["B"] == ("Early warning", True, True)    # 35 days silent: Early warning; 3x their usual gap: unusual for them
    assert got["C"][0] == "Dormant" and "D" not in got
    assert r["pids"][0] == "A"  # At risk first


def test_fee_rows_that_look_like_transactions_are_flagged():
    rows = [tx("C-00001", 5, "POS_PURCHASE", "USD", 1000), tx("C-00001", 5, "SERVICE FEE", "USD", 990, act=False, bank=True)]
    rev, _ = build_revenue(FakeStore(rows), AS_OF, feats([("C-00001", 5, 1.0, True, "Retail", None)]), [], DEFS, EDGES)
    assert rev["actual_fees_plausible"] is False and "do not look like real fees" in rev["actual_fees_note"]


def test_time_to_churn_at_30_60_and_90_days_from_the_same_rules_and_never_interpolated():
    P = [(f"P{i}", 5, 1.0, True, "Retail", 1 if i < 3 else 0) for i in range(10)]
    prior = feats(P).assign(inactive_30=[1 if i < 6 else 0 for i in range(10)],
                            inactive_60=[1 if i < 4 else 0 for i in range(10)])
    b30, _ = band_rates(prior, EDGES, 10, "inactive_30")
    b60, _ = band_rates(prior, EDGES, 10, "inactive_60")
    b90, _ = band_rates(prior, EDGES, 10)
    assert (b30["Normal"]["rate"], b60["Normal"]["rate"], b90["Normal"]["rate"]) == (0.6, 0.4, 0.3)  # shrinks with time
    assert band_rates(prior, EDGES, 11, "inactive_30") == ({}, {})  # group below the minimum: no rate, no guess
    now = feats([("C-00001", 5, 1.0, True, "Retail", None)])
    rev, _ = build_revenue(_book(), AS_OF, now, [(AS_OF - timedelta(days=95), prior)], DEFS, EDGES)
    c = rev["customers"]
    assert (c["time_to_churn_30"][0], c["time_to_churn_60"][0], c["time_to_churn_share"][0]) == (0.6, 0.4, 0.3)
    assert rev["time_to_churn_dates"] == {h: str(AS_OF - timedelta(days=95)) for h in ("30", "60", "90")}
    # a prior date too recent for the 60 and 90 day windows still serves the 30-day horizon
    recent = prior.assign(inactive_60=None, inactive_90=None)
    rev2, _ = build_revenue(_book(), AS_OF, now, [(AS_OF - timedelta(days=40), recent)], DEFS, EDGES)
    assert rev2["customers"]["time_to_churn_30"][0] == 0.6 and rev2["customers"]["time_to_churn_60"][0] is None
    assert rev2["customers"]["time_to_churn_share"][0] is None
