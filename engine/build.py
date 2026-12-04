"""python -m engine build --dataset <yaml> [--as-of D | --all-dates] [--out outputs/engine]

Writes the dashboard's single data layer (pseudonymised only):

  outputs/engine/index.json                       every dataset, its dates, capabilities, engine version
  outputs/engine/<dataset>/audit.json             currency audit: ranks, top-K overlap, data-quality checks
  outputs/engine/<dataset>/evaluation.json        periods, Precision@K, PR-AUC windows, gap stats,
                                                  published model results (with provenance)
  outputs/engine/<dataset>/timelines.json         transactions of the display customers
  outputs/engine/<dataset>/schema.json            JSON Schema of the logical records
  outputs/engine/<dataset>/<as_of>/worklist.json  one decision per eligible customer (compact encoding)
  outputs/engine/<dataset>/<as_of>/summary.json   counts, evidence mix, capabilities, display customers
  outputs/engine/<dataset>/<as_of>/rhythm.json    rhythm features of the display customers at as_of

Every identifier is checked against ^C-\\d{5}$ and no personal field may appear.
"""

from __future__ import annotations

import csv
import json
import os
import re
import shutil
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from pydantic import BaseModel
from sklearn.metrics import average_precision_score

from . import __version__
from .decide import INVESTIGATE_NOTE, Decision, Gate, counts, decide_all, open_service_issues
from .dates import resolve_dates
from .evaluate import evaluate
from .features import DEFAULT_DATASET, Store, audit, build_features, gap_stats, historical
from .ingest import capabilities
from .management import build_management
from .plan import build_plan
from .consistency import build_consistency
from .contact_outcomes import activity_index
from .merchants import merchant_customers
from .modules import RECURRING_MIN, build_modules, recurring
from .trends import build_trends
from .definitions import load_definitions
from .revenue import build_revenue
from .offers import build_offers
from .profiles import build_profiles
from .monitoring import build_drift
from .paths import ROOT

OUT_ROOT = ROOT / "outputs" / "engine"
PID = re.compile(r"^C-\d{5}$")
# Field names that must never appear in any output (personal or raw-identifier fields).
FORBIDDEN_KEYS = {"name", "first_name", "last_name", "full_name", "national_id", "id_number", "phone", "phone_number",
                  "mobile", "email", "dob", "date_of_birth", "gender", "balance", "address", "raw_customer_id",
                  "customer_name", "account_number"}
TOP_N = 300           # worklist rows exported per ordering
AUDIT_TOP_N = 500     # audit rows exported per ranking
INSUFFICIENT_N = 50   # Insufficient-evidence examples from the evidence-demo date
ROLES = ("train", "validation", "test", "evidence_demo")
# Rule-based rankings recomputed by the engine, in the published order (the bootstrap shares one generator).
RULE_RANKINGS = [("recency", "Recency baseline", "recency"),
                 ("raw", "Raw native value (high first)", "raw_value_90"),
                 ("usd", "USD value (high first)", "usd_value_90"),
                 ("rhythm", "Personal rhythm rule (gap excess)", "gap_excess")]
WORKLIST_SCALARS = ["pid", "rank_usd", "rank_raw", "action", "reason", "rule_id", "suggested_product", "risk_band",
                    "early_warning", "recency", "med_gap", "iqr_gap", "gap_excess", "overdue_ratio", "n_total", "span",
                    "evidence",
                    "segment", "branch", "tier_segment", "consistency", "n_products", "usd_value_90", "raw_value_90",
                    "experimental"]
DICT_COLS = {"action", "reason", "rule_id", "suggested_product", "risk_band", "evidence", "segment", "branch",
             "tier_segment", "consistency", "experimental"}
RHYTHM_COLS = ["last", "first", "n_total", "recency", "span", "med_gap", "iqr_gap", "gap_excess", "overdue_ratio",
               "eligible", "evidence", "inactive_90", "segment", "branch"]


class WorklistRow(BaseModel):
    """One logical worklist record (worklist.json stores these column-wise; see `encoding`)."""

    pid: str
    rank_usd: int
    rank_raw: int
    action: str
    reason: str
    rule_id: str
    suggested_product: str | None
    risk_band: str
    early_warning: bool
    recency: int
    med_gap: float | None
    iqr_gap: float | None
    gap_excess: float
    overdue_ratio: float
    n_total: int
    span: int
    evidence: str
    segment: str | None
    branch: str | None
    tier_segment: str | None
    consistency: str
    n_products: int | None
    usd_value_90: float | None
    raw_value_90: float
    gates: list[Gate]
    experimental: list[str]


class TimelineRow(BaseModel):
    date: str
    type: str
    currency: str
    amount_native: float
    rate: float | None
    usd: float | None
    channel: str | None
    qualifying: bool
    after_test_cutoff: bool


