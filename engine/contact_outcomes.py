"""Measure whether customers returned after a contact or campaign start."""

from __future__ import annotations

from bisect import bisect_right
from datetime import date, timedelta
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .features import Store

RETURN_DAYS = 30


def activity_index(store: Store) -> dict:
    """Keep only distinct completed customer-initiated dates and the observation cutoff."""
    rows = store.con.execute("""
        SELECT customer_id, list(DISTINCT CAST(txn_date AS VARCHAR) ORDER BY CAST(txn_date AS VARCHAR))
        FROM canon
        WHERE is_activity AND NOT is_bank_initiated AND is_completed AND txn_date IS NOT NULL
        GROUP BY customer_id
        ORDER BY customer_id
    """).fetchall()
    return {"observed_through": str(store.data_end), "byPid": dict(rows)}


def measure(index: dict, as_of: date, windows: list[dict]) -> dict:
    """A later completed activity on days 1–30 counts. An open observation window stays pending."""
    observed = min(as_of, date.fromisoformat(index["observed_through"]))
    outcomes = {}
    for window in windows:
        start = date.fromisoformat(window["start"])
        end = start + timedelta(days=RETURN_DAYS)
        activity = index["byPid"].get(window["pid"], [])
        nxt = bisect_right(activity, start.isoformat())
        event = activity[nxt] if nxt < len(activity) else None
        if event and event <= min(observed, end).isoformat():
            status = "returned"
        else:
            status = "pending" if observed < end else "not_returned"
            event = None
        outcomes[window["id"]] = {"status": status, "returned_on": event}
    return {"observed_through": observed.isoformat(), "window_days": RETURN_DAYS, "outcomes": outcomes}
