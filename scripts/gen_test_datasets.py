"""Generate FULLY SYNTHETIC test datasets for SIGNAL's upload wizard (no real customers, names or bank data).

Each set tests one part of the upload path:
  01_clean_standard     a tidy bank file: should map, validate and build with every feature on
  02_different_layout   other column names, other codes, ISO dates: tests the column and code mapping steps
  03_minimal            only the required fields: features that need more data switch off, the build still works
  04_messy              realistic problems (blank and impossible dates, duplicates, unknown codes, orphans):
                        validation should report them; the file is still usable
  05_broken             the amount column is missing: the wizard must block the build and say why

Built from scripts/gen_demo_bank.py (same seeded generator), with display names removed so the files look like a
bank's pseudonymised export. Sizes are kept small so they build on a small server.
Usage: python scripts/gen_test_datasets.py [--out <folder>]
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]


def base(customers: int, seed: int, tmp: Path) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    out = tmp / f"base_{seed}"
    subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_demo_bank.py"), "--out", str(out),
                    "--customers", str(customers), "--seed", str(seed)], check=True, capture_output=True)
    tx = pd.read_csv(out / "transactions.csv", dtype=str)
    cu = pd.read_csv(out / "customers.csv", dtype=str).drop(columns=["DisplayName"])
    sv = pd.read_csv(out / "service_events.csv", dtype=str)
    return tx, cu, sv


def write(folder: Path, files: dict[str, pd.DataFrame], readme: str) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for name, df in files.items():
        df.to_csv(folder / name, index=False)
    (folder / "README.md").write_text(readme)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "data" / "test_datasets"))
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(20261203)
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)

        # 01 clean
        tx, cu, sv = base(1500, 101, tmp)
        write(out / "01_clean_standard",
              {"transactions.csv": tx, "customers.csv": cu, "service_events.csv": sv},
              "# 01 Clean standard (synthetic)\n\n1,500 customers. Upload transactions.csv and customers.csv "
              "(service_events.csv is optional). Expected: columns are suggested correctly, validation passes, "
              "the build finishes, and every feature is on (alerts, revenue, products, channels, complaints if "
              "service events are added).\n")

        # 02 different layout: other names, other codes, ISO dates
        tx, cu, _ = base(1000, 102, tmp)
        codes = {"POS_PURCHASE": "CARD_PAY", "ATM_WITHDRAWAL": "CASH_OUT", "BILL_PAYMENT": "BILLPAY",
                 "TRANSFER": "XFER", "CASH_DEPOSIT": "CASH_IN", "ZIPIT": "ZIPIT", "BANK_TO_WALLET": "WALLET",
                 "ONLINE_PURCHASE": "ECOM", "RTGS": "RTGS", "SERVICE FEE": "CHG"}
        tx = tx.assign(
            TransactionDate=pd.to_datetime(tx["TransactionDate"], format="%d/%m/%Y").dt.strftime("%Y-%m-%d"),
            TransactionType=tx["TransactionType"].map(codes),
            Status=tx["Status"].map({"COMPLETED": "OK", "FAILED": "REJ"}),
        ).rename(columns={"CustomerID": "Client Ref", "TxnID": "Reference", "TransactionDate": "Value Date",
                          "TransactionType": "Txn Code", "Status": "Txn State", "Currency": "Ccy",
                          "Amount": "Amt", "FxRate": "Rate", "PayeeID": "Beneficiary",
                          "FeeForTxnID": "Charge For", "TaxAmount": "Tax", "BalanceAfter": "Running Balance",
                          "Channel": "Channel Used", "CrDr": "Direction"})
        cu = cu.rename(columns={"CustomerID": "Client Ref", "Segment": "Customer Type", "AccountType": "Product Type",
                                "Branch": "Home Branch", "Province": "Region", "RelationshipOfficer": "Officer",
                                "KycStatus": "KYC", "AccountStatus": "Account State", "RiskRating": "Risk",
                                "ProductsHeld": "Products", "OnboardingDate": "Opened"})
        write(out / "02_different_layout", {"transactions.csv": tx, "customers.csv": cu},
              "# 02 Different layout (synthetic)\n\n1,000 customers with a different bank's column names and codes "
              "(CARD_PAY, CASH_OUT, BILLPAY, CHG for fees; status OK or REJ) and ISO dates (YYYY-MM-DD). Expected: "
              "the wizard suggests most columns; you confirm or fix the rest, then map the codes (CHG is a "
              "bank-initiated fee, OK means completed). The build should then match set 01 in shape.\n")

        # 03 minimal: only required fields
        tx, cu, _ = base(800, 103, tmp)
        tx = tx[["CustomerID", "TxnID", "TransactionDate", "TransactionType", "Status", "Currency", "Amount"]]
        cu = cu[["CustomerID", "Segment"]]
        write(out / "03_minimal", {"transactions.csv": tx, "customers.csv": cu},
              "# 03 Minimal (synthetic)\n\n800 customers with only the required transaction fields (no exchange "
              "rate, channel, balance, products, branch or KYC). Expected: the build works; Data health and Data "
              "unlocks show which features are off and why (no US-dollar conversion for ZiG, no product offers, "
              "no channels, no branch view).\n")

        # 04 messy: realistic problems
        tx, cu, _ = base(800, 104, tmp)
        n = len(tx)
        pick = lambda share: rng.choice(n, size=max(1, int(n * share)), replace=False)  # noqa: E731
        tx.loc[pick(0.005), "TransactionDate"] = ""
        tx.loc[pick(0.002), "TransactionDate"] = "31/02/2026"
        tx.loc[pick(0.003), "Status"] = "PENDING_REVIEW"
        tx.loc[pick(0.002), "Currency"] = "XXX"
        dup = tx.iloc[pick(0.003)].copy()
        tx = pd.concat([tx, dup], ignore_index=True)
        orphans = tx.sample(20, random_state=1).assign(CustomerID=[f"DB9{9000 + i}" for i in range(20)])
        tx = pd.concat([tx, orphans], ignore_index=True)
        cu = pd.concat([cu, cu.iloc[:5]], ignore_index=True)  # 5 customers listed twice
        write(out / "04_messy", {"transactions.csv": tx, "customers.csv": cu},
              "# 04 Messy (synthetic)\n\n800 customers with realistic problems: about 0.5% blank dates, a few "
              "impossible dates (31/02/2026), an unknown status (PENDING_REVIEW), an unknown currency (XXX), "
              "about 0.3% duplicated transactions, 20 transactions for customers who are not in the customer "
              "file, and 5 customers listed twice. Expected: validation reports each problem with counts; check "
              "whether it blocks or continues, and that the reasons are in plain words.\n")

        # 05 broken: a required column is missing
        tx, cu, _ = base(300, 105, tmp)
        tx = tx.drop(columns=["Amount"])
        write(out / "05_broken", {"transactions.csv": tx, "customers.csv": cu},
              "# 05 Broken (synthetic)\n\n300 customers, but the transactions file has no amount column. "
              "Expected: the wizard cannot map the required 'amount' field and does not let the build start, "
              "with a plain reason.\n")

    (out / "README.md").write_text(
        "# SIGNAL test datasets (synthetic)\n\nAll five sets are made up by scripts/gen_test_datasets.py. "
        "No real customers. Upload each set in IT Administrator > Upload data, with a real IT account "
        "(demo accounts cannot upload while the open demo is on).\n\n"
        "| Set | Tests | Expected |\n|---|---|---|\n"
        "| 01_clean_standard | the normal path | maps, validates, builds, every feature on |\n"
        "| 02_different_layout | column and code mapping | builds after you confirm the mapping |\n"
        "| 03_minimal | required fields only | builds; missing features listed as off |\n"
        "| 04_messy | data problems | each problem reported in plain words |\n"
        "| 05_broken | a missing required column | blocked before the build, with the reason |\n")
    print(f"test datasets written to {out}")


if __name__ == "__main__":
    main()
