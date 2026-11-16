"""python -m engine build --as-of 2026-08-01 [--out outputs/engine]

Writes the dashboard's data contract from the engine (pseudonymised only):
  worklist.json         one row per eligible customer: decision, gates, value profile
  customer/{pid}.json   decision trace + transaction timeline for an exported set
  summary.json          action counts, evidence mix, audit overlaps, eval, dq, capabilities
  schema.json           JSON Schema for each file

Every identifier is checked against ^C-\\d{5}$ and no personal field may appear.
"""

from __future__ import annotations

import json
import re
import shutil
from collections import Counter
from datetime import date
from pathlib import Path

from pydantic import BaseModel

from . import __version__
from .decide import ACTION_ORDER, INVESTIGATE_NOTE, Decision, Gate, counts, decide_all
from .dates import resolve_dates
from .evaluate import evaluate
from .features import DEFAULT_DATASET, Store, audit, build_features, dq_report
from .ingest import capabilities
from .paths import ROOT

PID = re.compile(r"^C-\d{5}$")
# Field names that must never appear in any output (personal or raw-identifier fields).
FORBIDDEN_KEYS = {"name", "first_name", "last_name", "full_name", "national_id", "id_number", "phone", "phone_number",
                  "mobile", "email", "dob", "date_of_birth", "gender", "balance", "address", "raw_customer_id",
                  "customer_name", "account_number"}
TOP_N = 300
INSUFFICIENT_N = 50


class WorklistRow(BaseModel):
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


class CustomerFile(BaseModel):
    pid: str
    as_of: str
    decision: Decision | None  # None when not eligible at as_of
    evidence_demo_as_of: str | None
    evidence_demo_decision: Decision | None
    timeline: list[TimelineRow]


class Summary(BaseModel):
    dataset: str
    engineering_test_only: bool
    engine_version: str
    as_of: str
    eligible: int
    reactivation_group: int
    actions: dict[str, int]
    investigate: str
    sell_products: dict[str, int]
    early_warning: int
    evidence_mix: dict[str, int]
    activity_types: list[str]
    audit: dict
    eval: dict
    dq: dict
    capabilities: dict
    dates: dict
    exported_customers: int


def _r(v, dp=6):
    return None if v is None else round(float(v), dp)


