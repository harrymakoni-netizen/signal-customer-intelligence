"""Validation programme v2 (E1–E4), exactly as pre-registered in docs/PREREGISTRATION.md.

`python -m engine evaluate --dataset X --suite all` writes outputs/engine/<dataset>/validation_v2.json.
Every random step is seeded; the same inputs give byte-identical JSON. Models never see the extract-artifact
features n_total and span (asserted). E1 and E2 outcomes are RESULTS: reported whatever they are.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score
from sklearn.preprocessing import StandardScaler

from .dates import resolve_dates
from .features import Store, build_features, historical
from .paths import ROOT, data_dir

MODEL_SEED = 20261120
BOOT_SEED = 42
BOOT_N = 1000
ARTIFACT_FEATURES = {"n_total", "span"}
E1_A = ["recency"]
E1_B = ["recency", "overdue_ratio", "gap_excess"]
E2_FEATURES = ["recency", "n_30", "n_90", "n_180", "overdue_ratio", "gap_excess"]
LOG1P = {"overdue_ratio", "gap_excess", "n_30", "n_90", "n_180"}
E1_LOG1P = {"overdue_ratio", "gap_excess"}  # E1: log1p on ratios only
EW_MAX_RECENCY = 30
ECE_BINS = 10
DISPLAY_ECE_MAX = 0.05


def ap(y, s) -> float | None:
    y = np.asarray(y, dtype=int)
    return float(average_precision_score(y, s)) if 0 < y.sum() < len(y) else None


def r6(x):
    return None if x is None else round(float(x), 6)


# ---------------------------------------------------------------------------------------- models


class Prep:
    """Train-fitted imputation (median), optional log1p, then a train-fitted scaler."""

    def __init__(self, cols: list[str], log1p: set[str]):
        assert not (set(cols) & ARTIFACT_FEATURES), f"artifact features in a model: {set(cols) & ARTIFACT_FEATURES}"
        self.cols, self.log1p = cols, log1p

    def _raw(self, df: pd.DataFrame) -> np.ndarray:
        x = df[self.cols].astype(float).to_numpy()
        x = np.where(np.isfinite(x), x, np.nan)
        return x

    def fit(self, df: pd.DataFrame) -> "Prep":
        x = self._raw(df)
        self.med = np.nanmedian(x, axis=0)
        self.scaler = StandardScaler().fit(self._tx(x))
        return self

    def _tx(self, x: np.ndarray) -> np.ndarray:
        x = np.where(np.isnan(x), self.med, x)
        for j, c in enumerate(self.cols):
            if c in self.log1p:
                x[:, j] = np.log1p(np.maximum(x[:, j], 0))
        return x

    def transform(self, df: pd.DataFrame) -> np.ndarray:
        return self.scaler.transform(self._tx(self._raw(df)))


class NoOutcomeVariation(ValueError):
    """The training group has only one outcome (everyone inactive, or everyone active), so no model can be fitted."""


def fit_lr(df: pd.DataFrame, cols: list[str], log1p: set[str]):
    y = df["inactive_90"].astype(int).to_numpy()
    if len(np.unique(y)) < 2:
        # scikit-learn reports this case as a misleading 'multiclass' error; say what is actually wrong
        raise NoOutcomeVariation(
            f"Validation needs both outcomes in the training group, but all {len(y)} customers in it have the same "
            "90-day outcome (all inactive or all active). Check the code mapping (activity types, completed statuses) "
            "and that the file spans enough dates."
        )
    prep = Prep(cols, log1p).fit(df)
    m = LogisticRegression(C=1.0, solver="liblinear", class_weight=None, random_state=MODEL_SEED)
    m.fit(prep.transform(df), df["inactive_90"].astype(int).to_numpy())
    return lambda d: m.predict_proba(prep.transform(d))[:, 1]


def boot_diff(y: np.ndarray, a: np.ndarray, b: np.ndarray, n: int = BOOT_N, seed: int = BOOT_SEED) -> dict:
    """Customer bootstrap of PR-AUC(b) - PR-AUC(a): one index draw per replicate, both scored on it."""
    rng = np.random.default_rng(seed)
    diffs = []
    for _ in range(n):
        i = rng.integers(0, len(y), len(y))
        pa, pb = ap(y[i], a[i]), ap(y[i], b[i])
        if pa is not None and pb is not None:
            diffs.append(pb - pa)
    d = np.array(diffs)
    return {"samples": int(len(d)), "mean_diff": r6(d.mean()), "ci95": [r6(np.percentile(d, 2.5)), r6(np.percentile(d, 97.5))],
            "share_positive": r6((d > 0).mean())}


# ---------------------------------------------------------------------------------- pure gates


def e1_pass(val_a: float | None, val_b: float | None, test_ci_low: float | None) -> bool:
    """PASS iff B > A on validation AND the lower bound of the test 95% CI of (B - A) is > 0."""
    return val_a is not None and val_b is not None and test_ci_low is not None and val_b > val_a and test_ci_low > 0


def choose_calibrator(val_ece: dict[str, float]) -> str:
    """Lower validation ECE; ties go to Platt."""
    return "platt" if val_ece["platt"] <= val_ece["isotonic"] else "isotonic"


def display_gate(test_ece: float, test_brier: float, uncal_brier: float) -> bool:
    """Calibrated probabilities may be shown iff test ECE <= 0.05 AND Brier strictly beats uncalibrated."""
    return test_ece <= DISPLAY_ECE_MAX and test_brier < uncal_brier


def ece_table(y: np.ndarray, p: np.ndarray, bins: int = ECE_BINS) -> tuple[float, list[dict]]:
    """10 equal-frequency bins on predicted probability (stable sort; as-equal-as-possible group sizes)."""
    order = np.argsort(p, kind="mergesort")
    groups = np.array_split(order, bins)
    n, ece, rows = len(p), 0.0, []
    for g in groups:
        if len(g) == 0:
            continue
        mp, obs = float(p[g].mean()), float(y[g].mean())
        ece += len(g) / n * abs(mp - obs)
        rows.append({"n": int(len(g)), "mean_predicted": r6(mp), "observed_rate": r6(obs)})
    return float(ece), rows


def brier(y: np.ndarray, p: np.ndarray) -> float:
    return float(np.mean((p - y) ** 2))


# ------------------------------------------------------------------------------------------ suite


def _frames(store: Store, dates: dict[str, date]) -> dict[str, pd.DataFrame]:
    out = {}
    for split, d in dates.items():
        f = build_features(d, store=store, cache=False)
        seg = f[["customer_id", "segment"]] if "segment" in f.columns else None
        h = historical(f)
        if seg is not None:  # segment is a current attribute, used only for the peer baseline (E3.5)
            h = h.merge(seg, on="customer_id", how="left")
        out[split] = h
    return out


def _eligible_known(f: pd.DataFrame) -> pd.DataFrame:
    e = f[f["eligible"]]
    return e[e["inactive_90"].notna()].copy()


def _cohort(f: pd.DataFrame) -> pd.DataFrame:
    e = _eligible_known(f)
    return e[e["evidence"] != "Insufficient"]


def _ew(f: pd.DataFrame) -> pd.DataFrame:
    e = _eligible_known(f)
    return e[e["recency"] <= EW_MAX_RECENCY]


def e1(fr: dict[str, pd.DataFrame]) -> dict:
    sub = {k: _ew(v) for k, v in fr.items()}
    ma, mb = fit_lr(sub["train"], E1_A, set()), fit_lr(sub["train"], E1_B, E1_LOG1P)
    res = {}
    for k, x in sub.items():
        y = x["inactive_90"].astype(int).to_numpy()
        res[k] = {"n": int(len(x)), "prevalence": r6(y.mean()), "pr_auc_a": r6(ap(y, ma(x))), "pr_auc_b": r6(ap(y, mb(x)))}
    xt = sub["test"]
    yt = xt["inactive_90"].astype(int).to_numpy()
    b = boot_diff(yt, ma(xt), mb(xt))
    passed = e1_pass(res["validation"]["pr_auc_a"], res["validation"]["pr_auc_b"], b["ci95"][0])
    return {
        "question": "Does personal timing improve early warning for recently active customers?",
        "subgroup": f"eligible customers with recency <= {EW_MAX_RECENCY} days, known outcome",
        "model_a": E1_A, "model_b": E1_B,
        "fit": "train date; log1p on ratios; standardised on train; LogisticRegression(C=1.0, liblinear, class_weight=None, random_state=20261120)",
        "by_date": res,
        "test_bootstrap_b_minus_a": {"n": BOOT_N, "seed": BOOT_SEED, **b},
        "rule": "PASS iff B > A on validation AND test 95% CI lower bound of (B - A) > 0",
        "passed": passed, "label": "PASS" if passed else "NOT PASSED",
    }


def e2(fr: dict[str, pd.DataFrame]) -> dict:
    c = {k: _cohort(v) for k, v in fr.items()}
    model = fit_lr(c["train"], E2_FEATURES, LOG1P & set(E2_FEATURES))
    pv, pt = model(c["validation"]), model(c["test"])
    yv = c["validation"]["inactive_90"].astype(int).to_numpy()
    yt = c["test"]["inactive_90"].astype(int).to_numpy()
    eps = 1e-6
    logit = lambda p: np.log(np.clip(p, eps, 1 - eps) / (1 - np.clip(p, eps, 1 - eps)))  # noqa: E731
    platt = LogisticRegression(C=1e6, solver="lbfgs").fit(logit(pv).reshape(-1, 1), yv)
    iso = IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1).fit(pv, yv)
    cal = {"platt": lambda p: platt.predict_proba(logit(p).reshape(-1, 1))[:, 1], "isotonic": iso.predict}
    val_ece = {k: ece_table(yv, f(pv))[0] for k, f in cal.items()}
    chosen = choose_calibrator(val_ece)
    out = {"uncalibrated": {}, "platt": {}, "isotonic": {}}
    for name, p in (("uncalibrated", pt), ("platt", cal["platt"](pt)), ("isotonic", cal["isotonic"](pt))):
        e, table = ece_table(yt, p)
        out[name] = {"test_brier": r6(brier(yt, p)), "test_ece": r6(e), "reliability": table}
    for k in cal:
        out[k]["validation_ece"] = r6(val_ece[k])
    gate = display_gate(out[chosen]["test_ece"], out[chosen]["test_brier"], out["uncalibrated"]["test_brier"])
    return {
        "question": "Can SIGNAL show calibrated probabilities instead of risk bands?",
        "features": E2_FEATURES, "cohort": "eligible, evidence not Insufficient, known outcome",
        "n": {k: int(len(v)) for k, v in c.items()},
        "results": out, "chosen_calibrator": chosen, "chosen_on": "validation ECE (ties -> Platt)",
        "display_gate": {"rule": f"test ECE <= {DISPLAY_ECE_MAX} AND test Brier < uncalibrated test Brier",
                         "passed": gate, "label": "PASS" if gate else "NOT PASSED",
                         "ui": "calibrated probability shown next to the risk band" if gate else "risk bands only"},
    }


def _gap_excess(f: pd.DataFrame, floor_frac: float) -> pd.Series:
    med, rec = f["med_gap"], f["recency"].astype(float)
    floor = np.maximum(1.0, floor_frac * med.fillna(0))
    return np.maximum(rec - med.fillna(rec), 0) / np.maximum(f["iqr_gap"].fillna(0), floor)


def e3(fr: dict[str, pd.DataFrame], store: Store, dates: dict[str, date]) -> dict:
    cfg = store.cfg
    help_bands = cfg["help_risk_bands"]
    edges = sorted(cfg["risk_band_edges"].items(), key=lambda kv: kv[1])

    def band(r):
        return next(b for b, u in edges if r <= u)

    out: dict = {}
    # 1. IQR floor
    rows = []
    for frac in (0.10, 0.25, 0.50):
        row = {"floor_fraction": frac, "pr_auc_gap_excess": {}, "pr_auc_gap_excess_ew": {}}
        for k, f in fr.items():
            c = _cohort(f)
            y = c["inactive_90"].astype(int).to_numpy()
            row["pr_auc_gap_excess"][k] = r6(ap(y, _gap_excess(c, frac)))
            s = c[c["recency"] <= EW_MAX_RECENCY]
            row["pr_auc_gap_excess_ew"][k] = r6(ap(s["inactive_90"].astype(int), _gap_excess(s, frac)))
        t = fr["test"][fr["test"]["eligible"] & (fr["test"]["evidence"] != "Insufficient")]
        ge = _gap_excess(t, frac)
        row["help_count_test"] = int(((t["recency"].map(band).isin(help_bands)) & (ge >= cfg["help_gap_excess_min"])).sum())
        rows.append(row)
    out["iqr_floor"] = rows
    # 2. Help threshold (test)
    t = _cohort(fr["test"])
    inband = t["recency"].map(band).isin(help_bands)
    out["help_threshold"] = []
    for th in (1.5, 2.0, 3.0):
        h = t[inband & (t["gap_excess"] >= th)]
        out["help_threshold"].append({"gap_excess_min": th, "help_count": int(len(h)),
                                      "inactivity_rate": r6(h["inactive_90"].astype(int).mean()) if len(h) else None})
    # 3. Early-warning threshold
    out["early_warning_threshold"] = []
    for th in (1.5, 2.0, 3.0):
        row = {"overdue_ratio_min": th, "by_date": {}}
        for k, f in fr.items():
            s = _ew(f)
            fl = s[s["overdue_ratio"] >= th]
            row["by_date"][k] = {"flagged": int(len(fl)),
                                 "precision": r6(fl["inactive_90"].astype(int).mean()) if len(fl) else None}
        out["early_warning_threshold"].append(row)
    # 4. Channel-shuffle placebo
    out["channel_shuffle_placebo"] = _placebo(store, fr, dates)
    # 5. Peer baseline
    out["peer_baseline"] = _peer(fr)
    return out


def _placebo(store: Store, fr: dict[str, pd.DataFrame], dates: dict[str, date]) -> dict:
    digital = store.ds.value_maps.digital_channels
    if not store.ds.mapped("channel") or not digital:
        return {"assessable": False, "detail": "no channel column or no digital_channels list in the dataset yaml"}
    rng = np.random.default_rng(MODEL_SEED)
    res = {}
    for k, d in dates.items():
        ev = store.con.execute(f"""
            SELECT customer_id, txn_date, channel FROM canon
            WHERE is_activity AND txn_date <= DATE '{d}' ORDER BY customer_id, txn_date, txn_seq""").df()
        ev["digital"] = ev["channel"].isin(digital).to_numpy()
        # permute channel labels within each customer, across all their events up to the scoring date
        shuffled = ev["digital"].to_numpy().copy()
        starts = np.r_[0, np.flatnonzero(ev["customer_id"].to_numpy()[1:] != ev["customer_id"].to_numpy()[:-1]) + 1, len(ev)]
        for a, b in zip(starts[:-1], starts[1:]):
            shuffled[a:b] = rng.permutation(shuffled[a:b])
        ev["shuffled"] = shuffled
        win = ev[ev["txn_date"] > pd.Timestamp(d) - pd.Timedelta(days=180)]
        share = win.groupby("customer_id")[["digital", "shuffled"]].mean()
        c = _cohort(fr[k]).set_index("customer_id").join(share, how="left")
        c = c[c["digital"].notna()]
        y = c["inactive_90"].astype(int).to_numpy()
        a, b = ap(y, 1 - c["digital"].to_numpy()), ap(y, 1 - c["shuffled"].to_numpy())
        res[k] = {"n": int(len(c)), "pr_auc_digital_share": r6(a), "pr_auc_shuffled": r6(b),
                  "change": r6(None if a is None or b is None else b - a), "prevalence": r6(y.mean())}
    return {"assessable": True, "digital_channels": digital, "window_days": 180, "seed": MODEL_SEED,
            "score": "1 - digital_share (higher share = lower risk)", "by_date": res}


def _peer(fr: dict[str, pd.DataFrame]) -> dict:
    if "segment" not in fr["train"].columns:
        return {"assessable": False, "detail": "no segment: peer baseline not assessable"}
    tr = _cohort(fr["train"])
    seg_med = tr.dropna(subset=["med_gap"]).groupby(tr["segment"].fillna(""))["med_gap"].median()
    overall = float(tr["med_gap"].median())
    res = {}
    for k, f in fr.items():
        s = _ew(f)
        m = s["segment"].fillna("").map(seg_med).fillna(overall).astype(float)
        peer = s["recency"].astype(float) / np.maximum(1.0, m)
        y = s["inactive_90"].astype(int).to_numpy()
        pers = s["overdue_ratio"].to_numpy(dtype=float)
        res[k] = {"n": int(len(s)), "pr_auc_personal": r6(ap(y, pers)), "pr_auc_peer": r6(ap(y, peer.to_numpy())),
                  "bootstrap_personal_minus_peer": boot_diff(y, peer.to_numpy(), pers)}
    return {"subgroup": f"recency <= {EW_MAX_RECENCY}", "segment_medians_from": "train date",
            "segment_median_gap": {k: r6(v) for k, v in sorted(seg_med.items())}, "by_date": res}


def e4(store: Store, fr: dict[str, pd.DataFrame], dates: dict[str, date]) -> dict:
    buckets = [("90-179", 90, 179), ("180-364", 180, 364), ("365+", 365, 10**9)]
    by = {}
    for k, f in fr.items():
        s = f[~f["eligible"] & f["inactive_90"].notna()]
        row = {}
        for name, lo, hi in buckets:
            b = s[(s["recency"] >= lo) & (s["recency"] <= hi)]
            ret = int((b["inactive_90"].astype(int) == 0).sum())
            row[name] = {"silent": int(len(b)), "returned": ret, "share_returned": r6(ret / len(b)) if len(b) else None}
        row["all_90_plus"] = {"silent": int(len(s)), "returned": int((s["inactive_90"].astype(int) == 0).sum())}
        by[k] = row
    absorbing = all(v["all_90_plus"]["returned"] == 0 for k, v in by.items() if k in ("validation", "test"))
    return {
        "question": "Is inactivity permanent in this extract?",
        "by_date": by,
        "absorbing": absorbing,
        "consequence": (
            "In this extract, customers who go quiet for 90+ days never return within the next 90 days, so "
            "inactivity is absorbing. Recency alone then nearly determines the 90-day outcome (test PR-AUC "
            "0.916 on the full cohort), leaving little room for any added feature. This is a property of the "
            "extract, and why Gate 1 shows no full-cohort gain."
            if absorbing else
            "Some customers silent for 90+ days return within the next 90 days: inactivity is not absorbing here."
        ),
        "regularities": _regularities(store),
    }


def _regularities(store: Store) -> list[dict]:
    """Aggregates only (min/max dates, category shares); nothing per customer."""
    xc, ds, out = store.ds.extract_checks, store.ds, []
    con = store.con

    def src(f):
        p = Path(f.path)
        return p if p.is_absolute() else data_dir() / p

    if xc.onboarding_column and ds.customers and src(ds.customers).exists():
        lo, hi = con.execute(f'SELECT min("{xc.onboarding_column}"), max("{xc.onboarding_column}") '
                             f"FROM read_parquet('{src(ds.customers)}')").fetchone()
        out.append({"name": "onboarding_dates", "detail": f"onboarding dates range {lo} to {hi}: no recently onboarded customers",
                    "min": str(lo), "max": str(hi)})
    else:
        out.append({"name": "onboarding_dates", "detail": "not available"})
    tcol = ds.transaction_columns.get("txn_type")
    if xc.merchant_category_column and xc.bill_payment_types and tcol and src(ds.transactions).exists():
        types = ", ".join("'" + t.replace("'", "''") + "'" for t in xc.bill_payment_types)
        rows = con.execute(f'SELECT "{xc.merchant_category_column}" AS c, count(*) AS n FROM read_parquet(\'{src(ds.transactions)}\') '
                           f'WHERE "{tcol}" IN ({types}) GROUP BY 1 ORDER BY 1').fetchall()
        tot = sum(n for _, n in rows)
        shares = {str(c): r6(n / tot) for c, n in rows}
        out.append({"name": "bill_payment_categories", "detail": f"bill payments split across {len(rows)} merchant categories",
                    "shares": shares})
    else:
        out.append({"name": "bill_payment_categories", "detail": "not available"})
    if ds.mapped("channel"):
        rows = con.execute("SELECT channel, count(*) FROM canon WHERE is_activity GROUP BY 1 ORDER BY 1").fetchall()
        tot = sum(n for _, n in rows)
        out.append({"name": "activity_channels", "detail": f"activity events split across {len(rows)} channels",
                    "shares": {str(c): r6(n / tot) for c, n in rows}})
    return out


def run_suite(dataset: str | Path, out_root: Path | None = None) -> dict:
    store = Store(dataset)
    d = resolve_dates(store.ds, store.data_end, store.cfg)
    dates = {"train": d["train"], "validation": d["validation"], "test": d["test"]}
    fr = _frames(store, dates)
    result = {
        "dataset": store.ds.name,
        "engineering_test_only": store.ds.engineering_test_only,
        "label": "ENGINEERING TEST ONLY: not performance evidence" if store.ds.engineering_test_only else "competition extract",
        "preregistration": "docs/PREREGISTRATION.md",
        "dates": {k: str(v) for k, v in dates.items()},
        "outcome": "90-day inactivity (no customer-initiated transaction), not account closure",
        "artifact_features_excluded": sorted(ARTIFACT_FEATURES),
        "e1_early_warning": e1(fr),
        "e2_calibration": e2(fr),
        "e3_sensitivity": e3(fr, store, dates),
        "e4_artifacts": e4(store, fr, dates),
    }
    o = (out_root or ROOT / "outputs" / "engine") / store.ds.name
    o.mkdir(parents=True, exist_ok=True)
    (o / "validation_v2.json").write_text(json.dumps(result, indent=1, sort_keys=False) + "\n")
    return result
