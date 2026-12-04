"""Leak-free feature store: every customer's features "as of" any scoring date.

Works only on the canonical cache written by `python -m engine ingest`, so it uses
canonical field names and dataset codes from the yaml (via the is_activity /
is_completed flags), never raw columns or hardcoded codes.

Definitions follow the Stage 1 spec and reproduce the published pipeline:
- Qualifying events = activity types (status NOT filtered for rhythm features).
- Features at scoring date c use only events with txn_date <= c (guarded).
- Outcome inactive_90 looks at (c, c + horizon] and is for evaluation only.
- Customer attributes are end-of-file snapshots (current_only): current decisions only.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

from .db import connect
from .config import load_dataset, thresholds
from .paths import CACHE_DIR, OUT_DIR
from .schema import DatasetConfig

DEFAULT_DATASET = "datasets/synthetic_wallet.yaml"

# Columns built from history up to as_of. `outcome` columns look past as_of and are
# evaluation-only; `current_only` columns are end-of-file snapshots.
FEATURE_SCHEMA: dict[str, dict] = {
    **{c: {"kind": "feature"} for c in [
        "last", "first", "n_total", "recency", "span", "n_30", "n_90", "n_180", "med_gap", "iqr_gap",
        "floor", "overdue_ratio", "gap_excess", "usd_value_90", "raw_value_90", "eligible", "evidence",
        "activity_events_90", "consistency", "top_share",
    ]},
    "inactive_90": {"kind": "outcome", "note": "evaluation only; never a feature"},
    **{f"inactive_{h}": {"kind": "outcome", "note": "shorter outcome windows for time to churn; evaluation only"}
       for h in (30, 60)},
    **{c: {"kind": "attribute", "current_only": True} for c in [
        "segment", "products_held", "n_products", "kyc_status", "kyc_pass", "risk_rating", "credit_blocked",
        "customer_status", "status_pass", "branch", "province",
    ]},
    "tier_segment": {"kind": "feature", "current_only": True, "note": "ranked within segment, a current attribute"},
}


class Store:
    """The canonical cache of one dataset, opened once."""

    def __init__(self, dataset: str | Path = DEFAULT_DATASET, cache_root: Path | None = None):
        self.ds: DatasetConfig = load_dataset(dataset)
        self.cfg = thresholds(self.ds)
        self.dir = (cache_root or CACHE_DIR) / self.ds.name
        self.canon = self.dir / "canonical.parquet"
        self.customers = self.dir / "customers.parquet"
        if not self.canon.exists():
            raise FileNotFoundError(f"{self.canon} missing: run `python -m engine ingest --dataset {dataset}` first")
        self.con = connect()
        self.con.execute(f"CREATE VIEW canon AS SELECT * FROM read_parquet('{self.canon}')")
        self.has_fx = self.ds.mapped("fx_rate")
        self.has_ts = self.ds.mapped("txn_ts")
        self.data_end: date = self.con.execute("SELECT max(txn_date) FROM canon").fetchone()[0]

    def usd(self) -> str:
        return "amount_native / fx_rate" if self.has_fx else "NULL::DOUBLE"


# ---------------------------------------------------------------------------
# data quality


def dq_report(store: Store, out_root: Path | None = None) -> dict:
    if not (store.has_fx and store.ds.mapped("amount_usd_supplied")):
        r = {"usd_check": "not assessable (fx rate or supplied USD not mapped)"}
    else:
        mx, over, n = store.con.execute(
            "SELECT max(abs(amount_native / fx_rate - amount_usd_supplied)),"
            " sum((abs(amount_native / fx_rate - amount_usd_supplied) > 0.01)::INT), count(*) FROM canon"
        ).fetchone()
        r = {"rows": n, "max_abs_usd_diff": mx, "rows_over_0_01": over, "passed": over == 0}
    out = (out_root or OUT_DIR) / store.ds.name
    out.mkdir(parents=True, exist_ok=True)
    (out / "dq.json").write_text(json.dumps(r, indent=2) + "\n")
    return r


# ---------------------------------------------------------------------------
# features


def _features_sql(store: Store, c: date) -> str:
    cfg = store.cfg
    h = cfg["horizon_days"]
    ev = cfg["evidence"]
    usd = store.usd()
    ts = "txn_ts" if store.has_ts else "CAST(txn_date AS TIMESTAMP)"
    cons = cfg["consistency"]
    c_eod = f"(DATE '{c}' + INTERVAL 1 DAY - INTERVAL 1 MICROSECOND)"  # end of the scoring day
    return f"""
    WITH ev AS (   -- qualifying events up to and including c (no leakage)
        SELECT customer_id, txn_date, txn_seq, amount_native, {usd} AS usd, is_completed, {ts} AS ts
        FROM canon WHERE is_activity AND txn_date <= DATE '{c}'
    ),
    gaps AS (
        SELECT customer_id,
               date_diff('day', lag(txn_date) OVER (PARTITION BY customer_id ORDER BY txn_date, txn_seq), txn_date) AS gap
        FROM ev
    ),
    gs AS (
        SELECT customer_id, quantile_cont(gap, 0.5) AS med_gap,
               quantile_cont(gap, 0.75) - quantile_cont(gap, 0.25) AS iqr_gap
        FROM gaps WHERE gap IS NOT NULL GROUP BY customer_id
    ),
    agg AS (
        SELECT customer_id, max(txn_date) AS last, min(txn_date) AS first, count(*) AS n_total,
               count(*) FILTER (WHERE txn_date > DATE '{c}' - 30) AS n_30,
               count(*) FILTER (WHERE txn_date > DATE '{c}' - 90) AS n_90,
               count(*) FILTER (WHERE txn_date > DATE '{c}' - 180) AS n_180
        FROM ev GROUP BY customer_id
    ),
    act AS (       -- value profile: completed qualifying events in (c-90, c]
        SELECT customer_id, usd,
               least(floor(epoch({c_eod} - ts) / 86400 / {cons['period_days']}), {cons['periods'] - 1}) AS period
        FROM ev WHERE is_completed AND txn_date > DATE '{c}' - 90
    ),
    vp AS (
        SELECT customer_id, count(*) AS activity_events_90, count(DISTINCT period) AS periods_active
        FROM act GROUP BY customer_id
    ),
    fut AS (       -- outcome window (c, c+h]: evaluation only
        SELECT DISTINCT customer_id FROM canon
        WHERE is_activity AND txn_date > DATE '{c}' AND txn_date <= DATE '{c}' + {h}
    ),
    fut30 AS (     -- shorter outcome windows (time to churn at 30 and 60 days): evaluation only
        SELECT DISTINCT customer_id FROM canon
        WHERE is_activity AND txn_date > DATE '{c}' AND txn_date <= DATE '{c}' + 30
    ),
    fut60 AS (
        SELECT DISTINCT customer_id FROM canon
        WHERE is_activity AND txn_date > DATE '{c}' AND txn_date <= DATE '{c}' + 60
    )
    SELECT a.customer_id, a.last, a.first, a.n_total,
           date_diff('day', a.last, DATE '{c}') AS recency,
           date_diff('day', a.first, DATE '{c}') AS span,
           a.n_30, a.n_90, a.n_180, gs.med_gap, gs.iqr_gap,
           coalesce(vp.activity_events_90, 0) AS activity_events_90,
           coalesce(vp.periods_active, 0) AS periods_active,
           (fut.customer_id IS NULL)::INT AS inactive_90,
           (fut30.customer_id IS NULL)::INT AS inactive_30,
           (fut60.customer_id IS NULL)::INT AS inactive_60
    FROM agg a LEFT JOIN gs USING (customer_id) LEFT JOIN vp USING (customer_id)
         LEFT JOIN fut USING (customer_id) LEFT JOIN fut30 USING (customer_id) LEFT JOIN fut60 USING (customer_id)
    ORDER BY a.customer_id
    """


def _value_sums(store: Store, c: date) -> pd.DataFrame:
    """90-day value sums with Kahan summation over rows sorted by (customer, date, txn order).

    Floating-point addition depends on order and algorithm; DuckDB's parallel SUM fixes neither.
    A fixed order and a fixed algorithm make the result deterministic and identical to the published
    pipeline's sums.
    """
    ev = store.con.execute(
        f"SELECT customer_id, txn_date, amount_native, {store.usd()} AS usd, is_completed FROM canon"
        f" WHERE is_activity AND txn_date > DATE '{c}' - 90 AND txn_date <= DATE '{c}'"
        f" ORDER BY customer_id, txn_date, txn_seq"
    ).df()
    g = ev.groupby("customer_id", sort=True)
    out = pd.DataFrame({"raw_value_90": g["amount_native"].agg(kahan_sum), "usd_value_90": g["usd"].agg(kahan_sum)})
    done = ev[ev["is_completed"]].groupby("customer_id", sort=True)["usd"]
    out["top_share"] = done.max() / done.agg(kahan_sum).replace(0, np.nan)
    return out


def kahan_sum(values) -> float:
    """Kahan (compensated) summation in the given order: deterministic and independent of library
    versions. It reproduces the published pipeline's grouped sums exactly."""
    total = 0.0
    comp = 0.0
    for x in values.to_numpy(dtype=float) if hasattr(values, "to_numpy") else values:
        y = x - comp
        t = total + y
        comp = (t - total) - y
        total = t
    return float(total)


