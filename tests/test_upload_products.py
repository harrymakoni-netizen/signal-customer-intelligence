"""Upload wizard: products and debit/credit codes reach the dataset yaml, so the product-gap rule, the credit-product
block and signed balance reconciliation work on uploaded datasets."""

import csv
from pathlib import Path

import yaml

from engine.upload import product_tokens, write_yaml


def _files(d: Path) -> tuple[Path, Path]:
    tx, cu = d / "t.csv", d / "c.csv"
    with tx.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Cust", "Id", "Day", "Kind", "St", "Amt", "Dir"])
        w.writerow(["a", "1", "2025-01-01", "POS", "OK", "5", "DR"])
        w.writerow(["a", "2", "2025-01-02", "DEP", "OK", "9", "CR"])
    with cu.open("w", newline="") as g:
        w = csv.writer(g)
        w.writerow(["Cust", "Products"])
        w.writerows([["a", "Savings; Credit Card"], ["b", "Current;Savings"], ["c", ""], ["d", "Loan"]])
    return tx, cu


def _spec(tx: Path, cu: Path, **vm) -> dict:
    return {
        "name": "up_prod_case", "transactions_path": str(tx), "customers_path": str(cu), "customer_join_column": "Cust",
        "transaction_columns": {"customer_id": "Cust", "txn_id": "Id", "txn_date": "Day", "txn_type": "Kind",
                                "txn_status": "St", "amount_native": "Amt", "dr_cr": "Dir"},
        "customer_columns": {"products_held": "Products"},
        "products_separator": ";",
        "value_maps": {"activity_types": ["POS", "DEP"], "completed_statuses": ["OK"], **vm},
    }


def test_product_tokens_split_trim_and_dedupe(tmp_path):
    _, cu = _files(tmp_path)
    assert product_tokens(cu, "Products", ";") == ["Credit Card", "Current", "Loan", "Savings"]


def test_known_products_are_derived_when_the_wizard_sent_none(tmp_path):
    tx, cu = _files(tmp_path)
    out = write_yaml(_spec(tx, cu, credit_products=["Credit Card", "Loan"]), tmp_path / "x.yaml")
    vm = yaml.safe_load(out.read_text())["value_maps"]
    assert vm["known_products"] == ["Credit Card", "Current", "Loan", "Savings"]
    assert vm["credit_products"] == ["Credit Card", "Loan"]


def test_debit_and_credit_codes_are_written(tmp_path):
    tx, cu = _files(tmp_path)
    out = write_yaml(_spec(tx, cu, credit_codes=["CR"], debit_codes=["DR"]), tmp_path / "x.yaml")
    vm = yaml.safe_load(out.read_text())["value_maps"]
    assert vm["credit_codes"] == ["CR"] and vm["debit_codes"] == ["DR"]


def test_a_credit_product_the_file_does_not_hold_is_rejected(tmp_path):
    import pytest

    tx, cu = _files(tmp_path)
    with pytest.raises(ValueError, match="not in known_products"):
        write_yaml(_spec(tx, cu, credit_products=["Mortgage"]), tmp_path / "x.yaml")


def test_the_wizard_never_suggests_or_offers_a_display_name(tmp_path):
    from engine.upload import profile_file, suggest

    p = tmp_path / "c.csv"
    p.write_text("CustomerID,DisplayName,Segment\nA1,Jane Doe,Retail\n")
    cols = profile_file(p, "customer")["columns"]
    assert "display_name" not in suggest(cols, "customer")
