"""Business definitions: one unit test per tariff rule, thresholds by account type, tiers, alert stages."""

import json

import pandas as pd
import pytest

from engine.definitions import (alert_stage, load_definitions, monthly_rules, rule_for, tariff_fee, threshold_for,
                                time_to_churn_text, unusual, value_tiers)

D = load_definitions()
R = {r["id"]: r for r in D["tariffs"]["rules"]}


# ----------------------------------------------------------------------------- one test per tariff rule
@pytest.mark.parametrize("amount,fee", [(100, 2.0), (10_000, 200.0)])
def test_zig_otc_cash_withdrawal_2pct_no_cap(amount, fee):
    assert tariff_fee(R["zig_otc_cash_withdrawal"], amount) == fee


def test_zig_ledger_fee_has_no_amount_so_nothing_is_estimated():
    assert R["zig_ledger_fee"]["status"] == "amount missing" and tariff_fee(R["zig_ledger_fee"], 1000) == 0
    assert R["zig_ledger_fee"] not in monthly_rules(D)


@pytest.mark.parametrize("amount,fee", [(1000, 50.0), (10_000, 100.0), (100_000, 375.0)])
def test_zig_transfer_1pct_min_50_max_375(amount, fee):
    assert tariff_fee(R["zig_transfer"], amount) == fee


@pytest.mark.parametrize("amount,fee", [(1000, 125.0), (10_000, 250.0), (100_000, 1250.0)])
def test_zig_rtgs_2_5pct_min_125_max_1250(amount, fee):
    assert tariff_fee(R["zig_rtgs"], amount) == fee


@pytest.mark.parametrize("amount,fee", [(1000, 15.0), (100_000, 500.0)])
def test_zig_pos_zimswitch_1_5pct_max_500(amount, fee):
    assert tariff_fee(R["zig_pos_zimswitch"], amount) == fee


@pytest.mark.parametrize("amount,fee", [(1000, 30.0), (1_000_000, 30_000.0)])
def test_zig_zipit_3pct_no_cap(amount, fee):
    assert tariff_fee(R["zig_zipit"], amount) == fee


@pytest.mark.parametrize("amount,fee", [(1000, 25.0), (100_000, 175.0)])
def test_zig_bank_to_wallet_2_5pct_max_175(amount, fee):
    assert tariff_fee(R["zig_bank_to_wallet"], amount) == fee


@pytest.mark.parametrize("amount,fee", [(100, 1.0), (10_000, 15.0)])
def test_usd_zimra_transfer_1pct_max_15(amount, fee):
    assert tariff_fee(R["usd_zimra_transfer"], amount) == fee


@pytest.mark.parametrize("amount,fee", [(100, 2.0), (5000, 20.0)])
def test_usd_internet_banking_bill_payment_2pct_max_20(amount, fee):
    assert tariff_fee(R["usd_ib_bill_payment"], amount) == fee


@pytest.mark.parametrize("amount,fee", [(100, 1.5), (5000, 20.0)])
def test_usd_pos_zimswitch_1_5pct_max_20(amount, fee):
    assert tariff_fee(R["usd_pos_zimswitch"], amount) == fee


@pytest.mark.parametrize("amount,fee", [(50, 3.0), (1000, 30.0), (10_000, 100.0)])
def test_usd_prepaid_visa_atm_3pct_min_3_max_100(amount, fee):
    assert tariff_fee(R["usd_prepaid_visa_atm"], amount) == fee


@pytest.mark.parametrize("amount,fee", [(50, 2.0), (1000, 20.0), (50_000, 200.0)])
def test_usd_prepaid_visa_online_2pct_min_2_max_200(amount, fee):
    assert tariff_fee(R["usd_prepaid_visa_online"], amount) == fee


def test_usd_prepaid_visa_monthly_2_50_for_card_holders():
    r = R["usd_prepaid_visa_monthly"]
    assert r["fixed"] == 2.5 and r["basis"] == "monthly" and r in monthly_rules(D)
    assert tariff_fee(r, 1000) == 0  # not a per-transaction fee


