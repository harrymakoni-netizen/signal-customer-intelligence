"""Monthly churn into dormancy: hand-computed months, per-account-type thresholds, sparse-history flag, privacy."""

from datetime import date, timedelta

import duckdb
import pandas as pd

from engine.definitions import load_definitions
from engine.trends import compute_trends, month_points

DEFS = load_definitions()
D0 = date(2025, 1, 1)


def _con(rows):
    con = duckdb.connect()
    con.register("t", pd.DataFrame(rows, columns=["customer_id", "txn_date", "currency", "is_activity"]))
    con.execute("CREATE VIEW canon AS SELECT customer_id, CAST(txn_date AS DATE) AS txn_date, currency, is_activity FROM t")
    return con


def _steady(prefix, n, ccy="USD", until=210, step=3):
    return [(f"{prefix}{i}", D0 + timedelta(days=k), ccy, True) for i in range(n) for k in range(0, until, step)]


def _stops_31_jan(prefix, n, ccy="USD"):
    return [(f"{prefix}{i}", D0 + timedelta(days=k), ccy, True) for i in range(n) for k in range(0, 31, 3)] + \
           [(f"{prefix}{i}", date(2025, 1, 31), ccy, True) for i in range(n)]


def _by(r):
    return {p["month"]: p for p in r["points"]}


def test_month_points_start_after_the_threshold_and_end_at_the_data_end():
    pts = month_points(date(2025, 1, 1), date(2025, 7, 20), 90)
    assert pts[0] == (date(2025, 3, 31), date(2025, 4, 30))  # 1 Jan + 90 days = 1 Apr: April is the first month
    assert pts[-1] == (date(2025, 6, 30), date(2025, 7, 20)) and len(pts) == 4


def test_hand_computed_month_may_2025():
    # 20 customers transact every 3 days to the end of July; 15 stop on 31 Jan.
    # 30 Apr: the 15 have been silent 89 days, so they are active at the start of May.
    # 31 May: silent 120 days >= 90, so all 15 cross their threshold during May.
    # churn rate (May) = 15 / (20 + 15) = 0.4286
    r = compute_trends(_con(_steady("A", 20) + _stops_31_jan("L", 15)), None, D0, date(2025, 7, 31), ["currency"], DEFS)
    may = _by(r)["2025-05"]["all"]
    assert may["active_start"]["value"] == 35 and may["newly_dormant"]["value"] == 15
    assert may["churn_rate"] == round(15 / 35, 4)
    assert may["dormant"]["value"] == 15 and may["share_dormant"] == round(15 / 35, 4)
    apr, jun = _by(r)["2025-04"]["all"], _by(r)["2025-06"]["all"]
    assert apr["newly_dormant"]["suppressed"] and apr["churn_rate"] is None  # nobody crossed in April
    assert jun["active_start"]["value"] == 20 and jun["newly_dormant"]["suppressed"]  # the 15 were already dormant


def test_savings_customers_use_180_days():
    rows = _steady("A", 20) + _stops_31_jan("S", 15)
    attrs = pd.DataFrame({"customer_id": [f"S{i}" for i in range(15)] + [f"A{i}" for i in range(20)],
                          "account_type": ["Savings Account"] * 15 + ["Current Account"] * 20})
    r = compute_trends(_con(rows), attrs, D0, date(2025, 8, 31), ["currency"], DEFS)
    by = _by(r)
    assert by["2025-05"]["all"]["newly_dormant"]["suppressed"]  # 120 days silent is not dormant for savings
    assert by["2025-07"]["all"]["newly_dormant"]["value"] == 15  # 31 Jan + 180 days = 30 Jul
    assert r["thresholds"]["used_per_customer"] is True


def test_returned_customers_and_currency_split():
    back = [(f"R{i}", date(2025, 6, 10), "ZWG", True) for i in range(12)]
    rows = (_steady("A", 20, "USD") + _stops_31_jan("U", 10, "USD") + _stops_31_jan("L", 15, "ZWG")
            + _stops_31_jan("R", 12, "ZWG") + back)
    r = compute_trends(_con(rows), None, D0, date(2025, 7, 31), ["currency"], DEFS)
    jun = _by(r)["2025-06"]
    assert jun["all"]["returned"]["value"] == 10  # 12 returned, rounded to the nearest 5
    may = _by(r)["2025-05"]["by"]["currency"]
    assert may["ZWG"]["newly_dormant"]["value"] == 25 and may["ZWG"]["churn_rate"] == round(27 / 27, 4)
    assert may["USD"]["newly_dormant"]["value"] == 10 and may["USD"]["churn_rate"] == round(10 / 30, 4)


def test_one_small_group_hides_the_other_so_it_cannot_be_recovered():
    rows = _steady("A", 20, "USD") + _stops_31_jan("L", 15, "ZWG")
    may = _by(compute_trends(_con(rows), None, D0, date(2025, 7, 31), ["currency"], DEFS))["2025-05"]["by"]["currency"]
    assert may["USD"]["newly_dormant"]["suppressed"] and may["ZWG"]["newly_dormant"].get("secondary")
    assert may["ZWG"]["churn_rate"] is None


def test_no_data_after_the_month_end_is_used():
    rows = _steady("A", 20) + [("LATE", date(2025, 6, 15), "USD", True)]
    r = compute_trends(_con(rows), None, D0, date(2025, 7, 31), ["currency"], DEFS)
    assert _by(r)["2025-05"]["all"]["known"]["value"] == 20 and _by(r)["2025-06"]["all"]["known"]["value"] == 20


def test_leading_months_with_one_row_per_customer_are_marked_sparse():
    # Jan-Apr: one row per customer per month; from May: a row every 3 days
    rows = [(f"A{i}", date(2025, m, 15), "USD", True) for i in range(30) for m in range(1, 5)]
    rows += [(f"A{i}", date(2025, 5, 1) + timedelta(days=k), "USD", True) for i in range(30) for k in range(0, 120, 3)]
    r = compute_trends(_con(rows), None, D0, date(2025, 8, 31), ["currency"], DEFS)
    assert _by(r)["2025-04"]["sparse"] and not _by(r)["2025-05"]["sparse"]
    assert r["first_full_month"] == "2025-05"
