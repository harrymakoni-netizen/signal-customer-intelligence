"""Behavioural segments: k-means on standardised behaviour at each scoring date.

Descriptive segmentation, not a prediction. Population: the customers on the date's worklist (eligible).
Features (history up to the scoring date only): recency, median gap, IQR of gaps, events in the last 90 days,
log(1 + USD value over 90 days) (native value when the dataset has no FX), number of products held; a
channel-mix share is used only if the feature store has one (none of the current datasets does).

k is chosen in [k_min, k_max] by silhouette score on the train date (fixed seed); the scaler and the model
are fitted on the train date and applied unchanged to the other dates. Segments are numbered by size at the
train date (1 = largest). Stability: a second model with the same k is fitted on the validation date and on
the test date; both assign the test-date customers and the adjusted Rand index of the two labelings is
reported. Group sizes and medians under `min_cell` customers are suppressed.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.metrics import adjusted_rand_score, silhouette_score
from sklearn.preprocessing import StandardScaler

FEATURES = ["recency", "med_gap", "iqr_gap", "n_90", "log_value_90", "n_products"]
OPTIONAL = ["digital_share"]  # channel mix, used only when present


def feature_frame(feats: pd.DataFrame, pids: list[str], has_fx: bool) -> pd.DataFrame:
    """One row per worklist customer (sorted by pid), model features only; missing values -> median."""
    df = feats.set_index("customer_id").reindex(sorted(pids))
    value = df["usd_value_90"] if has_fx else df["raw_value_90"]
    out = pd.DataFrame(index=df.index)
    for c in ["recency", "med_gap", "iqr_gap", "n_90", "log_value_90", "n_products"]:
        src = value if c == "log_value_90" else df[c] if c in df.columns else None
        if src is None or pd.to_numeric(src, errors="coerce").notna().sum() == 0:
            continue  # not in this dataset (e.g. no product holdings): the feature is left out, and listed
        v = pd.to_numeric(src, errors="coerce")
        out[c] = np.log1p(v.clip(lower=0)) if c == "log_value_90" else v
    for c in OPTIONAL:
        if c in df.columns and df[c].notna().any():
            out[c] = pd.to_numeric(df[c], errors="coerce")
    return out.fillna(out.median(numeric_only=True)).fillna(0.0)


def choose_k(x: np.ndarray, k_min: int, k_max: int, seed: int, sample: int) -> tuple[int, dict[int, float]]:
    """Silhouette score per k (same customer sample for every k); the best k (ties -> smaller k)."""
    scores: dict[int, float] = {}
    for k in range(k_min, k_max + 1):
        labels = KMeans(n_clusters=k, n_init=10, random_state=seed).fit_predict(x)
        scores[k] = float(silhouette_score(x, labels, sample_size=min(sample, len(x)), random_state=seed))
    best = max(scores, key=lambda k: (round(scores[k], 6), -k))
    return best, scores


def _relabel(labels: np.ndarray, k: int) -> np.ndarray:
    """Number segments by size (0 = largest; ties by original label) so the output is stable."""
    sizes = np.bincount(labels, minlength=k)
    order = sorted(range(k), key=lambda c: (-sizes[c], c))
    remap = np.empty(k, dtype=int)
    for new, old in enumerate(order):
        remap[old] = new
    return remap


def _cell(n: int, min_cell: int):
    return {"value": None, "suppressed": True} if n < min_cell else {"value": 5 * round(n / 5), "suppressed": False}


def _r(x, nd=2):
    return None if x is None or (isinstance(x, float) and math.isnan(x)) else round(float(x), nd)


def build_segments(feats: dict[str, pd.DataFrame], roles: dict, actions: dict[str, dict[str, str]],
                   cfg: dict, has_fx: bool) -> dict:
    """feats/actions keyed by role; actions[role] maps pid -> action at that date."""
    sc = cfg["segments"]
    seed, min_cell = int(sc["seed"]), int(sc["min_cell"])
    frames = {r: feature_frame(feats[r], list(actions[r]), has_fx) for r in roles if r in actions}
    train = frames["train"]
    cols = [c for c in train.columns if all(c in fr.columns for fr in frames.values())]
    scaler = StandardScaler().fit(train[cols].to_numpy())
    xt = scaler.transform(train[cols].to_numpy())
    k, scores = choose_k(xt, int(sc["k_min"]), int(sc["k_max"]), seed, int(sc["silhouette_sample"]))
    model = KMeans(n_clusters=k, n_init=10, random_state=seed).fit(xt)
    remap = _relabel(model.labels_, k)

    dates_out = {}
    for role, fr in frames.items():
        lab = remap[model.predict(scaler.transform(fr[cols].to_numpy()))]
        pids = list(fr.index)
        acts = actions[role]
        profiles = []
        for c in range(k):
            mask = lab == c
            n = int(mask.sum())
            sub = fr[mask]
            show = n >= min_cell
            mix: dict[str, int] = {}
            for p in np.array(pids)[mask]:
                mix[acts[p]] = mix.get(acts[p], 0) + 1
            profiles.append({
                "segment": c + 1,
                "size": _cell(n, min_cell),
                "median": {f: (_r(sub[f].median()) if show else None) for f in cols},
                "value_90_median": (_r(math.expm1(sub["log_value_90"].median()), 0)
                                    if show and "log_value_90" in cols else None),
                "action_mix": {a: _cell(m, min_cell) for a, m in sorted(mix.items())},
            })
        # compact assignment: character i is the segment of pseudonym C-(i+1), "." if not on the worklist
        width = max(int(p[2:]) for p in pids) if pids else 0
        chars = ["."] * width
        for p, l in zip(pids, lab):
            chars[int(p[2:]) - 1] = str(int(l) + 1)
        dates_out[str(roles[role])] = {"role": role, "customers": _cell(len(pids), min_cell),
                                       "profiles": profiles, "labels": "".join(chars)}

    stability = None
    if "validation" in frames and "test" in frames:
        test_x = None
        assigned = []
        for role in ("validation", "test"):
            fr = frames[role]
            s2 = StandardScaler().fit(fr[cols].to_numpy())
            m2 = KMeans(n_clusters=k, n_init=10, random_state=seed).fit(s2.transform(fr[cols].to_numpy()))
            test_x = frames["test"][cols].to_numpy()
            assigned.append(m2.predict(s2.transform(test_x)))
        stability = {
            "adjusted_rand_index": _r(adjusted_rand_score(assigned[0], assigned[1]), 4),
            "method": "Models with the same k fitted separately on the validation and test dates both assign the "
                      "test-date customers; ARI of the two labelings (1 = identical, 0 = chance).",
        }

    return {
        "label": "Descriptive segmentation, not a prediction.",
        "method": __doc__.strip().split("\n\n", 1)[1].replace("\n", " "),
        "features": cols,
        "value_basis": "usd" if has_fx else "native",
        "k": k,
        "silhouette_by_k": {str(kk): _r(v, 4) for kk, v in scores.items()},
        "seed": seed,
        "train_date": str(roles["train"]),
        "scaler": {"mean": [_r(v, 6) for v in scaler.mean_], "scale": [_r(v, 6) for v in scaler.scale_]},
        "centroids_standardised": [[_r(v, 4) for v in model.cluster_centers_[np.where(remap == c)[0][0]]]
                                   for c in range(k)],
        "stability": stability,
        "dates": dates_out,
    }


def worklist_actions(path: Path) -> dict[str, str]:
    """pid -> action from a columnar worklist.json."""
    w = json.loads(path.read_text())
    ci, ai = w["columns"].index("pid"), w["columns"].index("action")
    acts = w["dicts"]["action"]
    return {r[ci]: acts[r[ai]] for r in w["rows"]}
