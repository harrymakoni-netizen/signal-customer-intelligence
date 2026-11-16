"""Scoring and audit dates come from the data, unless the dataset yaml pins them."""

from __future__ import annotations

from datetime import date, timedelta

from .schema import DatasetConfig


def last_full_quarter(data_end: date) -> tuple[date, date]:
    """The last calendar quarter that ends on or before data_end."""
    q_start_month = 3 * ((data_end.month - 1) // 3) + 1
    this_q_start = date(data_end.year, q_start_month, 1)
    nxt = date(data_end.year + (q_start_month == 10), (q_start_month + 2) % 12 + 1, 1)
    if data_end == nxt - timedelta(days=1):  # data_end is the last day of its quarter
        return this_q_start, data_end
    end = this_q_start - timedelta(days=1)
    return date(end.year, end.month - 2, 1), end


def resolve_dates(ds: DatasetConfig, data_end: date, cfg: dict) -> dict:
    d = cfg["default_dates"]
    test = data_end - timedelta(days=d["test_offset_days"])
    validation = test - timedelta(days=d["split_step_days"])
    train = validation - timedelta(days=d["split_step_days"])
    a_start, a_end = last_full_quarter(data_end)
    defaults = {"train": train, "validation": validation, "test": test,
                "audit_start": a_start, "audit_end": a_end, "evidence_demo": None}
    out, source = {}, {}
    for k, v in defaults.items():
        o = getattr(ds.dates, k)
        out[k], source[k] = (o, "dataset yaml") if o else (v, "default from data" if v else "not set")
    if out["audit_start"] > out["audit_end"]:
        raise ValueError("audit_start is after audit_end")
    if not out["train"] < out["validation"] < out["test"]:
        raise ValueError("scoring dates must be train < validation < test")
    horizon = cfg["horizon_days"]
    if out["test"] + timedelta(days=horizon) > data_end:
        raise ValueError(f"test date {out['test']} has no complete {horizon}-day outcome window before {data_end}")
    return {"data_end": data_end, **out, "source": source}