def _r(v, dp=6):
    if v is None or (isinstance(v, float) and np.isnan(v)) or v is pd.NA:
        return None
    return round(float(v), dp)


def _iso(v) -> str | None:
    return None if v is None or pd.isna(v) else pd.Timestamp(v).date().isoformat()


def _write(path: Path, obj, indent: int | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    sep = None if indent else (",", ":")
    path.write_text(json.dumps(obj, indent=indent, separators=sep, default=str, allow_nan=False) + "\n")


# --------------------------------------------------------------------------- per-date outputs


def _encode_worklist(decisions: list[Decision], ranks: pd.DataFrame, feats: pd.DataFrame) -> dict:
    """Column-wise encoding with dictionaries for repeated strings (gate details included)."""
    by = feats.set_index("customer_id")
    dicts: dict[str, list] = {c: [] for c in sorted(DICT_COLS | {"gate_detail", "what_would_change"})}  # sorted
    index: dict[str, dict] = {c: {} for c in dicts}

    def code(col: str, v):
        if v is None:
            return None
        key = json.dumps(v) if col == "experimental" else v
        if key not in index[col]:
            index[col][key] = len(dicts[col])
            dicts[col].append(v)
        return index[col][key]

    gate_names: list[str] = []  # union of every row's gates, in first-seen order
    for d in decisions:
        for g in d.gates:
            if g.name not in gate_names:
                gate_names.append(g.name)
    # decide() adds the restriction gates after the module gates, so they always come last
    tail = [n for n in ("account_restriction", "investigate_recent_activity") if n in gate_names]
    gate_names = [n for n in gate_names if n not in tail] + tail
    rows = []
    for d in sorted(decisions, key=lambda d: int(ranks.at[d.pid, "rank_usd"])):
        f = by.loc[d.pid]
        own = {g.name: g for g in d.gates}
        assert [g.name for g in d.gates] == [n for n in gate_names if n in own]  # same relative order
        passed = "".join("x" if n not in own else "n" if own[n].passed is None else ("1" if own[n].passed else "0")
                         for n in gate_names)
        rows.append([
            d.pid, int(ranks.at[d.pid, "rank_usd"]), int(ranks.at[d.pid, "rank_raw"]), code("action", d.action),
            code("reason", d.reason), code("rule_id", d.rule_id), code("suggested_product", d.suggested_product),
            code("risk_band", d.risk_band), int(d.early_warning), int(f["recency"]), _r(f["med_gap"]),
            _r(f["iqr_gap"]), _r(f["gap_excess"]), _r(f["overdue_ratio"]), int(f["n_total"]), int(f["span"]),
            code("evidence", d.evidence),
            code("segment", f.get("segment")), code("branch", f.get("branch")),
            code("tier_segment", d.value.tier_segment), code("consistency", d.value.consistency), d.value.n_products,
            _r(d.value.usd_value_90, 4), _r(d.value.raw_value_90, 4), code("experimental", d.experimental),
            passed, [code("gate_detail", g.detail) for g in d.gates],
            [code("what_would_change", t) for t in d.what_would_change],
            None if pd.isna(f["inactive_90"]) else int(f["inactive_90"]),
        ])
    return {
        "encoding": "columnar-v3: each row lists WORKLIST_SCALARS (dictionary columns hold an index into dicts[col]),"
                    " then gate pass flags ('1' passed, '0' failed, 'n' not assessable, 'x' gate not in this row's"
                    " trace) in gate_names order, then indexes into dicts.gate_detail for the row's own gates, then"
                    " indexes into dicts.what_would_change (rule-derived counterfactuals), then the 90-day outcome"
                    " (1 inactive, 0 active, null unknown: evaluation only, never shown as a feature)",
        "columns": WORKLIST_SCALARS, "dict_columns": sorted(DICT_COLS), "gate_names": gate_names,
        "dicts": dicts, "rows": rows,
    }


def display_customers(store: Store, dates: dict, test_feats: pd.DataFrame, test_ranks: pd.DataFrame,
                      evidence_demo_feats: pd.DataFrame | None) -> list[str]:
    """Customers whose rhythm and timelines are exported: worklist top 300 by each ordering at the test date,
    audit top 500 by each ranking, 50 Insufficient-evidence customers at the evidence-demo date, named examples."""
    sel = set(test_ranks.index[test_ranks.rank_usd <= TOP_N]) | set(test_ranks.index[test_ranks.rank_raw <= TOP_N])
    a = audit(store=store)
    if a.get("enabled"):
        r = a["ranks"]
        sel |= set(r.customer_id[r.raw_rank <= AUDIT_TOP_N]) | set(r.customer_id[r.usd_rank <= AUDIT_TOP_N])
    if evidence_demo_feats is not None:
        de = evidence_demo_feats[evidence_demo_feats["eligible"] & (evidence_demo_feats["evidence"] == "Insufficient")]
        sel |= set(sorted(de["customer_id"])[:INSUFFICIENT_N])
    known = set(test_feats["customer_id"])
    sel |= {p for p in store.ds.named_examples if p in known}
    return sorted(sel)


def _rhythm(feats: pd.DataFrame, pids: list[str]) -> dict:
    f = feats[feats["customer_id"].isin(pids)].set_index("customer_id")
    rows = {}
    for pid, r in f.iterrows():
        rows[pid] = [_iso(r["last"]), _iso(r["first"]), int(r["n_total"]), int(r["recency"]), int(r["span"]),
                     _r(r["med_gap"], 1), _r(r["iqr_gap"], 1), _r(r["gap_excess"], 3), _r(r["overdue_ratio"], 3),
                     bool(r["eligible"]), r["evidence"], None if pd.isna(r["inactive_90"]) else int(r["inactive_90"]),
                     r.get("segment"), r.get("branch")]
    return {"columns": RHYTHM_COLS, "rows": rows}


def with_recurring(store: Store, as_of: date, feats: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame | None]:
    """I3: merge recurring-payment flags into the features when the module is on (payee_id + enough recurring payees)."""
    if not store.ds.mapped("payee_id"):
        return feats, None
    rec = recurring(store, as_of)
    if len(rec) < RECURRING_MIN:
        return feats, rec
    m = rec[["customer_id", "recurring_missed", "days_overdue"]].rename(columns={"days_overdue": "recurring_days_overdue"})
    feats = feats.merge(m, on="customer_id", how="left")
    feats["recurring_missed"] = feats["recurring_missed"].astype("boolean").fillna(False).astype(bool)
    return feats, rec


def build_date(store: Store, as_of: date, role: str, dates: dict, pids: list[str], out: Path,
               feats: pd.DataFrame | None = None, train_feats: pd.DataFrame | None = None) -> dict:
    feats = feats if feats is not None else build_features(as_of, store=store, cache=False)
    feats, rec = with_recurring(store, as_of, feats)
    decisions, ranks, ctx = decide_all(as_of, store=store, feats=feats, explain=True)
    d = out / str(as_of)
    _write(d / "worklist.json", _encode_worklist(decisions, ranks, feats))
    _write(d / "profiles.json", build_profiles(store, as_of, feats, decisions, ctx, load_definitions()))
    _write(d / "rhythm.json", _rhythm(feats, pids))
    elig = feats[feats["eligible"]]
    summary = {
        "dataset": store.ds.name, "engine_version": __version__, "as_of": str(as_of), "role": role,
        "engineering_test_only": store.ds.engineering_test_only,
        "eligible": len(decisions), "reactivation_group": int((~feats["eligible"]).sum()),
        "actions": counts(decisions), "investigate": INVESTIGATE_NOTE,
        "sell_products": dict(Counter(x.suggested_product for x in decisions if x.action == "Sell")),
        "early_warning": sum(x.early_warning for x in decisions),
        "evidence_mix": {k: int(v) for k, v in elig["evidence"].value_counts().items()},
        "activity_types": store.ds.value_maps.activity_types,
        "capabilities": capabilities(store.ds),
        "dates": {k: (str(v) if isinstance(v, date) else v) for k, v in dates.items()},
        "display_customers": pids, "named_examples": [p for p in store.ds.named_examples if p in pids],
    }
    _write(d / "summary.json", summary, indent=1)
    _write(d / "management.json", build_management(store, as_of, decisions, feats, store.cfg), indent=1)
    _write(d / "plan.json", build_plan(decisions, ranks, feats, store.cfg))
    _write(d / "consistency.json", build_consistency(decisions, feats), indent=1)
    _write(d / "modules.json", build_modules(store, as_of, feats, train_feats, dates.get("train"),
                                             {x.pid for x in decisions}, rec), indent=1)
    return summary


# --------------------------------------------------------------------------- dataset-level outputs


def _audit_file(store: Store) -> dict:
    a = audit(store=store)
    if not a.get("enabled"):
        return {"enabled": False, "reason": a.get("reason")}
    q = lambda s: store.con.execute(s).fetchone()
    rows, non_completed, dup = q("SELECT count(*), sum((NOT is_completed)::INT), count(*) - count(DISTINCT txn_id) FROM canon")
    bad_rates = q("SELECT count(*) FROM canon WHERE fx_rate IS NULL")[0]
    mism = q("SELECT count(*) FROM canon WHERE fx_rate_date <> txn_date")[0] if store.ds.mapped("fx_rate_date") else None
    if store.ds.mapped("amount_usd_supplied"):
        mx, over = q("SELECT max(abs(amount_native / fx_rate - amount_usd_supplied)),"
                     " sum((abs(amount_native / fx_rate - amount_usd_supplied) > 0.01)::INT) FROM canon")
    else:
        mx, over = None, None
    n, multi = a["customers"], a["multi_currency_customers"]
    st = lambda bad: "pass" if not bad else "warn"
    checks = [
        {"check": "Rows checked", "result": f"{rows:,}", "rows": rows, "status": "pass"},
        {"check": "Non-completed transactions", "result": f"{non_completed:,}", "rows": non_completed, "status": st(non_completed)},
        {"check": "Duplicate transaction IDs", "result": f"{dup:,}", "rows": dup, "status": st(dup)},
        {"check": "Missing, zero or negative rates", "result": f"{bad_rates:,}", "rows": bad_rates, "status": st(bad_rates)},
    ]
    if mism is not None:
        checks.append({"check": "Rate date differs from transaction date", "result": f"{mism:,}", "rows": mism, "status": st(mism)})
    if mx is not None:
        checks.append({"check": "Calculated vs supplied USD differs by more than US$0.01",
                       "result": f"{over:,} (largest difference US${mx:.4f})", "rows": over, "status": st(over)})
    checks.append({"check": "One currency per customer in window", "result": f"{n - multi:,} of {n:,}", "rows": n - multi,
                   "status": st(multi)})
    note = (f"Recomputed USD (native ÷ dated rate) matches the extract's supplied USD column on every row (largest "
            f"difference US${mx:.4f}). This shows internal consistency; it does not independently verify the rates."
            if mx is not None and not over else "Supplied USD not available for reconciliation." if mx is None
            else f"{over:,} rows differ from the supplied USD by more than US$0.01; see the checks above.")
    ranks = a["ranks"].sort_values("raw_rank")
    return {
        "enabled": True, "window": a["window"], "customers": n, "multi_currency_customers": multi,
        "exceptions": int(bad_rates), "checks": checks, "quality_note": note,
        "tie_break": "Ties broken by value, then pseudonym, for stable ordering.",
        "topk": a["topk"],
        "columns": ["pid", "currency", "native_total", "raw_rank", "usd_total", "usd_rank"],
        "rows": [[r.customer_id, r.currency, _r(r.native_total, 2), int(r.raw_rank), _r(r.usd_total, 2), int(r.usd_rank)]
                 for r in ranks.itertuples()],
    }


def _precision_rows(store: Store, te: pd.DataFrame, n_eligible: int, as_of: date, window_end: str) -> list[dict]:
    """Precision@K for the rule-based rankings, by the published method: top K by score (ties: recency, then
    pseudonym order), customer bootstrap CIs from one generator shared across rankings in order."""
    cfg = store.cfg
    te = te.sort_values("customer_id").reset_index(drop=True)
    y = te["inactive_90"].astype(int)
    prev = float(y.mean())
    rng = np.random.default_rng(cfg["bootstrap_seed_precision"])
    reps = cfg["bootstrap_reps_precision"]

    def prec_at(df, score, k):
        return df.assign(s=score).sort_values(["s", "recency"], ascending=[False, False]).head(k)["inactive_90"].mean()

    out = []
    for key, name, col in RULE_RANKINGS:
        score = te[col].to_numpy(dtype=float)
        values = {}
        for k in cfg["precision_k"]:
            if k > len(te):
                values[str(k)] = None  # not enough evaluated customers for this K: unavailable, never estimated
                continue
            p = float(prec_at(te, score, k))
            idx = np.arange(len(te))
            boots = []
            for _ in range(reps):
                s = rng.choice(idx, len(idx), replace=True)
                boots.append(prec_at(te.iloc[s], score[s], k))
            lo, hi = np.percentile(boots, [2.5, 97.5])
            values[str(k)] = {"precision": p, "ci_low": float(lo), "ci_high": float(hi), "lift": p / prev}
        out.append({"key": key, "ranking": name, "source": "engine", "pr_auc": float(average_precision_score(y, score)),
                    "scoring_date": str(as_of), "window_end": window_end, "eligible": n_eligible, "evaluated": len(te),
                    "coverage": len(te) / n_eligible, "abstention_rate": 1 - len(te) / n_eligible, "values": values})
    return out


def _published(store: Store) -> dict | None:
    """Published model results (not re-run by the engine), carried with provenance."""
    if not store.ds.published_results:
        return None
    base = ROOT / store.ds.published_results
    summ = json.loads((base / "summary.json").read_text())
    with open(base / "metrics_table.csv", newline="") as f:
        mt = list(csv.DictReader(f))
    rule_names = {n for _, n, _ in RULE_RANKINGS}
    rows: dict[str, dict] = {}
    for r in mt:
        if r["ranking"] in rule_names:
            continue
        key = "model" if "[chosen on validation]" in r["ranking"] else "ablation" if r["ranking"].startswith("Ablation") else r["ranking"]
        m = rows.setdefault(key, {"key": key, "ranking": r["ranking"], "source": "published", "pr_auc": float(r["pr_auc"]),
                                  "scoring_date": r["scoring_date"], "window_end": r["window_end"],
                                  "eligible": int(r["eligible"]), "evaluated": int(r["evaluated"]),
                                  "coverage": float(r["coverage"]), "abstention_rate": float(r["abstention_rate"]),
                                  "values": {}})
        m["values"][r["K"]] = {"precision": float(r["precision_at_k"]), "ci_low": float(r["ci95_low"]),
                               "ci_high": float(r["ci95_high"]), "lift": float(r["lift_at_k"])}
    with open(base / "calibration_bins.csv", newline="") as f:
        calib = [{"bin": int(r["bin"]), "mean_pred": float(r["mean_pred"]), "observed": float(r["observed"]), "n": int(r["n"])}
                 for r in csv.DictReader(f)]
    return {
        "source": f"{store.ds.published_results}/ (signal_pipeline.py published outputs; models not re-run by the engine)",
        "models": list(rows.values()), "calibration_bins": calib, "brier": summ["test"]["brier"],
        "gate1": summ["gate1_clean"], "model_selection": summ["model_selection"], "test_pr_auc": summ["test"]["test_pr_auc"],
    }


def _evaluation_file(store: Store, dates: dict, feats: dict[str, pd.DataFrame], ev: dict) -> dict:
    periods = []
    for role in ROLES:
        if role not in feats:
            continue
        f = feats[role]
        elig = f[f["eligible"]]
        mix = {e: int((elig["evidence"] == e).sum()) for e in ("Adequate", "Limited", "Insufficient")}
        evaluated = role != "evidence_demo" and f["inactive_90"].notna().all()
        e = elig[elig["evidence"] != "Insufficient"]
        periods.append({
            "role": role, "as_of": str(dates[role]),
            "window_end": str((pd.Timestamp(dates[role]) + pd.Timedelta(days=store.cfg["horizon_days"])).date()),
            "evaluated": bool(evaluated), "eligible": len(elig), "evaluated_n": len(e),
            "prevalence": float(e["inactive_90"].astype(int).mean()) if evaluated and len(e) else None,
            "evidence": mix, "abstention": mix["Insufficient"] / len(elig) if len(elig) else None,
            "reactivation_group": int((~f["eligible"]).sum()),
        })
    t = historical(feats["test"])
    te = t[t["eligible"] & (t["evidence"] != "Insufficient")]
    tp = next(p for p in periods if p["role"] == "test")
    return {
        "dataset": store.ds.name, "engine_version": __version__, "engineering_test_only": store.ds.engineering_test_only,
        "periods": periods, "precision_k": store.cfg["precision_k"],
        "rule_rankings": _precision_rows(store, te, tp["eligible"], dates["test"], tp["window_end"]),
        "published_models": _published(store),
        "activity_windows": {k: ev[k] for k in ("cells", "bootstrap", "early_warning_result", "windows", "dates")},
        "gap_stats": gap_stats(store=store),
    }


def _timelines(store: Store, pids: list[str], test_date: date) -> dict:
    if not pids:
        return {"columns": [], "tables": {}, "byPid": {}}
    usd = store.usd()
    rate = "fx_rate" if store.has_fx else "NULL"
    chan = "channel" if store.ds.mapped("channel") else "NULL"
    tl = store.con.execute(f"""
        SELECT customer_id, CAST(txn_date AS VARCHAR) AS date, txn_type, currency, amount_native,
               {rate} AS rate, {usd} AS usd, {chan} AS channel, is_activity
        FROM canon WHERE customer_id IN ({', '.join("'" + p + "'" for p in pids)})
        ORDER BY customer_id, txn_date, txn_seq""").df()
    tables: dict[str, list] = {"type": [], "currency": [], "channel": []}

    def code(col, v):
        if v is None or (isinstance(v, float) and np.isnan(v)):
            return None
        if v not in tables[col]:
            tables[col].append(v)
        return tables[col].index(v)

    by: dict[str, list] = {}
    for r in tl.itertuples():
        by.setdefault(r.customer_id, []).append([
            r.date, code("type", r.txn_type), code("currency", r.currency), _r(r.amount_native, 2), _r(r.usd, 2),
            _r(r.rate, 5), code("channel", r.channel), int(bool(r.is_activity)), int(r.date > str(test_date)),
        ])
    return {"columns": ["date", "type", "currency", "amount_native", "usd", "rate", "channel", "qualifying",
                        "after_test_cutoff"], "tables": tables, "byPid": by}


def build_dataset(dataset: str | Path = DEFAULT_DATASET, out_root: Path = OUT_ROOT, *, store: Store | None = None,
                  ev: dict | None = None) -> dict:
    """All scoring dates of a dataset plus its dataset-level files; then refresh index.json."""
    store = store or Store(dataset)
    dates = resolve_dates(store.ds, store.data_end, store.cfg)
    roles = {r: dates[r] for r in ROLES if dates.get(r)}
    out = out_root / store.ds.name
    if out.exists():
        shutil.rmtree(out)
    feats = {r: build_features(d, store=store, cache=False) for r, d in roles.items()}
    _, test_ranks, _ = decide_all(dates["test"], store=store, feats=feats["test"])
    pids = display_customers(store, dates, feats["test"], test_ranks, feats.get("evidence_demo"))
    summaries = {r: build_date(store, d, r, dates, pids, out, feats[r], feats.get("train")) for r, d in roles.items()}
    write_revenue(store, roles, feats, out)
    if store.ds.merchant_activity_types and store.ds.engineering_test_only:
        for as_of in roles.values():
            _write(out / str(as_of) / "merchants.json", merchant_customers(store, as_of))
    _write(out / "audit.json", _audit_file(store))
    ev = ev or evaluate(store=store)
    _write(out / "evaluation.json", _evaluation_file(store, dates, feats, ev), indent=1)
    _write(out / "timelines.json", _timelines(store, pids, dates["test"]))
    _write(out / "contact_activity.json", activity_index(store))
    _write(out / "schema.json", {
        "worklist_row": WorklistRow.model_json_schema(), "timeline_row": TimelineRow.model_json_schema(),
        "note": "worklist.json stores WorklistRow records column-wise; see its `encoding` field.",
    }, indent=1)
    _write(out / "intake.json", _intake(store, dates), indent=1)
    _write(out / "drift.json", build_drift(feats, roles, summaries), indent=1)
    _write(out / "segments.json", segments_file(store, roles, feats, out))
    _write(out / "trends.json", build_trends(store))
    _write(out / "directory.json", directory_file(store))
    _write(out / "service.json", service_file(store))
    report = privacy_check(out)
    write_index(out_root)
    return {"dataset": store.ds.name, "dates": {r: str(d) for r, d in roles.items()},
            "actions_at_test": summaries["test"]["actions"], "display_customers": len(pids), **report}


def segments_file(store: Store, roles: dict, feats: dict, out: Path) -> dict:
    """Behavioural k-means segments for every scoring date (needs the dates' worklist.json written first)."""
    from .segments import build_segments, worklist_actions

    actions = {r: worklist_actions(out / str(d) / "worklist.json") for r, d in roles.items()
               if (out / str(d) / "worklist.json").exists()}
    return build_segments(feats, roles, actions, store.cfg, store.has_fx)


DIRECTORY_FIELDS = ("display_name", "branch", "relationship_officer", "account_type", "segment")


def directory_file(store: Store) -> dict:
    """Every customer's branch, officer, account type and segment (and a display name on synthetic data only), column-wise,
    for search and portfolio scoping. Real datasets never carry names: the schema allows display_name only when
    engineering_test_only is true."""
    cols = [c for c in DIRECTORY_FIELDS if store.ds.mapped(c)]
    if not store.ds.customers:
        cols = []
    if "display_name" in cols and not store.ds.engineering_test_only:
        cols.remove("display_name")
    df = store.con.execute(f"SELECT {', '.join(['customer_id', *cols])} FROM read_parquet('{store.customers}') ORDER BY 1").df() \
        if cols else store.con.execute("SELECT DISTINCT customer_id FROM canon ORDER BY 1").df()
    return {"synthetic_names": "display_name" in cols, "fields": cols, "pids": df["customer_id"].tolist(),
            **{c: [None if pd.isna(v) else str(v) for v in df[c]] for c in cols}}


def service_file(store: Store) -> dict:
    """Service issues per customer (failed transactions, complaints, ...): context for the profile, not a model input."""
    p = store.dir / "service_events.parquet"
    if not p.exists():
        return {"available": False, "detail": "no service-issues file in this dataset"}
    df = store.con.execute(f"SELECT customer_id, CAST(event_date AS VARCHAR) AS d, event_type, channel, resolved "
                           f"FROM read_parquet('{p}') ORDER BY customer_id, event_date").df()
    by: dict[str, list] = {}
    for r in df.itertuples():
        by.setdefault(r.customer_id, []).append([r.d, r.event_type, r.channel, None if pd.isna(r.resolved) else bool(r.resolved)])
    return {"available": True, "columns": ["date", "type", "channel", "resolved"], "events": int(len(df)),
            "open": int((df["resolved"] == False).sum()), "byPid": by}  # noqa: E712


def write_revenue(store: Store, roles: dict, feats: dict, out: Path) -> dict:
    """revenue.json and alerts.json for every scoring date (definitions from engine/definitions.py)."""
    defs = load_definitions()
    res = {}
    for r, d in roles.items():
        hist = [(dd, feats[rr]) for rr, dd in roles.items() if dd != d]
        rev, al = build_revenue(store, d, feats[r], hist, defs, store.cfg["risk_band_edges"])
        _write(out / str(d) / "revenue.json", rev)
        _write(out / str(d) / "alerts.json", al)
        _, issues = open_service_issues(store, d, int(store.cfg.get("service_open_days", 180)))
        _write(out / str(d) / "offers.json", build_offers(store, d, feats[r], rev, issues, defs))
        res[str(d)] = {"arpu_usd": rev["totals"]["arpu_usd"], "alerts": sum(c["value"] or 0 for c in al["stages"].values())}
    return res


def build_revenue_only(dataset: str | Path, out_root: Path = OUT_ROOT) -> dict:
    """Rewrite revenue.json and alerts.json for every date (after IT changes tariffs, thresholds or the ZiG rate)."""
    store = Store(dataset)
    dates = resolve_dates(store.ds, store.data_end, store.cfg)
    roles = {r: dates[r] for r in ROLES if dates.get(r)}
    feats = {r: build_features(d, store=store, cache=False) for r, d in roles.items()}
    out = out_root / store.ds.name
    for d in roles.values():
        (out / str(d)).mkdir(parents=True, exist_ok=True)
    res = write_revenue(store, roles, feats, out)
    import shutil as _sh
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:  # check just the files written here (build checks the rest)
        for d in roles.values():
            for f in ("revenue.json", "alerts.json", "offers.json"):
                (Path(tmp) / str(d)).mkdir(parents=True, exist_ok=True)
                _sh.copy(out / str(d) / f, Path(tmp) / str(d) / f)
        privacy_check(Path(tmp))
    return {"dataset": store.ds.name, "dates": res}


def build_profiles_only(dataset: str | Path, out_root: Path = OUT_ROOT) -> dict:
    """Rewrite profiles.json for every date (channels, products, possible reasons) without touching the rest."""
    import tempfile

    store = Store(dataset)
    dates = resolve_dates(store.ds, store.data_end, store.cfg)
    out = out_root / store.ds.name
    res = {}
    for r in ROLES:
        d = dates.get(r)
        if not d:
            continue
        feats, _ = with_recurring(store, d, build_features(d, store=store, cache=False))
        decisions, _, ctx = decide_all(d, store=store, feats=feats)
        prof = build_profiles(store, d, feats, decisions, ctx, load_definitions())
        _write(out / str(d) / "profiles.json", prof)
        res[str(d)] = {"customers": len(prof["byPid"]),
                       "with_reasons": sum(1 for v in prof["byPid"].values() if v[3])}
    with tempfile.TemporaryDirectory() as tmp:
        for d in res:
            (Path(tmp) / d).mkdir(parents=True, exist_ok=True)
            shutil.copy(out / d / "profiles.json", Path(tmp) / d / "profiles.json")
        privacy_check(Path(tmp))
    return {"dataset": store.ds.name, "dates": res}


def build_trends_only(dataset: str | Path, out_root: Path = OUT_ROOT) -> dict:
    """Rewrite only <out>/<dataset>/trends.json (the monthly dormancy trend; same result as build)."""
    store = Store(dataset)
    out = out_root / store.ds.name
    trends = build_trends(store)
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        _write(Path(tmp) / "trends.json", trends)
        privacy_check(Path(tmp))
    _write(out / "trends.json", trends)
    return {"dataset": store.ds.name, "points": len(trends["points"]), "dimensions": trends.get("dimensions", [])}


def build_segments_only(dataset: str | Path, out_root: Path = OUT_ROOT) -> dict:
    """Rewrite only <out>/<dataset>/segments.json from the already-built worklists (same result as build)."""
    store = Store(dataset)
    dates = resolve_dates(store.ds, store.data_end, store.cfg)
    roles = {r: dates[r] for r in ROLES if dates.get(r)}
    out = out_root / store.ds.name
    feats = {r: build_features(d, store=store, cache=False) for r, d in roles.items()}
    seg = segments_file(store, roles, feats, out)
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:  # check just this file (other files are checked by build)
        _write(Path(tmp) / "segments.json", seg)
        privacy_check(Path(tmp))
    _write(out / "segments.json", seg)
    return {"dataset": store.ds.name, "k": seg["k"], "silhouette_by_k": seg["silhouette_by_k"],
            "stability": seg["stability"]}


def _intake(store: Store, dates: dict) -> dict:
    """Data intake view: validation report (aggregates only), capabilities, derived dates, column mapping."""
    from .paths import OUT_DIR

    v_path = OUT_DIR / store.ds.name / "validation.json"
    v = json.loads(v_path.read_text()) if v_path.exists() else {}
    keep = ["status", "errors", "warnings", "rows", "customers", "customers_in_customer_file", "date_range",
            "pseudonymised", "duplicate_txn_ids", "null_or_unparseable_required", "missing_or_nonpositive_fx_rates",
            "rate_date_mismatches", "usd_reconciliation", "activity_rows", "bank_initiated_rows", "unknown_type_rows"]
    report = {k: v[k] for k in keep if k in v}
    report["unknown_codes"] = {f: c.get("unknown", {}) for f, c in sorted(v.get("codes", {}).items())}
    ds = store.ds
    return {
        "dataset": ds.name,
        "description": ds.description,
        "engineering_test_only": ds.engineering_test_only,
        "validation": report or None,
        "capabilities": capabilities(ds),
        "dates": {k: (str(x) if isinstance(x, date) else x) for k, x in dates.items() if k != "source"},
        "date_sources": dates.get("source", {}),
        "mapping": {
            "transactions_file": Path(ds.transactions.path).name,
            "customers_file": Path(ds.customers.path).name if ds.customers else None,
            "transaction_columns": [{"canonical": k, "source": c} for k, c in ds.transaction_columns.items()],
            "customer_columns": [{"canonical": k, "source": c} for k, c in ds.customer_columns.items()],
        },
    }


def build_one_date(dataset: str | Path, as_of: date | str, out_root: Path = OUT_ROOT) -> dict:
    """Build (or rebuild) one scoring date of a dataset, with the dataset's display customers."""
    store = Store(dataset)
    as_of = date.fromisoformat(as_of) if isinstance(as_of, str) else as_of
    dates = resolve_dates(store.ds, store.data_end, store.cfg)
    test_feats = build_features(dates["test"], store=store, cache=False)
    _, test_ranks, _ = decide_all(dates["test"], store=store, feats=test_feats)
    demo = build_features(dates["evidence_demo"], store=store, cache=False) if dates.get("evidence_demo") else None
    pids = display_customers(store, dates, test_feats, test_ranks, demo)
    role = next((r for r in ROLES if dates.get(r) == as_of), "custom")
    s = build_date(store, as_of, role, dates, pids, out_root / store.ds.name)
    privacy_check(out_root / store.ds.name)
    write_index(out_root)
    return {"dataset": store.ds.name, "as_of": str(as_of), "role": role, "actions": s["actions"]}


def write_index(out_root: Path = OUT_ROOT) -> dict:
    """index.json: every built dataset and date. generated_at is the only time-dependent value in the outputs."""
    datasets = []
    for d in sorted(p for p in out_root.iterdir() if p.is_dir()):
        sums = sorted((json.loads(s.read_text()) for s in d.glob("*/summary.json")), key=lambda s: s["as_of"])
        if not sums:
            continue
        test = next((s for s in sums if s["role"] == "test"), sums[-1])
        datasets.append({
            "name": d.name, "engineering_test_only": test["engineering_test_only"], "engine_version": test["engine_version"],
            "capabilities": test["capabilities"], "default_as_of": test["as_of"],
            "dates": [{"as_of": s["as_of"], "role": s["role"]} for s in sums],
        })
    stamp = os.environ.get("SOURCE_DATE_EPOCH")
    generated = (datetime.fromtimestamp(int(stamp), timezone.utc) if stamp else datetime.now(timezone.utc))
    idx = {"engine_version": __version__, "generated_at": generated.replace(microsecond=0).isoformat(),
           "default_dataset": "synthetic_wallet" if any(x["name"] == "synthetic_wallet" for x in datasets) else
           (datasets[0]["name"] if datasets else None), "datasets": datasets}
    _write(out_root / "index.json", idx, indent=1)
    return idx


def privacy_check(out: Path) -> dict:
    """Every pid-like value must match ^C-\\d{5}$ and no forbidden key may appear anywhere."""
    bad_ids, bad_keys, files = set(), set(), 0

    def walk(o, under_pid_map=False):
        if isinstance(o, dict):
            is_gate = set(o) == {"name", "passed", "detail"}  # a decision gate's identifier, not a person
            for k, v in o.items():
                if k.lower() in FORBIDDEN_KEYS and not (is_gate and k == "name"):
                    bad_keys.add(k)
                if under_pid_map and not PID.match(k):
                    bad_ids.add(k)
                if k == "pid" and not (isinstance(v, str) and PID.match(v)):
                    bad_ids.add(str(v))
                walk(v, under_pid_map=k in ("byPid", "rows") and isinstance(v, dict))
        elif isinstance(o, list):
            for v in o:
                walk(v)

    for p in out.rglob("*.json"):
        files += 1
        if p.name == "schema.json":
            continue
        obj = json.loads(p.read_text())
        walk(obj)
        if p.name == "worklist.json":
            bad_ids |= {r[0] for r in obj["rows"] if not PID.match(r[0])}
        if p.name == "audit.json" and obj.get("enabled"):
            bad_ids |= {r[0] for r in obj["rows"] if not PID.match(r[0])}
        if p.name == "summary.json":
            bad_ids |= {x for x in obj["display_customers"] if not PID.match(x)}
    if bad_ids or bad_keys:
        raise ValueError(f"privacy check failed: ids {sorted(bad_ids)[:5]}, keys {sorted(bad_keys)}")
    return {"privacy_check": "passed", "files_checked": files}
