"""Stage I data-ready modules: known answers on small fixtures, ON end to end on synthetic_rich, correctly OFF
(with the right reasons) on demo_bank, and the synthetic demo bank regression counts unchanged."""

import json
from datetime import date, timedelta

import duckdb
import pandas as pd
import pytest

from engine.decide import Context, decide
from engine.modules import balance_consistency, channel_shift, fee_tax, merchant_lapse, onboarding_status, recurring
from engine.schema import ChannelShiftConfig
from engine.paths import ROOT

D0 = date(2025, 1, 1)


class FakeStore:
    """Just enough of engine.features.Store for the module SQL: a `canon` view and ds.mapped()."""

    def __init__(self, rows, mapped, credit=(), debit=(), *, shift=None, merchant_types=()):
        self.con = duckdb.connect()
        df = pd.DataFrame(rows)
        self.con.register("canon_df", df)
        self.con.execute("CREATE VIEW canon AS SELECT * FROM canon_df")
        vm = type("VM", (), {"credit_codes": list(credit), "debit_codes": list(debit)})()
        self.ds = type("DS", (), {"mapped": staticmethod(lambda f: f in mapped), "engineering_test_only": True,
                                  "value_maps": vm, "channel_shift": shift,
                                  "merchant_activity_types": list(merchant_types)})()

    def usd(self):
        return "amount_native"


def tx(cid, day, amt=10.0, payee=None, fee_for=None, tax=0.0, bal=None, act=True, seq=[0]):
    seq[0] += 1
    return {"customer_id": cid, "txn_date": D0 + timedelta(days=day), "txn_seq": seq[0], "amount_native": amt,
            "payee_id": payee, "fee_for_txn_id": fee_for, "tax_amount": tax, "balance_after": bal,
            "is_activity": act, "is_completed": True}


def test_recurring_missed_only_while_other_activity_continues():
    rows = [tx("A", d, payee="P1") for d in (0, 30, 60, 90)] + [tx("A", 135)]           # missed, still active
    rows += [tx("B", d, payee="P1") for d in (0, 30, 60, 90)] + [tx("B", 100)]          # stopped everything
    rows += [tx("C", d, payee="P2") for d in (0, 10, 60, 90)] + [tx("C", 135)]          # not regular
    r = recurring(FakeStore(rows, {"payee_id"}), D0 + timedelta(days=140)).set_index("customer_id")
    assert set(r.index) == {"A", "B"}
    assert bool(r.at["A", "recurring_missed"]) and r.at["A", "days_overdue"] == 20
    assert not bool(r.at["B", "recurring_missed"])


def test_balance_consistency_and_fee_burden():
    good = [tx("A", 1, 10, bal=100), tx("A", 2, 10, bal=90), tx("A", 3, 5, bal=95), tx("A", 4, 1, bal=94)]
    assert balance_consistency(FakeStore(good, {"balance_after"})) == (3, 3)
    bad = good + [tx("A", 5, 10, bal=50)]
    assert balance_consistency(FakeStore(bad, {"balance_after"})) == (3, 4)
    rows = [tx("A", 80, 100.0), tx("A", 80, 2.0, fee_for="X1", act=False)]
    ft = fee_tax(FakeStore(rows, {"fee_for_txn_id"}), D0 + timedelta(days=89)).set_index("customer_id")
    assert ft.at["A", "burden_90"] == pytest.approx(0.02)


def test_onboarding_status_and_rule():
    as_of = date(2025, 10, 1)
    feats = pd.DataFrame({"onboarding_date": [as_of - timedelta(days=d) for d in [30] * 12 + [400]]})
    st = onboarding_status(feats, as_of, True)
    assert st["enabled"] and st["recent"] == 12
    off = onboarding_status(pd.DataFrame({"onboarding_date": [date(2022, 3, 1)] * 5}), as_of, True)
    assert not off["enabled"] and off["detail"] == "no customers onboarded since 2022-03-01"
    from tests.test_rules_known_answer import CTX, row
    caps = {**CTX.caps, "onboarding_module": {"enabled": True, "detail": "on"}}
    ctx = CTX.model_copy(update={"caps": caps, "as_of": as_of})
    r = row("T-0301", evidence="Insufficient", n_total=2, span=10, onboarding_date=as_of - timedelta(days=30))
    d = decide(r, ctx)
    assert (d.action, d.rule_id) == ("Wait", "ONBOARDING_CHECKIN") and d.reason.startswith("Onboarding check-in: joined 30 days ago")
    assert decide(r, CTX.model_copy(update={"as_of": as_of})).rule_id == "WAIT_EVIDENCE"  # module off


