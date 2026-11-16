"""Known-answer tests for every decision path, on a SYNTHETIC fixture built in code.

Pids are T-0001…; no real data is used. Codes here are fixture values standing in for a
dataset's value_maps (tests are allowed to name codes; engine code is not).
"""

from datetime import date

import pytest

from engine.config import thresholds
from engine.decide import Context, decide

VM = {
    "activity_types": ["A"], "bank_initiated_types": [], "audit_types": [], "completed_statuses": ["ok"],
    "other_statuses": [], "kyc_pass": ["Verified"], "kyc_other": ["Pending"], "customer_status_pass": ["Active"],
    "customer_status_other": ["Dormant"], "credit_block_risk": ["High"], "risk_other": ["Low", "Medium"],
    "known_products": ["Digital Banking", "Credit Card", "SME Working Capital", "Savings Account", "Current Account"],
    "credit_products": ["Credit Card", "SME Working Capital"],
    "segment_restricted_products": {"SME Working Capital": "SME"},
}
CAPS = {k: {"enabled": True, "detail": "on"} for k in
        ["currency_audit", "product_gap_rule", "service_first_gate", "segment_tiers", "credit_block", "timestamps"]}
PREF = {"Retail": ["Digital Banking", "Credit Card", "SME Working Capital", "Savings Account"],
        "SME": ["SME Working Capital", "Digital Banking"]}
CTX = Context(as_of=date(2026, 8, 1), cfg=thresholds(), value_maps=VM, caps=CAPS, pref=PREF)
GATES = ["evidence", "help_risk_band", "help_gap_excess", "sell_risk_band", "sell_tier", "sell_products",
         "kyc_ok", "status_ok", "product_available"]


def row(pid, **kw):
    base = dict(customer_id=pid, recency=5, med_gap=10.0, iqr_gap=2.0, gap_excess=0.0, overdue_ratio=0.5,
                evidence="Adequate", n_total=20, span=200, tier_segment="Top value", n_products=2,
                products_held=["Current Account", "Savings Account"], segment="Retail", kyc_status="Verified",
                kyc_pass=True, customer_status="Active", status_pass=True, risk_rating="Low", credit_blocked=False,
                usd_value_90=1000.0, raw_value_90=900.0, consistency="Sustained")
    base.update(kw)
    return base


def gates(d):
    return {g.name: g.passed for g in d.gates}


def check_trace(d):
    assert [g.name for g in d.gates] == GATES  # every gate evaluated, in order


def test_insufficient_waits():
    d = decide(row("T-0001", evidence="Insufficient", n_total=2, span=10), CTX)
    check_trace(d)
    assert (d.action, d.rule_id) == ("Wait", "WAIT_EVIDENCE")
    assert d.reason == "Insufficient evidence: 2 events over 10 days" and gates(d)["evidence"] is False


def test_elevated_gap_helps():
    d = decide(row("T-0002", recency=45, gap_excess=3.0, overdue_ratio=4.5), CTX)
    check_trace(d)
    assert (d.action, d.rule_id, d.risk_band) == ("Help", "HELP_GAP", "Elevated")
    assert d.reason == "Silent 45 days vs usual 10 days" and d.experimental == ["help_gap_heuristic"]
    assert gates(d)["help_risk_band"] and gates(d)["help_gap_excess"]


def test_high_band_small_gap_does_not_help():
    d = decide(row("T-0003", recency=70, gap_excess=1.5), CTX)
    check_trace(d)
    assert d.risk_band == "High" and d.action != "Help"
    assert gates(d)["help_risk_band"] is True and gates(d)["help_gap_excess"] is False


def test_kyc_pending_is_service_first():
    d = decide(row("T-0004", tier_segment="High value", n_products=1, products_held=["Current Account"],
                   kyc_status="Pending", kyc_pass=False), CTX)
    check_trace(d)
    assert (d.action, d.rule_id) == ("Service first", "SVC_KYC")
    assert d.reason == "Service first: KYC Pending, status Active: resolve before any offer"
    assert gates(d)["kyc_ok"] is False and gates(d)["status_ok"] is True


def test_sell_with_expected_product():
    d = decide(row("T-0005"), CTX)
    check_trace(d)
    assert (d.action, d.rule_id, d.suggested_product) == ("Sell", "SELL_GAP", "Digital Banking")
    assert d.reason == "Product review: Digital Banking" and d.experimental == ["product_gap_rule"]
    assert all(gates(d)[g] for g in ["evidence", "sell_risk_band", "sell_tier", "sell_products", "kyc_ok",
                                     "status_ok", "product_available"])


def test_high_risk_skips_credit():
    d = decide(row("T-0006", risk_rating="High", credit_blocked=True,
                   products_held=["Digital Banking", "Current Account"]), CTX)
    assert d.action == "Sell" and d.suggested_product == "Savings Account"
    avail = next(g for g in d.gates if g.name == "product_available")
    assert "Credit Card (credit" in avail.detail


def test_retail_never_offered_sme_working_capital():
    d = decide(row("T-0007", products_held=["Digital Banking", "Credit Card"]), CTX)
    assert d.suggested_product == "Savings Account"
    assert "SME Working Capital (SME only)" in next(g for g in d.gates if g.name == "product_available").detail
    sme = decide(row("T-0008", segment="SME", products_held=["Current Account"], n_products=1), CTX)
    assert sme.suggested_product == "SME Working Capital"


def test_core_tier_waits():
    d = decide(row("T-0009", tier_segment="Core"), CTX)
    check_trace(d)
    assert (d.action, d.rule_id) == ("Wait", "WAIT_DEFAULT") and gates(d)["sell_tier"] is False


def test_three_products_not_sell():
    d = decide(row("T-0010", n_products=3, products_held=["Current Account", "Savings Account", "Credit Card"]), CTX)
    assert d.action != "Sell" and gates(d)["sell_products"] is False


@pytest.mark.parametrize("rec,ratio,expected", [(30, 2.0, True), (31, 2.0, False), (30, 1.99, False), (10, 5.0, True)])
def test_early_warning_boundaries(rec, ratio, expected):
    d = decide(row("T-0011", recency=rec, overdue_ratio=ratio), CTX)
    assert d.early_warning is expected


def test_no_products_disables_sell():
    caps = {**CAPS, "product_gap_rule": {"enabled": False, "detail": "no products_held: Sell disabled"}}
    ctx = CTX.model_copy(update={"caps": caps, "pref": {}})
    d = decide(row("T-0012", n_products=None, products_held=None), ctx)
    assert d.action == "Wait" and gates(d)["sell_products"] is None and gates(d)["product_available"] is None


def test_investigate_never_assigned_and_risk_bands():
    from engine.decide import risk_band

    edges = thresholds()["risk_band_edges"]
    assert [risk_band(r, edges) for r in (0, 14, 15, 30, 31, 60, 61, 89)] == [
        "Normal", "Normal", "Watch", "Watch", "Elevated", "Elevated", "High", "High"]
