"""Generate synthetic_rich: an ENGINEERING TEST dataset for SIGNAL's data-ready modules (Stage I).

Engineering test dataset: proves the module works, not that it predicts. The data is random (fixed seed) and is
built to contain every field and pattern the modules need, so each module can be switched on and tested end to end:
  - returners: customers who go silent for 100-200 days and then come back (win-back predictive mode)
  - recent onboardings within 180 days of the scoring dates (onboarding check-in)
  - recurring monthly payees, some of which stop while other activity continues (recurring-payment monitor)
  - fee rows linked to the transaction they were charged for, and tax amounts (fee and tax burden)
  - a running balance consistent with every amount (balance trend)
Usage: python scripts/gen_synthetic_rich.py [--out data/raw/synthetic_rich] [--customers 3000] [--seed 20261117]
"""

from __future__ import annotations

import argparse
import csv
from datetime import date, timedelta
from pathlib import Path

import numpy as np

START, END = date(2023, 1, 1), date(2025, 12, 31)
# scoring dates the engine derives from this data (data end - 90, then 91-day steps): returners are placed so that
# they are silent 90+ days at one of these dates and come back within the following 90 days
TRAIN, TEST = date(2025, 4, 2), date(2025, 10, 1)
SPEND = ["POS", "ATM", "PAY"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/raw/synthetic_rich")
    ap.add_argument("--customers", type=int, default=3000)
    ap.add_argument("--seed", type=int, default=20261117)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    days = (END - START).days
    tx_rows, cust_rows, seq = [], [], 0
    for i in range(a.customers):
        cid = f"RC{100000 + i}"
        kind = rng.choice(["steady", "returner", "churner", "newbie", "payee_stopper"], p=[0.30, 0.3, 0.15, 0.1, 0.15])
        if kind == "newbie":  # joins within ~180 days before one of the scoring dates
            join = END - timedelta(days=int(rng.integers(91, 330)))
        else:
            join = START - timedelta(days=int(rng.integers(30, 2000)))
        first = max(join, START)
        cust_rows.append([cid, rng.choice(["Retail", "SME"], p=[0.8, 0.2]), rng.choice(["KYC_OK", "KYC_NO"], p=[0.9, 0.1]),
                          rng.choice(["ACTIVE", "BLOCKED"], p=[0.92, 0.08]), rng.choice(["L", "M", "H"]),
                          rng.choice(["Savings", "Savings;Card", "Savings;Card;Loan", "Current"]), join.isoformat()])
        gap = float(rng.uniform(4, 14))  # personal rhythm (days between events)
        silent = None
        if kind == "returner":
            anchor = (TRAIN if rng.random() < 0.5 else TEST) - START
            silent = (anchor.days - int(rng.integers(95, 180)), anchor.days + int(rng.integers(1, 85)))
        stop = (first - START).days + int(rng.integers(120, max(121, (END - first).days))) if kind == "churner" else days + 1
        payee = f"P{int(rng.integers(1, 40)):03d}" if kind in ("steady", "returner", "payee_stopper") and rng.random() < 0.8 else None
        payee_stop = days - int(rng.integers(100, 160)) if kind == "payee_stopper" else days + 1
        bal = float(rng.uniform(200, 5000))
        t = float((first - START).days)
        next_bill = t + float(rng.uniform(0, 30))
        while True:
            t += float(rng.exponential(gap))
            if payee and next_bill < t and next_bill < min(stop, payee_stop):  # monthly bill to the same payee
                d, typ, amt, pay = next_bill, "PAY", round(float(rng.uniform(20, 80)), 2), payee
                next_bill += float(rng.normal(30, 1.0))
                t = min(t, next_bill)
            else:
                d, typ, pay = t, None, None
            if d > days or d >= stop:
                break
            if silent and silent[0] <= d < silent[1]:
                t = float(silent[1])
                continue
            if typ is None:
                typ = rng.choice(["POS", "ATM", "DEP"], p=[0.55, 0.2, 0.25])
                amt = round(float(rng.uniform(5, 300 if typ != "DEP" else 900)), 2)
            day = START + timedelta(days=int(d))
            seq += 1
            tid = f"X{seq:08d}"
            bal = round(bal + amt if typ == "DEP" else bal - amt, 2)
            tax = round(amt * 0.02, 2) if typ == "PAY" else ""
            tx_rows.append([cid, tid, day.isoformat(), typ, "OK", "USD", f"{amt:.2f}", "1.0", pay or "", "", tax, f"{bal:.2f}"])
            if typ in ("POS", "ATM") and rng.random() < 0.3:  # a fee linked to this transaction
                seq += 1
                fee = round(min(5.0, amt * 0.01 + 0.5), 2)
                bal = round(bal - fee, 2)
                tx_rows.append([cid, f"X{seq:08d}", day.isoformat(), "FEE", "OK", "USD", f"{fee:.2f}", "1.0", "", tid, "", f"{bal:.2f}"])
    with (out / "transactions.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Cust", "TxId", "Date", "Type", "Status", "Ccy", "Amount", "UsdRate", "Payee", "FeeFor", "Tax", "Balance"])
        w.writerows(tx_rows)
    with (out / "customers.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Cust", "Segment", "Kyc", "Status", "Risk", "Products", "Joined"])
        w.writerows(cust_rows)
    print(f"wrote {len(tx_rows):,} transactions and {len(cust_rows):,} customers to {out}")


if __name__ == "__main__":
    main()
