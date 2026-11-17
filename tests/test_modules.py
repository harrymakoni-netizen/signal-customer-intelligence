"""Stage I data-ready modules: known answers on small fixtures, ON end to end on synthetic_rich, correctly OFF
(with the right reasons) on bancabc_2026, and the bancabc regression counts unchanged."""

import json
from datetime import date, timedelta

import duckdb
import pandas as pd
import pytest

from engine.decide import Context, decide
from engine.modules import balance_consistency, fee_tax, onboarding_status, recurring
from engine.paths import ROOT

D0 = date(2025, 1, 1)


class FakeStore:
    """Just enough of engine.features.Store for the module SQL: a `canon` view and ds.mapped()."""

    def __init__(self, rows, mapped):
        self.con = duckdb.connect()
        df = pd.DataFrame(rows)
        self.con.register("canon_df", df)
        self.con.execute("CREATE VIEW canon AS SELECT * FROM canon_df")
        self.ds = type("DS", (), {"mapped": staticmethod(lambda f: f in mapped), "engineering_test_only": True})()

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
    assert balance_consistency(FakeStore(good, {"balance_after"})) == 1.0
    bad = good + [tx("A", 5, 10, bal=50)]
    assert balance_consistency(FakeStore(bad, {"balance_after"})) == 0.75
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
    assert {x["id"]: x["enabled"] for x in m["modules"]} == {"winback": True, "onboarding": True, "recurring": True, "fee_tax": True, "balance": True}
    assert m["winback"]["mode"] == "predictive" and m["winback"]["validation"]["pr_auc"] > 0
    assert m["onboarding"]["recent"] >= 10 and any("Recurring payment missed" in v for lines in m["evidence"].values() for v in lines)
    s = json.loads((ROOT / "outputs/engine/synthetic_rich" / e["default_as_of"] / "summary.json").read_text())
    w = json.loads((ROOT / "outputs/engine/synthetic_rich" / e["default_as_of"] / "worklist.json").read_text())
    assert "ONBOARDING_CHECKIN" in w["dicts"]["rule_id"]
    assert sum(s["actions"].values()) == s["eligible"]  # win-back never mixed into the eligible worklist


def test_modules_off_with_reasons_on_bancabc_and_counts_unchanged():
    m, e = _mods("bancabc_2026")
    st = {x["id"]: x for x in m["modules"]}
    assert st["winback"]["enabled"] and m["winback"]["mode"] == "descriptive"
    assert "0 of 30,404" in m["winback"]["note"]
    assert not st["onboarding"]["enabled"] and st["onboarding"]["detail"] == "no customers onboarded since 2022-03-01"
    assert not st["recurring"]["enabled"] and not st["fee_tax"]["enabled"] and not st["balance"]["enabled"]
    assert st["fee_tax"]["detail"].startswith("fee rows are not linked to transactions")
    assert m["evidence"] == {}
    s = json.loads((ROOT / "outputs/engine/bancabc_2026/2026-08-01/summary.json").read_text())
    assert s["actions"] == {"Help": 5963, "Service first": 1503, "Sell": 477, "Investigate": 3074, "Wait": 8579}
