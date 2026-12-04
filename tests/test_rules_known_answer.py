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
    "customer_status_other": ["Dormant", "Restricted"], "restricted": ["Restricted"], "credit_block_risk": ["High"], "risk_other": ["Low", "Medium"],
    "known_products": ["Digital Banking", "Credit Card", "SME Working Capital", "Savings Account", "Current Account"],
    "credit_products": ["Credit Card", "SME Working Capital"],
    "segment_restricted_products": {"SME Working Capital": "SME"},
}
CAPS = {k: {"enabled": True, "detail": "on"} for k in
        ["currency_audit", "product_gap_rule", "service_first_gate", "segment_tiers", "credit_block", "timestamps",
          "investigate_rule"]}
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


# ---- Stage C: INVESTIGATE_RESTRICTED_ACTIVE and the restriction caution on Help ----

RESTRICTED = dict(customer_status="Restricted", status_pass=False)


def test_restricted_recent_otherwise_wait_investigates():
    d = decide(row("T-0101", recency=12, tier_segment="Core", **RESTRICTED), CTX)
    assert (d.action, d.rule_id) == ("Investigate", "INVESTIGATE_RESTRICTED_ACTIVE")
    assert d.reason == ("Restricted account with customer activity 12 days ago: "
                        "verify the restriction's scope and enforcement")
    assert d.experimental == ["investigate_restricted_active"] and d.suggested_product is None
    assert gates(d)["account_restriction"] is False and gates(d)["investigate_recent_activity"] is True


def test_restricted_boundary_30_days():
    assert decide(row("T-0102", recency=30, tier_segment="Core", **RESTRICTED), CTX).action == "Investigate"
    assert decide(row("T-0103", recency=31, tier_segment="Core", **RESTRICTED), CTX).action == "Wait"


def test_restricted_help_path_stays_help_with_failed_gate():
    d = decide(row("T-0104", recency=45, gap_excess=3.0, **RESTRICTED), CTX)
    assert (d.action, d.rule_id) == ("Help", "HELP_GAP")
    g = next(g for g in d.gates if g.name == "account_restriction")
    assert g.passed is False and g.detail.endswith("Check restriction scope before contact")


def test_restricted_old_activity_waits():
    d = decide(row("T-0105", recency=45, gap_excess=0.5, **RESTRICTED), CTX)
    assert d.action == "Wait" and d.rule_id == "WAIT_DEFAULT"


def test_active_recent_not_investigate():
    d = decide(row("T-0106", recency=12, tier_segment="Core"), CTX)
    check_trace(d)
    assert d.action == "Wait"


def test_restricted_sell_candidate_stays_service_first():
    d = decide(row("T-0107", tier_segment="High value", n_products=1, products_held=["Current Account"], **RESTRICTED), CTX)
    assert d.action == "Service first"  # Investigate never takes from Help, Service first or Sell


def test_missing_customer_status_turns_investigate_off():
    caps = {**CAPS, "investigate_rule": {"enabled": False, "detail": "no customer_status: Investigate rule off"}}
    ctx = CTX.model_copy(update={"caps": caps})
    d = decide(row("T-0108", recency=12, tier_segment="Core", customer_status=None, status_pass=None), ctx)
    assert d.action == "Wait"
    d2 = decide(row("T-0109", recency=12, tier_segment="Core", **RESTRICTED), ctx)
    assert d2.action == "Wait"  # capability off: no Investigate even if a status were present


def test_capability_reports_missing_customer_status():
    from engine.ingest import capabilities
    from engine.config import load_dataset

    ds = load_dataset("datasets/bancabc_2026.yaml")
    assert capabilities(ds)["investigate_rule"]["enabled"] is True
    cols = {k: v for k, v in ds.customer_columns.items() if k != "customer_status"}
    off = capabilities(ds.model_copy(update={"customer_columns": cols}))["investigate_rule"]
    assert off["enabled"] is False and "no customer_status" in off["detail"]


# ---- J3: what would change this decision (every statement verified by re-running decide) ----

from engine.decide import counterfactuals, silence_features  # noqa: E402


def _check(r, ctx=CTX):
    base = decide(r, ctx)
    cfs = counterfactuals(r, ctx, base)
    for c in cfs:
        if c["to"] is None:  # leaves the eligible list: recency reaches the horizon
            assert c["change"]["recency"] >= ctx.cfg["horizon_days"]
        else:
            again = decide({**r, **c["change"]}, ctx)
            assert again.action == c["to"] != base.action, c["text"]
    return base, cfs