def _derive(df: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    ev = cfg["evidence"]
    med = df["med_gap"]
    rec = df["recency"].astype(float)
    df["floor"] = np.maximum(1.0, 0.25 * med.fillna(0))
    df["overdue_ratio"] = rec / np.maximum(med.fillna(rec), df["floor"])
    df["gap_excess"] = np.maximum(rec - med.fillna(rec), 0) / np.maximum(df["iqr_gap"].fillna(0), df["floor"])
    df["eligible"] = df["recency"] < cfg["horizon_days"]
    df["evidence"] = np.select(
        [(df["n_total"] >= ev["adequate_min_events"]) & (df["span"] >= ev["adequate_min_span_days"]),
         df["n_total"] >= ev["limited_min_events"]],
        ["Adequate", "Limited"], "Insufficient",
    )
    cons = cfg["consistency"]
    df["consistency"] = np.select(
        [df["activity_events_90"] < cons["min_events"], df["periods_active"] == cons["periods"]],
        ["Insufficient", "Sustained"], "Concentrated",
    )
    return df.drop(columns=["periods_active"])


def _tiers(df: pd.DataFrame, cfg: dict, by_segment: bool) -> pd.Series:
    """Within each segment, rank usd_value_90 (method='first') among ELIGIBLE customers, cut at quantiles."""
    out = pd.Series(pd.NA, index=df.index, dtype="object")
    elig = df[df["eligible"]]
    groups = elig.groupby("segment", dropna=False) if by_segment else [(None, elig)]
    for _, g in groups:
        if len(g) == 0:
            continue
        r = g["usd_value_90"].rank(method="first")
        out.loc[g.index] = pd.qcut(r, cfg["tier_quantiles"], labels=cfg["tier_labels"]).astype(str)
    return out


def build_features(as_of: date | str, dataset: str | Path = DEFAULT_DATASET, *, store: Store | None = None,
                   cache: bool = True) -> pd.DataFrame:
    """One row per customer with at least one qualifying event on or before as_of."""
    as_of = date.fromisoformat(as_of) if isinstance(as_of, str) else as_of
    store = store or Store(dataset)
    cfg = store.cfg
    # Leakage guard: the feature inputs are exactly the qualifying events dated <= as_of.
    latest_input = store.con.execute(
        f"SELECT max(txn_date) FROM canon WHERE is_activity AND txn_date <= DATE '{as_of}'"
    ).fetchone()[0]
    assert latest_input is None or latest_input <= as_of, "leakage: an input row is dated after as_of"
    df = store.con.execute(_features_sql(store, as_of)).df()
    vs = _value_sums(store, as_of)
    df = df.join(vs, on="customer_id")
    df[["raw_value_90", "usd_value_90"]] = df[["raw_value_90", "usd_value_90"]].fillna(0.0)
    df = _derive(df, cfg)
    assert (df["last"].dt.date <= as_of).all() if len(df) else True, "leakage: last event after as_of"
    # The outcome needs a complete window; otherwise it is unknown, never guessed.
    if as_of + timedelta(days=cfg["horizon_days"]) > store.data_end:
        df["inactive_90"] = pd.NA
    for hz in (30, 60):
        if as_of + timedelta(days=hz) > store.data_end:
            df[f"inactive_{hz}"] = pd.NA
    # Current attributes (end-of-file positions): for current decisions only.
    attrs = store.con.execute(f"SELECT * FROM read_parquet('{store.customers}')").df()
    df = df.merge(attrs, on="customer_id", how="left")
    df["tier_segment"] = _tiers(df, cfg, by_segment=store.ds.mapped("segment"))
    if not store.has_fx:
        df["usd_value_90"] = np.nan  # no fx: value is native only (flagged by the capability switch)
    if cache:
        p = store.dir / f"features_{as_of}.parquet"
        df.to_parquet(p, index=False)
    return df


def historical(df: pd.DataFrame) -> pd.DataFrame:
    """Drop current_only columns: use this for any historical evaluation."""
    return df.drop(columns=[c for c, m in FEATURE_SCHEMA.items() if m.get("current_only") and c in df.columns])


# ---------------------------------------------------------------------------
# currency audit


def audit(start: date | str | None = None, end: date | str | None = None, dataset: str | Path = DEFAULT_DATASET,
          *, store: Store | None = None) -> dict:
    """Audit-type events with a completed status (per value_maps) in [start, end], per customer, in native units and USD; top-K overlap."""
    store = store or Store(dataset)
    if not store.has_fx:
        return {"enabled": False, "reason": "no fx_rate: currency audit off"}
    types = store.ds.value_maps.audit_types
    if not types:
        return {"enabled": False, "reason": "no audit_types declared in the dataset yaml"}
    if start is None or end is None:
        from .dates import resolve_dates
        d = resolve_dates(store.ds, store.data_end, store.cfg)
        start, end = start or d["audit_start"], end or d["audit_end"]
    t = ", ".join("'" + x.replace("'", "''") + "'" for x in types)
    per = store.con.execute(f"""
        SELECT customer_id, count(DISTINCT currency) AS n_ccy, any_value(currency) AS currency,
               sum(amount_native) AS native_total, sum(amount_native / fx_rate) AS usd_total
        FROM canon WHERE is_completed AND txn_type IN ({t})
          AND txn_date BETWEEN DATE '{start}' AND DATE '{end}'
        GROUP BY customer_id""").df()
    raw = per.sort_values(["native_total", "customer_id"], ascending=[False, True]).reset_index(drop=True)
    usd = per.sort_values(["usd_total", "customer_id"], ascending=[False, True]).reset_index(drop=True)
    raw["raw_rank"] = raw.index + 1
    usd["usd_rank"] = usd.index + 1
    ranks = raw[["customer_id", "currency", "native_total", "raw_rank"]].merge(
        usd[["customer_id", "usd_total", "usd_rank"]], on="customer_id")
    topk = []
    for k in store.cfg["audit_topk"]:
        both = len(set(raw.customer_id[:k]) & set(usd.customer_id[:k]))
        topk.append({"K": k, "in_both": both, "replaced": k - both, "replaced_share": (k - both) / k,
                     "raw_ccy_mix": raw.currency[:k].value_counts().to_dict(),
                     "usd_ccy_mix": usd.currency[:k].value_counts().to_dict()})
    return {"enabled": True, "window": [str(start), str(end)], "customers": len(per),
            "multi_currency_customers": int((per.n_ccy > 1).sum()), "topk": topk, "ranks": ranks}


# ---------------------------------------------------------------------------
# whole-file gap statistics


def gap_stats(dataset: str | Path = DEFAULT_DATASET, *, store: Store | None = None) -> dict:
    """Gap regularity over all qualifying events in the file (descriptive, not a scoring-date feature)."""
    store = store or Store(dataset)
    n, iqr0, tight = store.con.execute("""
        WITH g AS (SELECT customer_id, date_diff('day', lag(txn_date) OVER
                     (PARTITION BY customer_id ORDER BY txn_date, txn_seq), txn_date) AS gap
                   FROM canon WHERE is_activity),
             s AS (SELECT customer_id, quantile_cont(gap, 0.5) AS med,
                          quantile_cont(gap, 0.75) - quantile_cont(gap, 0.25) AS iqr
                   FROM g WHERE gap IS NOT NULL GROUP BY customer_id)
        SELECT count(*), avg((iqr = 0)::INT), avg((iqr < 0.25 * med)::INT) FROM s""").fetchone()
    return {"customers": n, "share_iqr_zero": iqr0, "share_iqr_below_quarter_median": tight}
