"""SIGNAL's business definitions in one place (seeds in config/definitions.json; IT overrides via SIGNAL_DEFINITIONS).

Everything that decides what a number means on screen lives here and is reused by the engine modules:
  dormancy threshold per account type, the dormancy definition text, the tariff rules that estimate fee revenue,
  value tiers by estimated revenue, alert stages and the time-to-churn wording.
The server reads the same JSON (src/server/definitions.ts) for labels and for the IT edit screens.
"""

from __future__ import annotations

import copy
import json
import os
from pathlib import Path

import pandas as pd

from .paths import ROOT

SEED = ROOT / "config" / "definitions.json"


REPLACED = ("by_account_type", "rules", "fx_rates")  # IT edits these whole, so a type or rule they delete is gone


def _merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict) and k not in REPLACED:
            out[k] = _merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def load_definitions(override: str | Path | None = None) -> dict:
    """The seed definitions, merged with an override file (SIGNAL_DEFINITIONS or `override`) when one exists."""
    d = json.loads(SEED.read_text())
    path = override or os.environ.get("SIGNAL_DEFINITIONS")
    if path and Path(path).exists():
        d = _merge(d, json.loads(Path(path).read_text()))
    return d


# ---------------------------------------------------------------------------------------------------- dormancy


def threshold_for(account_type: str | None, defs: dict) -> int:
    """Dormancy threshold in days for an account type: case-insensitive, and a type name that contains a configured key
    (for example a key followed by the word "account") uses that key's threshold."""
    dm = defs["dormancy"]
    if account_type:
        t = str(account_type).strip().lower()
        by = {k.lower(): int(v) for k, v in dm["by_account_type"].items()}
        if t in by:
            return by[t]
        for k, v in sorted(by.items(), key=lambda kv: -len(kv[0])):  # longest name first: "tobacco farmers" before "farm"
            if k in t:
                return v
    return int(dm["default_days"])


def is_dormant(days_silent: int, threshold: int) -> bool:
    """A customer counts as dormant once the silence reaches the threshold (90 days with a 90-day threshold)."""
    return days_silent >= threshold


def dormancy_text(days: int, defs: dict) -> str:
    return defs["dormancy"]["definition"].format(days=days)


# ---------------------------------------------------------------------------------------------------- tariffs


def tariff_fee(rule: dict, amount: float) -> float:
    """Fee for one transaction (per_transaction rules) in the rule's currency: pct of the amount, then min, then max."""
    if rule["basis"] != "per_transaction" or rule.get("pct") is None:
        return 0.0
    fee = abs(float(amount)) * float(rule["pct"]) / 100.0
    if rule.get("min") is not None:
        fee = max(fee, float(rule["min"]))
    if rule.get("max") is not None:
        fee = min(fee, float(rule["max"]))
    return round(fee, 6)


def rule_for(txn_type: str, currency: str, defs: dict) -> dict | None:
    """The first per-transaction rule that prices this transaction type in this currency (None: no fee estimated)."""
    rv = defs["revenue"]
    for r in defs["tariffs"]["rules"]:
        if r["basis"] != "per_transaction" or r.get("pct") is None or txn_type not in r["txn_types"]:
            continue
        if r["currency"] == currency or (r["currency"] == "USD" and currency not in ("USD", "ZWG")
                                         and rv.get("apply_usd_rules_to_other_currencies")):
            return r
    return None


def monthly_rules(defs: dict) -> list[dict]:
    """Monthly fees that apply to holders of a product (amount set and product list given)."""
    return [r for r in defs["tariffs"]["rules"] if r["basis"] == "monthly" and r.get("fixed") is not None and r["products"]]


# ---------------------------------------------------------------------------------------------------- tiers


def value_tiers(revenue: pd.Series, defs: dict) -> pd.Series:
    """Tier names and shares from the definitions (top 10%, next 30%, the rest), by estimated revenue; ties by order."""
    if revenue.empty:
        return pd.Series(dtype=object)
    rank = revenue.rank(ascending=False, method="first") / len(revenue)  # share of customers at or above
    out = pd.Series(defs["tiers"]["rest"], index=revenue.index, dtype=object)
    for cut in sorted(defs["tiers"]["cuts"], key=lambda c: -c["top_share"]):
        out[rank <= cut["top_share"]] = cut["name"]
    return out


# ---------------------------------------------------------------------------------------------------- alerts


def stage_days(threshold: int, defs: dict) -> tuple[int, int]:
    """The days silent at which Early warning and At risk begin: fractions of the customer's own dormancy threshold
    (a third and two-thirds, so 30 and 60 days on a 90-day account, 60 and 120 on a 180-day savings account)."""
    al = defs["alerts"]
    (e0, e1), (r0, r1) = al["early_after"], al["risk_after"]
    return round(threshold * e0 / e1), round(threshold * r0 / r1)


def alert_stage(days_silent: int, threshold: int, overdue_ratio: float | None, defs: dict) -> str | None:
    """The alert stage (names from the definitions), by days silent against the customer's own threshold:
    the first stage from a third of it, the second from two-thirds, the last once it is reached (for the next
    `dormant_recent_days` only); None otherwise. `overdue_ratio` is not used here; it only drives the
    "unusual for them" tag."""
    al = defs["alerts"]
    early, risk, dormant = al["stages"]
    e_at, r_at = stage_days(threshold, defs)
    if days_silent >= threshold:
        return dormant if days_silent < threshold + int(al["dormant_recent_days"]) else None
    if days_silent >= r_at:
        return risk
    if days_silent >= e_at:
        return early
    return None


def unusual(overdue_ratio: float | None, defs: dict) -> bool:
    """'Unusual for them': the current silence breaks the customer's own pattern."""
    return overdue_ratio is not None and overdue_ratio >= float(defs["alerts"]["unusual_min_overdue_ratio"])


def time_to_churn_text(share: float | None, defs: dict, days: int = 90) -> str:
    """One horizon's line; "not enough similar customers" when the group was too small (never interpolated)."""
    t = defs["time_to_churn"]
    if share is None:
        return t["unavailable"].format(days=days)
    return t["template"].format(pct=round(100 * share), days=days)
