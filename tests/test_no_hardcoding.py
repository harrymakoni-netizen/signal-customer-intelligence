"""No dataset code (activity types, statuses, KYC values, products…) may be hardcoded in engine code."""

import ast
import re
from pathlib import Path

import pytest
import yaml

from engine.paths import ROOT

ENGINE_PY = sorted((ROOT / "engine").glob("*.py"))


def dataset_codes() -> set[str]:
    codes: set[str] = set()
    for p in (ROOT / "datasets").glob("*.yaml"):
        for v in yaml.safe_load(p.read_text())["value_maps"].values():
            codes |= set(v) | (set(v.values()) if isinstance(v, dict) else set())
    return codes


@pytest.mark.parametrize("path", ENGINE_PY, ids=lambda p: p.name)
def test_no_dataset_codes_in_engine(path):
    strings = [n.value for n in ast.walk(ast.parse(path.read_text())) if isinstance(n, ast.Constant) and isinstance(n.value, str)]
    def used(code: str, s: str) -> bool:
        # short codes (Y, N, A…) collide with prose, so only an exact literal counts for them
        if len(code) < 3:
            return s == code
        return re.search(rf"(?<![\w-]){re.escape(code)}(?![\w-])", s) is not None

    hits = sorted({c for c in dataset_codes() for s in strings if used(c, s)})
    assert not hits, f"{path.name} hardcodes dataset codes: {hits}"