def test_recurring_gate_on_help_and_optional_rule():
    from tests.test_rules_known_answer import CTX, row
    help_row = row("T-0302", recency=45, gap_excess=3.0, recurring_missed=True, recurring_days_overdue=12)
    d = decide(help_row, CTX)
    assert d.action == "Help" and any(g.name == "recurring_payment" and g.passed is False for g in d.gates)
    wait_row = row("T-0303", recency=10, tier_segment="Core", recurring_missed=True, recurring_days_overdue=12)
    assert decide(wait_row, CTX).action == "Wait"  # optional rule off by default
    cfg = {**CTX.cfg, "modules": {**CTX.cfg["modules"], "recurring_help_rule": True}}
    d2 = decide(wait_row, CTX.model_copy(update={"cfg": cfg}))
    assert (d2.action, d2.rule_id) == ("Help", "HELP_RECURRING_STOPPED")


def _mods(ds):
    idx = json.loads((ROOT / "outputs/engine/index.json").read_text())
    e = next(x for x in idx["datasets"] if x["name"] == ds)
    return json.loads((ROOT / "outputs/engine" / ds / e["default_as_of"] / "modules.json").read_text()), e


def test_every_module_on_end_to_end_on_synthetic_rich():
    m, e = _mods("synthetic_rich")
    assert e["engineering_test_only"] is True
    assert m["label"] == "Engineering test dataset: proves the module works, not that it predicts"
    assert {x["id"]: x["enabled"] for x in m["modules"]} == {"winback": True, "onboarding": True, "recurring": True, "fee_tax": True, "balance": True,
                                                               "channel_shift": False, "merchant_lapse": False}
    assert m["winback"]["mode"] == "predictive" and m["winback"]["validation"]["pr_auc"] > 0
    assert m["onboarding"]["recent"] >= 10 and any("Recurring payment missed" in v for lines in m["evidence"].values() for v in lines)
    s = json.loads((ROOT / "outputs/engine/synthetic_rich" / e["default_as_of"] / "summary.json").read_text())
    w = json.loads((ROOT / "outputs/engine/synthetic_rich" / e["default_as_of"] / "worklist.json").read_text())
    assert "ONBOARDING_CHECKIN" in w["dicts"]["rule_id"]
    assert sum(s["actions"].values()) == s["eligible"]  # win-back never mixed into the eligible worklist


def test_modules_off_with_reasons_on_synthetic_wallet_and_counts_unchanged():
    m, e = _mods("synthetic_wallet")
    statuses = {x["id"]: x for x in m["modules"]}
    assert statuses["winback"]["enabled"] and m["winback"]["mode"] == "descriptive"
    assert statuses["onboarding"]["detail"] == "no onboarding_date field"
    assert statuses["recurring"]["detail"].startswith("only ")
    assert statuses["fee_tax"]["detail"].startswith("fee rows are not linked")
    assert statuses["balance"]["detail"].startswith("no balance_after field")
    for key in ("onboarding", "recurring", "fee_tax", "balance"):
        assert not statuses[key]["enabled"]
    assert statuses["channel_shift"]["enabled"] and statuses["merchant_lapse"]["enabled"]
    assert any(line.startswith("Channel shift:") for lines in m["evidence"].values() for line in lines)
    assert any(line.startswith("Merchant purchase gap:") for lines in m["evidence"].values() for line in lines)
    root = ROOT / "outputs/engine/synthetic_wallet" / e["default_as_of"]
    summary = json.loads((root / "summary.json").read_text())
    worklist = json.loads((root / "worklist.json").read_text())
    assert sum(summary["actions"].values()) == summary["eligible"] == len(worklist["rows"])


