"""Evaluation: recency vs personal-rhythm scores on the train / validation / test dates.

Uses only engine/features.py, on the evaluated cohort (eligible and evidence not
Insufficient) with current-only attributes dropped. No models here: the XGBoost and
logistic-regression results stay in the published pipeline outputs.

  python -m engine evaluate [--dataset X]   writes data/out/<dataset>/eval.json and
  prints whether the early-warning result holds on that dataset. Results never
  transfer between datasets by assumption.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import numpy as np
from sklearn.metrics import average_precision_score

from .dates import resolve_dates
from .features import DEFAULT_DATASET, Store, build_features, historical
from .paths import OUT_DIR

SCORES = ["recency", "overdue_ratio", "gap_excess"]
WINDOWS = [14, 30, 45, 60, 89]
BOOTSTRAP_N = 500
BOOTSTRAP_SEED = 42


def _ap(y: np.ndarray, s: np.ndarray) -> float | None:
    return float(average_precision_score(y, s)) if 0 < y.sum() < len(y) else None


def evaluate(dataset: str | Path = DEFAULT_DATASET, *, store: Store | None = None, out_root: Path | None = None,
             bootstrap_n: int = BOOTSTRAP_N) -> dict:
    store = store or Store(dataset)
    d = resolve_dates(store.ds, store.data_end, store.cfg)
    dates = {"train": d["train"], "validation": d["validation"], "test": d["test"]}
    windows = [w for w in WINDOWS if w < store.cfg["horizon_days"]]
    cells, test_frame = [], None
    for split, as_of in dates.items():
        f = historical(build_features(as_of, store=store, cache=False))
        e = f[f["eligible"] & (f["evidence"] != "Insufficient")]
        if e["inactive_90"].isna().any():
            raise ValueError(f"{split} date {as_of} has no complete outcome window")
        if split == "test":
            test_frame = e
        for w in windows:
            x = e[e["recency"] <= w]
            y = x["inactive_90"].astype(int).to_numpy()
            ap = {s: _ap(y, x[s].to_numpy(dtype=float)) for s in SCORES}
            cells.append({"split": split, "as_of": str(as_of), "window": w, "n": int(len(x)),
                          "prevalence": float(y.mean()) if len(y) else None, "pr_auc": ap,
                          "overdue_beats_recency": None if None in (ap["overdue_ratio"], ap["recency"])
                          else ap["overdue_ratio"] > ap["recency"]})
    boot = _bootstrap(test_frame, windows, bootstrap_n)
    holds = _verdict(cells, boot, store.cfg["early_warning"]["max_recency"])
    out = {
        "dataset": store.ds.name,
        "engineering_test_only": store.ds.engineering_test_only,
        "cohort": "eligible and evidence not Insufficient; current-only attributes excluded",
        "scores": SCORES, "windows": windows, "dates": {k: str(v) for k, v in dates.items()},
        "cells": cells, "bootstrap": boot, "early_warning_result": holds,
    }
    o = (out_root or OUT_DIR) / store.ds.name
    o.mkdir(parents=True, exist_ok=True)
    (o / "eval.json").write_text(json.dumps(out, indent=2) + "\n")
    return out


def _bootstrap(e, windows: list[int], n: int) -> list[dict]:
    """Customer bootstrap (seed 42) of PR-AUC(overdue_ratio) - PR-AUC(recency), per window, on the test date."""
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    res = []
    for w in windows:
        x = e[e["recency"] <= w]
        y = x["inactive_90"].astype(int).to_numpy()
        r, o = x["recency"].to_numpy(dtype=float), x["overdue_ratio"].to_numpy(dtype=float)
        diffs = []
        for _ in range(n):
            i = rng.integers(0, len(x), len(x))
            a, b = _ap(y[i], o[i]), _ap(y[i], r[i])
            if a is not None and b is not None:
                diffs.append(a - b)
        diffs = np.array(diffs)
        res.append({"window": w, "n": int(len(x)), "samples": int(len(diffs)), "mean_diff": float(diffs.mean()),
                    "ci95": [float(np.percentile(diffs, 2.5)), float(np.percentile(diffs, 97.5))],
                    "share_positive": float((diffs > 0).mean())})
    return res


def _verdict(cells: list[dict], boot: list[dict], ew_window: int) -> dict:
    """The early-warning result holds if overdue_ratio beats recency in every date x window cell AND the
    test-date bootstrap 95% CI of the difference is above zero in the early-warning window."""
    all_cells = all(c["overdue_beats_recency"] for c in cells)
    ew = next((b for b in boot if b["window"] == ew_window), None)
    ci_ok = ew is not None and ew["ci95"][0] > 0
    return {"holds": bool(all_cells and ci_ok),
            "overdue_beats_recency_cells": f"{sum(bool(c['overdue_beats_recency']) for c in cells)} of {len(cells)}",
            f"bootstrap_ci95_window_{ew_window}": ew["ci95"] if ew else None}