def test_usd_prepaid_visa_issuance_5_is_one_off_and_not_in_the_annual_estimate():
    r = R["usd_prepaid_visa_issuance"]
    assert r["fixed"] == 5.0 and r["basis"] == "one_off" and r not in monthly_rules(D)


def test_every_rule_has_a_status_and_the_unclear_ones_are_assumptions():
    assert {r["status"] for r in D["tariffs"]["rules"]} <= {"stated", "assumption", "amount missing"}
    assert R["zig_pos_zimswitch"]["status"] == "assumption" and R["usd_pos_zimswitch"]["status"] == "assumption"


def test_rule_lookup_by_type_and_currency():
    assert rule_for("POS_PURCHASE", "ZWG", D)["id"] == "zig_pos_zimswitch"
    assert rule_for("POS_PURCHASE", "USD", D)["id"] == "usd_pos_zimswitch"
    assert rule_for("POS_PURCHASE", "ZAR", D)["id"] == "usd_pos_zimswitch"  # other currencies: USD tariff (assumption)
    assert rule_for("CASH_DEPOSIT", "USD", D) is None and rule_for("FOREX_PURCHASE", "ZWG", D) is None


# ----------------------------------------------------------------------------- thresholds, tiers, alerts
def test_thresholds_by_account_type_from_clause_19():
    assert threshold_for("Current Account", D) == 90 and threshold_for("savings", D) == 180
    assert threshold_for("Tobacco Farmers Account", D) == 360 and threshold_for(None, D) == 90
    assert threshold_for("Call Deposit", D) == 90  # not listed: default


def test_override_file_changes_a_threshold(tmp_path):
    p = tmp_path / "o.json"
    p.write_text(json.dumps({"dormancy": {"by_account_type": {"savings": 365}}}))
    d = load_definitions(p)
    assert threshold_for("savings", d) == 365 and threshold_for("current", d) == 90


def test_value_tiers_top_10_high_next_30_mid():
    t = value_tiers(pd.Series(range(100, 0, -1), dtype=float), D)
    assert (t == "High").sum() == 10 and (t == "Mid").sum() == 30 and (t == "Standard").sum() == 60
    assert t.iloc[0] == "High" and t.iloc[-1] == "Standard"


@pytest.mark.parametrize("silent,stage", [(10, None), (29, None), (30, "Early warning"), (59, "Early warning"),
                                          (60, "At risk"), (89, "At risk"), (90, "Dormant"), (119, "Dormant"),
                                          (120, None)])
def test_alert_stages_for_a_90_day_threshold(silent, stage):
    # Early warning at 30 days silent, At risk at 60, Dormant at 90 (then only for the next 30 days)
    assert alert_stage(silent, 90, 1.0, D) == stage
    assert alert_stage(silent, 90, None, D) == stage  # the overdue ratio no longer decides a stage


def test_alert_stages_follow_the_customer_threshold_in_thirds():
    from engine.definitions import stage_days
    assert stage_days(90, D) == (30, 60) and stage_days(180, D) == (60, 120) and stage_days(360, D) == (120, 240)
    assert [alert_stage(n, 180, 1.0, D) for n in (59, 60, 119, 120, 179, 180, 209, 210)] == [
        None, "Early warning", "Early warning", "At risk", "At risk", "Dormant", "Dormant", None]
    assert alert_stage(239, 360, 1.0, D) == "Early warning" and alert_stage(240, 360, 1.0, D) == "At risk"
    assert unusual(2.0, D) and not unusual(1.9, D) and not unusual(None, D)


def test_time_to_churn_wording():
    assert time_to_churn_text(0.437, D) == "Of customers like this one, 44% were still silent 90 more days later."
    assert time_to_churn_text(0.7, D, 30) == "Of customers like this one, 70% were still silent 30 more days later."
    assert time_to_churn_text(None, D, 60) == "Not enough similar customers to say for 60 more days."
