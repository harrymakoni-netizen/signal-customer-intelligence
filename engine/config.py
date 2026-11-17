"""Load a dataset yaml and the engine thresholds, with per-dataset overrides."""

from __future__ import annotations

import copy
from pathlib import Path

import yaml

from .paths import ROOT
from .schema import DatasetConfig

ENGINE_CONFIG = Path(__file__).with_name("config.yaml")


def load_dataset(path: str | Path) -> DatasetConfig:
    p = Path(path)
    if not p.is_absolute():
        p = ROOT / p
    return DatasetConfig.model_validate(yaml.safe_load(p.read_text()))


def _merge(base: dict, over: dict, where: str = "") -> dict:
    out = copy.deepcopy(base)
    for k, v in over.items():
        if k not in base:
            raise KeyError(f"unknown threshold override: {where}{k}")
        out[k] = _merge(base[k], v, f"{where}{k}.") if isinstance(v, dict) and isinstance(base[k], dict) else v
    return out


def thresholds(ds: DatasetConfig | None = None) -> dict:
    """engine/config.yaml, with the dataset's `thresholds:` applied on top, then (J4) a four-eyes-approved
    change for this dataset if SIGNAL_APPROVED_CONFIG_DIR is set and holds <dataset>.json. The committed
    outputs are never built with that variable."""
    import json
    import os

    base = yaml.safe_load(ENGINE_CONFIG.read_text())
    if not ds:
        return base
    cfg = _merge(base, ds.thresholds)
    d = os.environ.get("SIGNAL_APPROVED_CONFIG_DIR")
    if d and (Path(d) / f"{ds.name}.json").exists():
        cfg = _merge(cfg, json.loads((Path(d) / f"{ds.name}.json").read_text())["overrides"])
    return cfg


# J4 sandbox: the thresholds a supervisor may change, with their allowed ranges.
SANDBOX_KEYS = {
    "help_gap_excess_min": (0.5, 10.0),
    "early_warning.min_overdue_ratio": (1.0, 10.0),
    "early_warning.max_recency": (1, 89),
    "sell_max_products": (0, 10),
    "investigate_recent_days": (1, 89),
    "risk_band_edges.Normal": (1, 88),
    "risk_band_edges.Watch": (1, 88),
    "risk_band_edges.Elevated": (1, 88),
}


def sandbox_overrides(flat: dict[str, float]) -> dict:
    """Validate flat {"a.b": value} overrides and return the nested dict for _merge."""
    out: dict = {}
    for k, v in flat.items():
        if k not in SANDBOX_KEYS:
            raise KeyError(f"not a sandbox threshold: {k}")
        lo, hi = SANDBOX_KEYS[k]
        if not (lo <= float(v) <= hi):
            raise ValueError(f"{k} must be between {lo} and {hi}")
        v = int(v) if float(v).is_integer() and k != "help_gap_excess_min" and "ratio" not in k else float(v)
        node = out
        *path, last = k.split(".")
        for part in path:
            node = node.setdefault(part, {})
        node[last] = v
    return out
