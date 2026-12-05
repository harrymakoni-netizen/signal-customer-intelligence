"""Synthetic wallet customers with a gap in purchases, grouped by merchant."""

import re
from datetime import date, timedelta

from .features import Store

GAP_DAYS = 30
HISTORY_DAYS = 365


def merchant_purchase_history(store: Store, as_of: date) -> list[tuple]:
    """Purchase history for completed activity. Raw merchant identifiers stay inside the engine."""
    if not store.ds.merchant_activity_types or not store.ds.mapped("payee_id"):
        return []
    return store.con.execute("""
        SELECT payee_id, customer_id, CAST(max(txn_date) AS VARCHAR), count(*)
        FROM canon
        WHERE txn_type IN (SELECT unnest(?)) AND is_completed AND is_activity
          AND txn_date BETWEEN ? AND ? AND payee_id IS NOT NULL AND trim(payee_id) <> ''
        GROUP BY payee_id, customer_id
        ORDER BY payee_id, max(txn_date), customer_id
    """, [store.ds.merchant_activity_types, as_of - timedelta(days=HISTORY_DAYS), as_of]).fetchall()


def merchant_customers(store: Store, as_of: date) -> dict:
    if not store.ds.merchant_activity_types or not store.ds.engineering_test_only:
        return {"available": False}
    rows = merchant_purchase_history(store, as_of)
    by_merchant = {}
    before = (as_of - timedelta(days=GAP_DAYS)).isoformat()
    for merchant, pid, last_purchase, purchases in rows:
        if not re.fullmatch(r"M[0-9]{2}", merchant):
            continue
        group = by_merchant.setdefault(merchant, {"id": merchant, "label": f"Merchant {merchant[1:]}", "rows": []})
        if last_purchase <= before:
            group["rows"].append({"pid": pid, "last_purchase": last_purchase, "purchases": purchases})
    return {"available": True, "synthetic": True, "gap_days": GAP_DAYS, "merchants": list(by_merchant.values())}
