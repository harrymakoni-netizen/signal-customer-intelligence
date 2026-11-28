"""Stage 0 input check for the two compact competition files.

Reports counts and checks only; prints no customer-level rows.
"""

from __future__ import annotations

from pathlib import Path

import duckdb

from .db import connect
from .paths import data_dir

TXN_FILE = "signal_transactions.parquet"
CUST_FILE = "signal_customers.parquet"
TXN_COLUMNS = [
    "customer_id", "account_id", "txn_seq", "txn_date", "txn_ts", "txn_type", "txn_status", "dr_cr_indicator",
    "currency", "amount_native", "fx_rate", "fx_rate_date", "amount_usd_supplied", "balance_after", "channel",
    "branch_id", "merchant_category",
]
CUST_COLUMNS = [
    "customer_id", "segment", "products_held", "kyc_status", "risk_rating", "customer_status",
    "onboarding_date", "branch_name", "branch_province",
]
EXPECTED = {"txn_rows": 1_048_575, "customers": 50_000, "accounts": 98_475, "usd_diff_limit": 0.01}


def run_check(folder: Path | None = None) -> dict:
    folder = folder or data_dir()
    t, c = folder / TXN_FILE, folder / CUST_FILE
    missing = [str(p) for p in (t, c) if not p.exists()]
    if missing:
        raise FileNotFoundError(f"input files not found: {missing} (set SIGNAL_DATA)")
    con = connect()
    cols = lambda p: [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM '{p}'").fetchall()]
    q = lambda s: con.execute(s).fetchone()
    txn_rows, txn_customers = q(f"SELECT count(*), count(DISTINCT customer_id) FROM '{t}'")
    cust_rows, cust_distinct = q(f"SELECT count(*), count(DISTINCT customer_id) FROM '{c}'")
    max_diff, over_limit = q(
        f"SELECT max(abs(amount_native / fx_rate - amount_usd_supplied)),"
        f" sum((abs(amount_native / fx_rate - amount_usd_supplied) > {EXPECTED['usd_diff_limit']})::INT)"
        f" FROM '{t}'"
    )
    bad_ids = q(
        f"SELECT count(*) FROM (SELECT customer_id FROM '{t}' UNION SELECT customer_id FROM '{c}')"
        r" WHERE NOT regexp_full_match(customer_id, 'C-\d{5}')"
    )[0]
    accounts, bad_accounts, shared_accounts = q(
        f"SELECT count(DISTINCT account_id), count(*) FILTER (WHERE NOT regexp_full_match(account_id, 'A-\\d{{6}}')),"
        f" (SELECT count(*) FROM (SELECT account_id FROM '{t}' GROUP BY 1 HAVING count(DISTINCT customer_id) > 1))"
        f" FROM '{t}'"
    )
    orphans = q(f"SELECT count(DISTINCT customer_id) FROM '{t}' ANTI JOIN '{c}' USING (customer_id)")[0]
    seq_unique = q(f"SELECT count(*) = count(DISTINCT txn_seq) FROM '{t}'")[0]
    first, last = q(f"SELECT min(txn_date), max(txn_date) FROM '{t}'")
    r = {
        "txn_rows": txn_rows,
        "txn_customers": txn_customers,
        "customer_rows": cust_rows,
        "customer_distinct": cust_distinct,
        "txn_columns_ok": cols(t) == TXN_COLUMNS,
        "customer_columns_ok": cols(c) == CUST_COLUMNS,
        "max_usd_diff": max_diff,
        "rows_usd_diff_over_limit": over_limit,
        "non_pseudonym_ids": bad_ids,
        "accounts": accounts,
        "non_pseudonym_account_ids": bad_accounts,
        "accounts_shared_between_customers": shared_accounts,
        "txn_customers_missing_from_customer_table": orphans,
        "txn_seq_unique": seq_unique,
        "date_range": [str(first), str(last)],
    }
    r["passed"] = (
        txn_rows == EXPECTED["txn_rows"]
        and txn_customers == cust_rows == cust_distinct == EXPECTED["customers"]
        and r["txn_columns_ok"] and r["customer_columns_ok"]
        and over_limit == 0 and bad_ids == 0 and orphans == 0 and seq_unique
        and accounts == EXPECTED["accounts"] and bad_accounts == 0 and shared_accounts == 0
    )
    return r