def test_balance_reconciliation_per_account_signed_and_time_ordered():
    """CR adds, DR subtracts, per account, ordered by txn_ts then txn_seq; within 0.01."""
    def t(acc, ts_min, amt, dc, bal, seq):
        return {"customer_id": "C-1", "account_id": acc, "txn_date": D0, "txn_ts": pd.Timestamp(D0) + pd.Timedelta(minutes=ts_min),
                "txn_seq": seq, "amount_native": amt, "dr_cr": dc, "balance_after": bal}
    rows = [
        t("A-1", 0, 100.0, "CR", 100.0, 1),
        t("A-1", 10, 30.0, "DR", 70.0, 3),     # 100 - 30 = 70: consistent
        t("A-1", 5, 20.0, "CR", 120.0, 2),     # earlier timestamp (between the two): 100 + 20 = 120, then 120 - 30 != 70
        t("A-2", 0, 50.0, "CR", 50.0, 4),      # another account: its first row has no predecessor
        t("A-2", 1, 50.0, "DR", 0.004, 5),     # 50 - 50 = 0 within 0.01
        t("A-2", 2, 10.0, "DR", 10.0, 6),      # wrong sign: a debit cannot raise the balance
    ]
    mapped = {"balance_after", "account_id", "dr_cr", "txn_ts"}
    consistent, pairs = balance_consistency(FakeStore(rows, mapped, credit=["CR"], debit=["DR"]))
    assert pairs == 4  # 6 rows - 2 accounts
    assert consistent == 2  # A-1: 100->120 ok, 120->70 not; A-2: 50->0.004 ok, 0.004->10 not
    # without account_id the rows of both accounts are interleaved per customer and fail more pairs
    assert balance_consistency(FakeStore(rows, mapped - {"account_id"}, credit=["CR"], debit=["DR"]))[1] == 5


def test_channel_shift_needs_channel_mapping_and_sufficient_comparable_activity():
    as_of = D0 + timedelta(days=60)
    mapping = ChannelShiftConfig(digital_channels=["App", "USSD"], agent_channels=["Agent"],
                                 cash_out_types=["Cash out"])
    rows = [tx("A", day) | {"channel": "App", "txn_type": "Payment"} for day in range(1, 6)]
    rows += [tx("A", day) | {"channel": "Agent", "txn_type": "Cash out"} for day in range(31, 36)]
    rows += [tx("A", 61) | {"channel": "App", "txn_type": "Payment"}]
    rows += [tx("A", 40) | {"channel": "USSD", "txn_type": "Payment", "is_completed": False}]
    status, evidence = channel_shift(FakeStore(rows, {"channel"}, shift=mapping), as_of)
    assert status["enabled"] and status["customer_count"] == 1
    assert "100% to 0%" in evidence["A"] and "0% to 100%" in evidence["A"]
    for store, kind in [
        (FakeStore(rows, set(), shift=mapping), None),
        (FakeStore(rows, {"channel"}), "data_quality"),
        (FakeStore(rows[:9], {"channel"}, shift=mapping), None),
    ]:
        status, evidence = channel_shift(store, as_of)
        assert not status["enabled"] and status.get("blocker_kind") == kind and not evidence


def test_merchant_lapse_counts_completed_merchant_purchases_at_the_30_day_boundary():
    as_of = D0 + timedelta(days=100)
    rows = [
        tx("A", 70, payee="merchant-1"),
        tx("A", 80, payee="merchant-1") | {"is_completed": False},
        tx("A", 71, payee="merchant-2"),
        tx("A", 101, payee="merchant-1"),
        tx("B", 90, payee="merchant-3"),
    ]
    rows = [{"txn_type": "Purchase"} | row for row in rows]
    status, evidence = merchant_lapse(FakeStore(rows, {"payee_id"}, merchant_types=["Purchase"]), as_of)
    assert status["enabled"] and status["customer_count"] == 2
    assert set(evidence) == {"A"} and "1 merchant" in evidence["A"] and "merchant-1" not in evidence["A"]
    for mapped, codes in [(set(), ["Purchase"]), ({"payee_id"}, []), ({"payee_id"}, ["Other"])]:
        status, evidence = merchant_lapse(FakeStore(rows, mapped, merchant_types=codes), as_of)
        assert not status["enabled"] and not evidence
