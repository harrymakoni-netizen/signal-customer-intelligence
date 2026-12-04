"""Uploads fail before publishing a canonical cache when their input is unsafe to use."""

import csv
import json

import pytest

from engine.ingest import IngestError, ingest

YAML = "datasets/synthetic_alt.yaml"
HEAD = ["AcctRef", "Ref", "PostedOn", "Kind", "State", "Ccy", "Amt", "UsdPerUnit", "UsdAmt", "Via"]
VALID = ["SYN-1", "T1", "05/01/2025", "BILL", "OK", "USD", "10", "1", "10", "App"]


@pytest.mark.parametrize(("mutation", "message"), [
    ("empty", "empty"),
    ("date", "dates are blank or invalid"),
    ("currency", "unknown currency codes"),
    ("orphan", "customers missing"),
    ("customer_duplicate", "duplicate customer identifiers"),
    ("columns", "missing mapped columns"),
    ("truncated", "truncated"),
])
def test_upload_fails_with_plain_validation_message(tmp_path, mutation, message):
    src = tmp_path / "synthetic_alt"
    src.mkdir()
    record, header = VALID.copy(), HEAD.copy()
    if mutation == "date":
        record[2] = "31/02/2025"
    elif mutation == "currency":
        record[5] = "ZZZ"
    elif mutation == "orphan":
        record[0] = "SYN-2"
    elif mutation == "columns":
        header[6] = "DifferentColumn"
    with (src / "ledger.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        if mutation not in ("empty", "truncated"):
            w.writerow(record)
        if mutation == "truncated":
            f.write('"unterminated')
    with (src / "accounts.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["AcctRef", "Tier", "KycFlag", "AcctState", "Risk"])
        row = ["SYN-1", "Personal", "Y", "Open", "A"]
        w.writerow(row)
        if mutation == "customer_duplicate":
            w.writerow(row)
    with pytest.raises(IngestError, match=message):
        ingest(YAML, data_root=tmp_path, cache_root=tmp_path / "cache", out_root=tmp_path / "output")
    report = json.loads((tmp_path / "output/synthetic_alt/validation.json").read_text())
    assert report["status"] == "failed"
    assert any(message in error for error in report["errors"])
    assert not (tmp_path / "cache/synthetic_alt/canonical.parquet").exists()
