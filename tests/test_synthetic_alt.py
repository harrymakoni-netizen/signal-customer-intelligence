"""Portability proof (ENGINEERING TEST ONLY, random data, not evidence of model performance).

A second dataset with different columns, codes, rate direction, date format, row counts,
currencies and no products column must ingest through its own yaml with no code changes.
"""

import importlib.util
from pathlib import Path

import duckdb
import pytest

from engine.ingest import ingest
from engine.paths import ROOT

spec = importlib.util.spec_from_file_location("gen", ROOT / "scripts" / "gen_synthetic_alt.py")
gen = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gen)


@pytest.fixture(scope="module")
def run(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("synth")
    g = gen.generate(tmp / "raw" / "synthetic_alt", n_customers=5000, seed=20261116)
    r = ingest("datasets/synthetic_alt.yaml", data_root=tmp / "raw", cache_root=tmp / "cache", out_root=tmp / "out")
    r["generated"] = g
    return r


def test_labelled_engineering_test(run):
    assert run["summary"]["engineering_test_only"] is True


def test_ingests_and_pseudonymises(run):
    r = run["report"]
    assert r["rows"] == run["generated"]["rows"]
    assert r["customers_in_customer_file"] == 5000
    canon = Path(run["cache"]) / "canonical.parquet"
    con = duckdb.connect()
    bad = con.execute(f"SELECT count(*) FROM '{canon}' WHERE NOT regexp_full_match(customer_id, 'C-\\d{{5}}')").fetchone()[0]
    assert bad == 0 and r["pseudonyms_differing_from_source_ids"] == 5000
    rows_per = con.execute(f"SELECT min(n), max(n) FROM (SELECT count(*) n FROM '{canon}' GROUP BY customer_id)").fetchone()
    assert rows_per[0] < 5 and rows_per[1] > 100  # irregular, unlike the fixed 20-21 of the extract


def test_unknown_code_reported_and_excluded(run):
    r = run["report"]
    assert set(r["codes"]["txn_type"]["unknown"]) == {"ADJ"}
    assert r["unknown_type_rows"] == r["codes"]["txn_type"]["unknown"]["ADJ"] > 0
    canon = Path(run["cache"]) / "canonical.parquet"
    assert duckdb.connect().execute(f"SELECT count(*) FROM '{canon}' WHERE txn_type='ADJ' AND is_activity").fetchone()[0] == 0
    assert any("ADJ" in w for w in r["warnings"])


def test_rates_normalised_to_native_per_usd(run):
    canon = Path(run["cache"]) / "canonical.parquet"
    mx = duckdb.connect().execute(f"SELECT max(abs(amount_native / fx_rate - amount_usd_supplied)) FROM '{canon}'").fetchone()[0]
    assert mx <= 0.01
    assert run["report"]["usd_reconciliation"]["rows_over_0_01"] == 0
    assert run["summary"]["fx"]["source_direction"] == "usd_per_native"


def test_capability_switches(run):
    caps = run["summary"]["capabilities"]
    assert caps["product_gap_rule"]["enabled"] is False
    assert "Sell disabled" in caps["product_gap_rule"]["detail"]
    assert caps["timestamps"]["enabled"] is False
    assert caps["currency_audit"]["enabled"] and caps["service_first_gate"]["enabled"]


def test_dates_derived_from_data(run):
    d = run["summary"]["dates"]
    assert d["data_end"] == "2025-12-31"
    assert (d["test"], d["validation"], d["train"]) == ("2025-10-02", "2025-07-03", "2025-04-03")
    assert (d["audit_start"], d["audit_end"]) == ("2025-10-01", "2025-12-31")
    assert set(d["source"].values()) <= {"default from data", "not set"}


def test_missing_required_field_is_a_hard_stop(tmp_path):
    import yaml

    from engine.ingest import IngestError

    raw = tmp_path / "raw" / "synthetic_alt"
    gen.generate(raw, n_customers=50, seed=1)
    cfg = yaml.safe_load((ROOT / "datasets/synthetic_alt.yaml").read_text())
    del cfg["transaction_columns"]["txn_status"]
    p = tmp_path / "broken.yaml"
    p.write_text(yaml.safe_dump(cfg))
    with pytest.raises(IngestError, match="txn_status"):
        ingest(p, data_root=tmp_path / "raw", cache_root=tmp_path / "c", out_root=tmp_path / "o")
    assert '"status": "failed"' in (tmp_path / "o" / "synthetic_alt" / "validation.json").read_text()


# ---- Stage 1: the feature store runs on the second dataset with no code changes ----


def test_features_end_to_end(run):
    from engine.features import Store, audit, build_features

    cache_root = Path(run["cache"]).parent
    s = Store("datasets/synthetic_alt.yaml", cache_root=cache_root)
    test_date = run["summary"]["dates"]["test"]
    f = build_features(test_date, store=s, cache=False)
    assert len(f) > 0 and f.customer_id.str.fullmatch(r"C-\d{5}").all()
    assert "n_products" not in f.columns and "products_held" not in f.columns  # capability off
    assert f.usd_value_90.notna().all()  # usd_per_native rates were normalised at ingest
    assert set(f.evidence) <= {"Adequate", "Limited", "Insufficient"}
    assert f.loc[f.eligible, "tier_segment"].notna().all()
    assert f.inactive_90.notna().all()  # test date has a full outcome window by construction
    a = audit(store=s)
    assert a["enabled"] and a["window"] == ["2025-10-01", "2025-12-31"] and a["customers"] > 0


# ---- Stage 2: decisions run on the second dataset; Sell disabled for missing products ----


def test_decide_end_to_end(run):
    from engine.decide import counts, decide_all
    from engine.features import Store

    s = Store("datasets/synthetic_alt.yaml", cache_root=Path(run["cache"]).parent)
    d, ranks, ctx = decide_all(run["summary"]["dates"]["test"], store=s)
    c = counts(d)
    assert c["Sell"] == 0 and sum(c.values()) == len(d) > 0
    # Investigate (experimental) runs here too: only restricted (Frozen) accounts with recent activity
    assert all(x.rule_id == "INVESTIGATE_RESTRICTED_ACTIVE" for x in d if x.action == "Investigate")
    assert ctx.caps["product_gap_rule"]["enabled"] is False
    assert all(next(g for g in x.gates if g.name == "product_available").passed is None for x in d)


def test_evaluate_runs_and_is_labelled(run, tmp_path):
    """`engine evaluate` works on any dataset; on synthetic data it is an engineering test only."""
    from engine.evaluate import evaluate
    from engine.features import Store

    s = Store("datasets/synthetic_alt.yaml", cache_root=Path(run["cache"]).parent)
    r = evaluate(store=s, out_root=tmp_path, bootstrap_n=20)
    assert r["engineering_test_only"] is True
    assert len(r["cells"]) == 15 and "holds" in r["early_warning_result"]


# ---- Stage 4: build runs end to end; open item #11 complete (ingest -> features -> decide -> build) ----


def test_build_end_to_end(run, tmp_path):
    import json

    from engine.build import build_dataset
    from engine.evaluate import evaluate
    from engine.features import Store

    s = Store("datasets/synthetic_alt.yaml", cache_root=Path(run["cache"]).parent)
    ev = evaluate(store=s, out_root=tmp_path, bootstrap_n=20)
    r = build_dataset("datasets/synthetic_alt.yaml", tmp_path / "engine", store=s, ev=ev)
    assert r["privacy_check"] == "passed" and r["actions_at_test"]["Sell"] == 0
    summ = json.loads((tmp_path / "engine" / "synthetic_alt" / r["dates"]["test"] / "summary.json").read_text())
    assert summ["engineering_test_only"] is True
    assert summ["capabilities"]["product_gap_rule"]["enabled"] is False
    ev_file = json.loads((tmp_path / "engine" / "synthetic_alt" / "evaluation.json").read_text())
    assert ev_file["published_models"] is None  # no published results for a synthetic dataset