def build(as_of: date | str, out: Path, dataset: str | Path = DEFAULT_DATASET, *, store: Store | None = None,
          ev: dict | None = None) -> dict:
    as_of = date.fromisoformat(as_of) if isinstance(as_of, str) else as_of
    store = store or Store(dataset)
    out = out if out.is_absolute() else ROOT / out
    if out.exists():
        shutil.rmtree(out)
    (out / "customer").mkdir(parents=True)
    dates = resolve_dates(store.ds, store.data_end, store.cfg)

    feats = build_features(as_of, store=store, cache=False)
    decisions, ranks, ctx = decide_all(as_of, store=store, feats=feats)
    by_pid = feats.set_index("customer_id")
    rows = []
    for d in decisions:
        f = by_pid.loc[d.pid]
        rows.append(WorklistRow(
            pid=d.pid, rank_usd=int(ranks.at[d.pid, "rank_usd"]), rank_raw=int(ranks.at[d.pid, "rank_raw"]),
            action=d.action, reason=d.reason, rule_id=d.rule_id, suggested_product=d.suggested_product,
            risk_band=d.risk_band, early_warning=d.early_warning, recency=int(f["recency"]),
            med_gap=_r(f["med_gap"]) if f["med_gap"] == f["med_gap"] else None,
            iqr_gap=_r(f["iqr_gap"]) if f["iqr_gap"] == f["iqr_gap"] else None,
            gap_excess=_r(f["gap_excess"]), overdue_ratio=_r(f["overdue_ratio"]), evidence=d.evidence,
            segment=f.get("segment"), branch=f.get("branch"), tier_segment=d.value.tier_segment,
            consistency=d.value.consistency, n_products=d.value.n_products,
            usd_value_90=_r(d.value.usd_value_90, 4), raw_value_90=_r(d.value.raw_value_90, 4),
            gates=d.gates, experimental=d.experimental,
        ))
    rows.sort(key=lambda r: r.rank_usd)
    (out / "worklist.json").write_text(json.dumps([r.model_dump() for r in rows], separators=(",", ":")) + "\n")

    # exported set: top 300 by each ordering, 50 Insufficient (at the evidence-demo date), named examples
    top = {r.pid for r in rows if r.rank_usd <= TOP_N} | {r.pid for r in rows if r.rank_raw <= TOP_N}
    demo_date = dates.get("evidence_demo")
    demo_dec: dict[str, Decision] = {}
    insufficient: list[str] = []
    if demo_date:
        demo_feats = build_features(demo_date, store=store, cache=False)
        de = demo_feats[demo_feats["eligible"] & (demo_feats["evidence"] == "Insufficient")]
        insufficient = sorted(de["customer_id"])[:INSUFFICIENT_N]
        demo_d, _, _ = decide_all(demo_date, store=store, feats=demo_feats)
        demo_dec = {d.pid: d for d in demo_d}
    named = _named_examples()
    exported = sorted(top | set(insufficient) | set(named))
    dec_by = {d.pid: d for d in decisions}
    usd = store.usd()
    tl = store.con.execute(f"""
        SELECT customer_id, CAST(txn_date AS VARCHAR) AS date, txn_type AS type, currency, amount_native,
               {'fx_rate' if store.has_fx else 'NULL'} AS rate, {usd} AS usd,
               {'channel' if store.ds.mapped('channel') else 'NULL'} AS channel
        FROM canon WHERE customer_id IN ({', '.join("'" + p + "'" for p in exported)})
        ORDER BY customer_id, txn_date, txn_seq""").df()
    for pid, g in tl.groupby("customer_id"):
        cf = CustomerFile(
            pid=pid, as_of=str(as_of), decision=dec_by.get(pid),
            evidence_demo_as_of=str(demo_date) if demo_date else None, evidence_demo_decision=demo_dec.get(pid),
            timeline=[TimelineRow(date=r.date, type=r.type, currency=r.currency, amount_native=round(r.amount_native, 2),
                                  rate=_r(r.rate, 8), usd=_r(r.usd, 4), channel=r.channel)
                      for r in g.itertuples()],
        )
        (out / "customer" / f"{pid}.json").write_text(cf.model_dump_json() + "\n")

    elig = feats[feats["eligible"]]
    a = audit(store=store)
    ev = ev or evaluate(store=store)
    summary = Summary(
        dataset=store.ds.name, engineering_test_only=store.ds.engineering_test_only, engine_version=__version__,
        as_of=str(as_of), eligible=len(decisions), reactivation_group=int((~feats["eligible"]).sum()),
        actions=counts(decisions), investigate=INVESTIGATE_NOTE,
        sell_products=dict(Counter(d.suggested_product for d in decisions if d.action == "Sell")),
        early_warning=sum(d.early_warning for d in decisions),
        evidence_mix={k: int(v) for k, v in elig["evidence"].value_counts().items()},
        activity_types=store.ds.value_maps.activity_types,
        audit={k: v for k, v in a.items() if k != "ranks"},
        eval={k: v for k, v in ev.items() if k in ("cells", "bootstrap", "early_warning_result", "windows", "dates")},
        dq=dq_report(store), capabilities=capabilities(store.ds),
        dates={k: (str(v) if isinstance(v, date) else v) for k, v in dates.items()},
        exported_customers=len(exported),
    )
    (out / "summary.json").write_text(summary.model_dump_json(indent=2) + "\n")
    schema = {"worklist.json": {"type": "array", "items": WorklistRow.model_json_schema()},
              "customer/{pid}.json": CustomerFile.model_json_schema(), "summary.json": Summary.model_json_schema()}
    (out / "schema.json").write_text(json.dumps(schema, indent=2) + "\n")
    report = privacy_check(out)
    return {"out": str(out), "rows": len(rows), "exported": len(exported), "actions": summary.actions, **report}


def _named_examples() -> list[str]:
    """The four named examples already used in the dashboard (featured, abstention, journey rows)."""
    meta = json.loads((ROOT / "src/data/meta.json").read_text())
    names = {meta["featuredId"], meta["abstainId"]}
    # the original journey examples shown alongside the featured customer
    names |= {"C-47902", "C-09811"}
    return sorted(names)


def privacy_check(out: Path) -> dict:
    """Every pid-like value must match ^C-\\d{5}$ and no forbidden key may appear anywhere."""
    bad_ids, bad_keys, files = set(), set(), 0

    def walk(o):
        if isinstance(o, dict):
            is_gate = set(o) == {"name", "passed", "detail"}  # a decision gate's identifier, not a person
            for k, v in o.items():
                if k.lower() in FORBIDDEN_KEYS and not (is_gate and k == "name"):
                    bad_keys.add(k)
                if k == "pid" and not (isinstance(v, str) and PID.match(v)):
                    bad_ids.add(str(v))
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    for p in out.rglob("*.json"):
        files += 1
        if p.parent.name == "customer" and not PID.match(p.stem):
            bad_ids.add(p.stem)
        if p.name != "schema.json":
            walk(json.loads(p.read_text()))
    if bad_ids or bad_keys:
        raise ValueError(f"privacy check failed: ids {sorted(bad_ids)[:5]}, keys {sorted(bad_keys)}")
    return {"privacy_check": "passed", "files_checked": files}
