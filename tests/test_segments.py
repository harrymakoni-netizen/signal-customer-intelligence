"""Behavioural k-means segments: determinism, silhouette choice of k, size order, suppression, outputs."""
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from engine.segments import FEATURES, build_segments, choose_k, feature_frame

CFG = {"segments": {"k_min": 3, "k_max": 7, "seed": 7, "silhouette_sample": 5000, "min_cell": 10}}
ROLES = {"train": "2026-01-31", "validation": "2026-05-02", "test": "2026-08-01"}


def blobs(n_per: int, centers: list[list[float]], seed: int) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []
    for c in centers:
        rows.append(rng.normal(c, 0.3, size=(n_per, len(c))))
    x = np.vstack(rows)
    df = pd.DataFrame(np.abs(x), columns=["recency", "med_gap", "iqr_gap", "n_90", "usd_value_90", "n_products"])
    df["usd_value_90"] = np.expm1(df["usd_value_90"])
    df["raw_value_90"] = df["usd_value_90"]
    df["customer_id"] = [f"C-{i + 1:05d}" for i in range(len(df))]
    return df


CENTERS = [[1, 1, 1, 1, 1, 1], [8, 8, 8, 8, 8, 8], [1, 8, 1, 8, 1, 8], [8, 1, 8, 1, 8, 1]]


def run(seed=1):
    feats = {r: blobs(60, CENTERS, seed + i) for i, r in enumerate(ROLES)}
    acts = {r: {p: ("Help" if j % 2 else "Wait") for j, p in enumerate(f["customer_id"])} for r, f in feats.items()}
    return build_segments(feats, ROLES, acts, CFG, has_fx=True)


def test_silhouette_picks_the_true_number_of_clusters():
    out = run()
    assert out["k"] == 4
    assert max(out["silhouette_by_k"], key=lambda k: out["silhouette_by_k"][k]) == "4"
    assert set(out["silhouette_by_k"]) == {"3", "4", "5", "6", "7"}


def test_deterministic_with_fixed_seed():
    assert json.dumps(run()) == json.dumps(run())


def test_segments_are_numbered_by_size_and_cover_every_customer():
    feats = {r: blobs(40, CENTERS, 3) for r in ROLES}
    # make one blob bigger at the train date
    feats["train"] = pd.concat([feats["train"], blobs(40, [CENTERS[2]], 9).assign(
        customer_id=[f"C-{i:05d}" for i in range(161, 201)])])
    acts = {r: {p: "Wait" for p in f["customer_id"]} for r, f in feats.items()}
    out = build_segments(feats, ROLES, acts, CFG, has_fx=True)
    train = out["dates"]["2026-01-31"]
    sizes = [p["size"]["value"] for p in train["profiles"]]
    assert sizes == sorted(sizes, reverse=True)
    labels = train["labels"]
    assert len(labels) == 200 and set(labels) <= {"1", "2", "3", "4"}


def test_small_groups_are_suppressed():
    feats = {r: blobs(60, CENTERS, 5) for r in ROLES}
    acts = {r: {p: ("Sell" if j == 0 else "Wait") for j, p in enumerate(f["customer_id"])} for r, f in feats.items()}
    out = build_segments(feats, ROLES, acts, CFG, has_fx=True)
    mixes = [p["action_mix"] for p in out["dates"]["2026-08-01"]["profiles"]]
    sell = [m["Sell"] for m in mixes if "Sell" in m]
    assert sell == [{"value": None, "suppressed": True}]  # one customer: never shown


def test_missing_feature_is_left_out_not_invented():
    df = blobs(20, CENTERS, 2).drop(columns=["n_products"])
    fr = feature_frame(df, list(df["customer_id"]), has_fx=True)
    assert "n_products" not in fr.columns and set(fr.columns) <= set(FEATURES)


def test_stability_reported_between_validation_and_test():
    s = run()["stability"]
    assert 0.9 <= s["adjusted_rand_index"] <= 1.0  # same well-separated structure on both dates


def test_choose_k_tie_prefers_smaller_k():
    x = np.vstack([np.zeros((30, 2)), np.ones((30, 2)) * 10, np.ones((30, 2)) * 20])
    k, _ = choose_k(x, 3, 4, 0, 1000)
    assert k == 3


@pytest.mark.parametrize("ds", ["bancabc_2026", "synthetic_alt", "synthetic_rich"])
def test_published_segments_file(ds):
    p = Path("outputs/engine") / ds / "segments.json"
    if not p.exists():
        pytest.skip("segments not built")
    s = json.loads(p.read_text())
    assert 3 <= s["k"] <= 7 and s["label"].startswith("Descriptive")
    best = max(s["silhouette_by_k"], key=lambda k: (s["silhouette_by_k"][k], -int(k)))
    assert int(best) == s["k"]
    for d in s["dates"].values():
        assert set(d["labels"]) <= {".", *map(str, range(1, s["k"] + 1))}
