"""Generate the synthetic_alt dataset: an ENGINEERING TEST for SIGNAL's portability.

The data is random and means nothing. It exists only to prove the engine runs on a
dataset shaped nothing like the competition extract. Never use it as evidence of model
performance.

Deliberate differences from synthetic_wallet:
  - different column names and a CSV source with text dates in %d/%m/%Y
  - different type codes (CARD, BILL, CASHIN, FEE) plus a rare unmapped code (ADJ)
    that validation must report as unknown and exclude from activity
  - rates quoted as USD per native unit (usd_per_native)
  - irregular, skewed row counts per customer (not a fixed 20-21)
  - no products column; KYC and account status use different codes
  - a different currency set (KES, UGX, TZS, USD)
  - raw customer references that are not pseudonyms, so ingest must pseudonymise them

Usage: python scripts/gen_synthetic_alt.py [--out data/raw/synthetic_alt] [--customers 5000] [--seed 20261116]
"""

from __future__ import annotations

import argparse
import csv
from datetime import date, timedelta
from pathlib import Path

import numpy as np

RATES = {"KES": 0.0077, "UGX": 0.00027, "TZS": 0.00039, "USD": 1.0}  # USD per 1 native unit
KINDS = ["CARD", "BILL", "CASHIN"]
START, END = date(2023, 1, 1), date(2025, 12, 31)


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--out", default="data/raw/synthetic_alt")
    a.add_argument("--customers", type=int, default=5000)
    a.add_argument("--seed", type=int, default=20261116)
    args = a.parse_args()
    generate(Path(args.out), args.customers, args.seed)


def generate(out: Path, n_customers: int, seed: int) -> dict:
    rng = np.random.default_rng(seed)
    out.mkdir(parents=True, exist_ok=True)
    span = (END - START).days
    refs = rng.choice(np.arange(1_000_000, 9_999_999), size=n_customers, replace=False)
    ref = 0
    n_rows = 0
    with open(out / "ledger.csv", "w", newline="") as f, open(out / "accounts.csv", "w", newline="") as g:
        lw, aw = csv.writer(f), csv.writer(g)
        lw.writerow(["AcctRef", "Ref", "PostedOn", "Kind", "State", "Ccy", "Amt", "UsdPerUnit", "UsdAmt", "Via"])
        aw.writerow(["AcctRef", "Tier", "KycFlag", "AcctState", "Risk"])
        for r in refs:
            acct = f"AC{r}"
            ccy = rng.choice(list(RATES))
            aw.writerow([acct, rng.choice(["Personal", "Business"], p=[0.85, 0.15]),
                         rng.choice(["Y", "N"], p=[0.7, 0.3]), rng.choice(["Open", "Frozen"], p=[0.9, 0.1]),
                         rng.choice(["A", "B", "C"])])
            n = int(min(400, 1 + rng.negative_binomial(2, 0.06)))  # skewed: many sparse, a few heavy
            first = START + timedelta(days=int(rng.integers(0, span)))
            gap = float(rng.uniform(2, 40))
            d = first
            for _ in range(n):
                d += timedelta(days=int(max(0, rng.normal(gap, gap / 3))))
                if d > END:
                    break
                kind = "FEE" if rng.random() < 0.1 else ("ADJ" if rng.random() < 0.002 else rng.choice(KINDS))
                amt = round(float(rng.lognormal(3, 1)) / RATES[ccy], 2)
                rate = round(RATES[ccy] * float(rng.uniform(0.98, 1.02)), 8)  # as written to the file
                ref += 1
                lw.writerow([acct, f"T{ref:08d}", d.strftime("%d/%m/%Y"), kind,
                             "OK" if rng.random() < 0.97 else "DECLINED", ccy, f"{amt:.2f}",
                             f"{rate:.8f}", f"{amt * rate:.4f}", rng.choice(["APP", "WEB", "AGENT"])])
                n_rows += 1
    return {"customers": n_customers, "rows": n_rows, "out": str(out)}


if __name__ == "__main__":
    main()