def test_cf_wait_becomes_help_with_more_silence():
    r = row("T-0201", recency=20, med_gap=10.0, iqr_gap=2.0, gap_excess=5.0, tier_segment="Core")
    base, cfs = _check(r)
    assert base.action == "Wait"
    s = next(c for c in cfs if c["driver"] == "silence")
    assert s["to"] == "Help" and s["change"]["recency"] == 31 and s["text"] == "Becomes Help if silent 11 more days"
    # minimality: one day less is still not Help
    assert decide({**r, **silence_features(30, 10.0, 2.0, 2.5)}, CTX).action != "Help"


def test_cf_service_first_becomes_sell_if_kyc_verified():
    r = row("T-0202", tier_segment="High value", n_products=1, products_held=["Current Account"],
            kyc_status="Pending", kyc_pass=False)
    base, cfs = _check(r)
    assert base.action == "Service first"
    assert any(c["driver"] == "kyc" and c["to"] == "Sell" and c["text"] == "Becomes Sell if KYC is Verified" for c in cfs)


def test_cf_investigate_leaves_if_restriction_lifted_or_31_days():
    r = row("T-0203", recency=12, med_gap=40.0, iqr_gap=10.0, tier_segment="Core", customer_status="Restricted",
            status_pass=False)
    base, cfs = _check(r)
    assert base.action == "Investigate"
    texts = {c["text"] for c in cfs}
    assert "Becomes Wait if silent 19 more days" in texts  # 31 days: outside the investigate window
    assert "Becomes Wait if the account status is Active (restriction lifted)" in texts


def test_cf_insufficient_evidence_more_history():
    r = row("T-0204", recency=50, gap_excess=3.0, evidence="Insufficient", n_total=2, span=10)
    base, cfs = _check(r)
    assert base.action == "Wait"
    assert any(c["driver"] == "evidence" and c["to"] == "Help" for c in cfs)


def test_cf_help_stays_until_reactivation_group():
    r = row("T-0205", recency=70, gap_excess=5.0)
    base, cfs = _check(r)
    assert base.action == "Help" and cfs[0]["to"] is None and "(reactivation group) after 20 more silent days" in cfs[0]["text"]


def test_silence_features_match_the_feature_store(synthetic_store):
    """The scalar helper reproduces features._derive for the generated synthetic feature store."""
    from engine.features import build_features
    f = build_features("2025-10-02", store=synthetic_store, cache=False)
    e = f[f["eligible"]].head(2000)
    for r in e.to_dict("records"):
        med = None if r["med_gap"] != r["med_gap"] else r["med_gap"]
        iqr = None if r["iqr_gap"] != r["iqr_gap"] else r["iqr_gap"]
        sf = silence_features(int(r["recency"]), med, iqr, float(r["floor"]))
        assert sf["gap_excess"] == pytest.approx(r["gap_excess"]) and sf["overdue_ratio"] == pytest.approx(r["overdue_ratio"])


# ------------------------------------------------------------- rule 6: an open service issue comes first
SVC_CTX = CTX.model_copy(update=dict(service_known=True, open_issues={"T-0901": ["complaint", "2026-07-20"],
                                                                     "T-0902": ["card blocked", "2026-06-01"],
                                                                     "T-0903": ["fee dispute", "2026-07-30"]}))


def test_open_issue_blocks_sell():
    r = row("T-0901", tier_segment="High value", n_products=1, products_held=["Current Account"])
    assert decide(r, CTX).action == "Sell"
    d = decide(r, SVC_CTX)
    assert (d.action, d.rule_id, d.suggested_product) == ("Service first", "SVC_OPEN_ISSUE", None)
    assert d.reason == "Unresolved complaint since 20 July 2026: resolve it first; no product offer yet."
    assert gates(d)["open_service_issue"] is False


def test_open_issue_turns_help_into_fix_first():
    d = decide(row("T-0902", recency=45, gap_excess=3.0, overdue_ratio=4.5), SVC_CTX)
    assert (d.action, d.rule_id) == ("Service first", "SVC_OPEN_ISSUE")
    assert d.reason == ("Unresolved card blocked since 1 June 2026: resolve it first, then check in "
                        "(silent 45 days vs usual 10 days). No product offer.")


def test_open_issue_leaves_wait_and_customers_without_issues():
    assert decide(row("T-0903", tier_segment="Core"), SVC_CTX).action == "Wait"
    d = decide(row("T-0904", recency=45, gap_excess=3.0, overdue_ratio=4.5), SVC_CTX)
    assert d.action == "Help" and gates(d)["open_service_issue"] is True


def test_open_issue_gate_absent_without_service_file():
    d = decide(row("T-0901", tier_segment="High value", n_products=1, products_held=["Current Account"]), CTX)
    assert "open_service_issue" not in gates(d)
