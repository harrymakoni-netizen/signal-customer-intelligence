"""Synthetic wallet customers with a gap in purchases, grouped by merchant."""

from datetime import date, timedelta

from .features import Store

GAP_DAYS = 30
HISTORY_DAYS = 365


def merchant_customers(store: Store, as_of: date) -> dict:
    codes = store.ds.merchant_activity_types
    if not codes or not store.ds.engineering_test_only:
        return {"available": False}
    rows = store.con.execute("""
        SELECT payee_id, customer_id, CAST(max(txn_date) AS VARCHAR), count(*)
        FROM canon
        WHERE txn_type IN (SELECT unnest(?)) AND is_completed AND is_activity
          AND txn_date BETWEEN ? AND ? AND regexp_full_match(payee_id, 'M[0-9]{2}')
        GROUP BY payee_id, customer_id
        ORDER BY payee_id, max(txn_date), customer_id
    """, [codes, as_of - timedelta(days=HISTORY_DAYS), as_of]).fetchall()
    by_merchant = {}
    before = (as_of - timedelta(days=GAP_DAYS)).isoformat()
    for merchant, pid, last_purchase, purchases in rows:
        group = by_merchant.setdefault(merchant, {"id": merchant, "label": f"Merchant {merchant[1:]}", "rows": []})
        if last_purchase <= before:
            group["rows"].append({"pid": pid, "last_purchase": last_purchase, "purchases": purchases})
    return {"available": True, "synthetic": True, "gap_days": GAP_DAYS, "merchants": list(by_merchant.values())}
