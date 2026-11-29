"""Product fit rules (engine/decide.py product_fits) and the offers.json outputs built from them."""

import json

import pytest

from engine.decide import product_fits
from engine.definitions import load_definitions
from engine.paths import ROOT

DEFS = load_definitions()
CAT, ST = DEFS["products"]["catalogue"], DEFS["products"]["settings"]


def facts(**kw):
    base = dict(held=set(), segment="Retail", tier=None, tenure_years=None, digital_used=True, forex_n=0,
                forex_share=0.0, income=False, balance_usd=0.0, credit_blocked=False, kyc_pass=True,
                restricted=False, open_issue=False)
    base.update(kw)
    return base


def names(r, key="offers"):
    return [x["product"] for x in r[key]]


def test_catalogue_is_the_ten_extract_products_with_bancabc_display_names():
    assert [p["name"] for p in CAT] == [
        "Digital Banking", "Savings Account", "Fixed Deposit", "Current Account", "Foreign Currency Account",
        "Personal Loan", "Mortgage", "Credit Card", "SME Working Capital", "Call Deposit"]
    by = {p["name"]: p["display_name"] for p in CAT}
    assert by["Digital Banking"] == "A360 Super App, Ally bill payments, USSD *242#"
    assert by["Fixed Deposit"] == "Fixed Deposit / Save & Invest"
    assert all(p["source_url"] is None for p in CAT)  # no source file in the repository: nothing is invented


def test_savings_gap_digital_gap_and_never_what_is_already_held():
    r = product_fits(facts(held={"Current Account"}, digital_used=False), CAT, ST)
    assert set(names(r)) == {"Savings Account", "Digital Banking"}
    r = product_fits(facts(held={"Current Account", "Savings Account", "Digital Banking"}, digital_used=False), CAT, ST)
    assert names(r) == []


def test_balance_rules_need_a_balance_and_never_fire_without_one():
    assert "Fixed Deposit" in names(product_fits(facts(balance_usd=ST["fd_min_balance_usd"]), CAT, ST))
    assert "Call Deposit" not in names(product_fits(facts(balance_usd=ST["fd_min_balance_usd"]), CAT, ST))
    assert "Call Deposit" in names(product_fits(facts(balance_usd=ST["call_min_balance_usd"]), CAT, ST))
    assert names(product_fits(facts(balance_usd=None), CAT, ST)) == []  # not assessable


def test_credit_products_are_held_back_when_risk_status_or_kyc_block_them():
    f = dict(tier="High", tenure_years=10.0, income=True, segment="SME")
    ok = product_fits(facts(**f), CAT, ST)
    assert {"Mortgage", "Credit Card", "Personal Loan", "SME Working Capital"} <= set(names(ok))
    for kw, why in (({"credit_blocked": True}, "credit risk"), ({"credit_blocked": None}, "credit risk"),
                    ({"restricted": True}, "restricted"), ({"kyc_pass": False}, "KYC")):
        r = product_fits(facts(**f, **kw), CAT, ST)
        assert not {"Mortgage", "Credit Card", "Personal Loan", "SME Working Capital"} & set(names(r))
        b = {x["product"]: x for x in r["blocked"]}
        assert set(b) >= {"Mortgage", "Credit Card", "Personal Loan", "SME Working Capital"}
        assert why in b["Mortgage"]["reason"] and b["Mortgage"]["would_fit"]


def test_an_open_complaint_blocks_every_offer_and_keeps_them_visible():
    r = product_fits(facts(held={"Current Account"}, digital_used=False, open_issue=True), CAT, ST)
    assert r["offers"] == []
    assert set(names(r, "blocked")) == {"Savings Account", "Digital Banking"}
    assert all("complaint" in x["reason"] for x in r["blocked"])


def test_sme_working_capital_is_for_the_sme_segment_only_and_inactive_products_are_skipped():
    assert "SME Working Capital" in names(product_fits(facts(segment=ST["sme_segment"]), CAT, ST))
    assert "SME Working Capital" not in names(product_fits(facts(segment="Retail"), CAT, ST))
    off = [dict(p, active=False) if p["name"] == "Savings Account" else p for p in CAT]
    assert "Savings Account" not in names(product_fits(facts(held={"Current Account"}), off, ST))


@pytest.mark.parametrize("ds,date", [("demo_bank", "2026-07-31"), ("bancabc_2026", "2026-08-01")])
def test_offers_json_never_offers_a_held_product_and_every_reason_is_plain(ds, date):
    o = json.loads((ROOT / "outputs" / "engine" / ds / date / "offers.json").read_text())
    prof = json.loads((ROOT / "outputs" / "engine" / ds / date / "profiles.json").read_text())
    held = {pid: {prof["products"][i] for i in row[2]} for pid, row in prof["byPid"].items()}
    assert o["byPid"]
    for pid, (offers, blocked) in o["byPid"].items():
        for ix, reason, *_ in offers + blocked:
            assert o["products"][ix] not in held.get(pid, set())
            assert reason and not any(w in reason.lower() for w in ("probability", "auc", "score"))
