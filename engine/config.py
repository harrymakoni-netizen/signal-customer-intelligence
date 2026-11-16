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
    """engine/config.yaml, with the dataset's `thresholds:` applied on top."""
    base = yaml.safe_load(ENGINE_CONFIG.read_text())
    return _merge(base, ds.thresholds) if ds else base
