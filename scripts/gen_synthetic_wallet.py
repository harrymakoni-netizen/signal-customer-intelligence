"""Generate fictional Zimbabwe wallet activity, including a simulated contact scenario."""

import argparse
import csv
import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

START = date(2024, 1, 1)
END = date(2026, 11, 30)
CONTACT_DATE = date(2026, 5, 15)
RETURN_DATE = date(2026, 5, 23)
BRANCHES = [
    ("Harare Main", "Harare", "T. Mlambo"),
    ("Bulawayo Urban", "Bulawayo", "R. Chigumba"),
    ("Nyanga Rural", "Manicaland", "N. Banda"),
    ("Chivi Rural", "Masvingo", "S. Mudzingwa"),
]
TYPES = ("AIRTIME", "BILL_PAYMENT", "P2P", "CASH_IN", "CASH_OUT", "MERCHANT_PAYMENT")
CHANNELS = ("USSD", "App", "Agent")


def generate(out: Path, customers: int, seed: int) -> None:
    rng = np.random.default_rng(seed)
    out.mkdir(parents=True, exist_ok=True)
    scenario = []
    count = 0
    with (out / "ledger.csv").open("w", newline="") as ledger, (out / "wallets.csv").open("w", newline="") as wallets:
        tx = csv.writer(ledger)
        cust = csv.writer(wallets)
        tx.writerow(["Wallet", "Reference", "Date", "Type", "Status", "Currency", "Amount", "USDPerUnit", "Channel", "Merchant"])
        cust.writerow(["Wallet", "DisplayName", "Type", "Branch", "Province", "Officer", "KYC", "Status", "Products"])
        for i in range(customers):
            wallet = f"W{i + 1:05d}"
            segment = str(rng.choice(["Personal", "Agent", "Merchant"], p=[0.75, 0.13, 0.12]))
            branch, province, officer = BRANCHES[int(rng.choice(len(BRANCHES), p=[0.36, 0.25, 0.21, 0.18]))]
            currency = str(rng.choice(["USD", "ZWG"], p=[0.61, 0.39]))
            cust.writerow([wallet, f"Wallet customer {i + 1:04d}", segment, branch, province, officer, "Verified", "Active", "Wallet"])
            dormant = rng.random() < 0.33
            stop = START + timedelta(days=int(rng.integers(735, (END - START).days))) if dormant else END
            active_from = START + timedelta(days=int(rng.integers(0, 300)))
            step = float(rng.uniform(3, 14))
            merchant = f"M{1 + i % 8:02d}"
            dated = []
            day = active_from
            simulated_contact = i < 40 and customers >= 40
            if simulated_contact:
                stop = CONTACT_DATE - timedelta(days=70 + i % 20)
            while day <= stop:
                kind = str(rng.choice(TYPES, p=[0.18, 0.13, 0.19, 0.13, 0.13, 0.24]))
                amount = float(rng.lognormal(2.25, 0.9)) * (1 if segment == "Personal" else 4)
                channel = str(rng.choice(CHANNELS))
                state = "Failed" if rng.random() < 0.015 else "Completed"
                dated.append((day, kind, state, amount, channel, merchant if kind == "MERCHANT_PAYMENT" else ""))
                day += timedelta(days=max(1, round(rng.gamma(3, step / 3))))
            if simulated_contact:
                scenario.append({"pid": f"C-{i + 1:05d}", "contact_date": str(CONTACT_DATE)})
                if i < 24:
                    dated.append((RETURN_DATE, "MERCHANT_PAYMENT", "Completed", 12.5, "App", merchant))
            for day, kind, state, usd, channel, payee in dated:
                rate = 1 if currency == "USD" else 1 / (24 + (day - START).days / 540)
                count += 1
                tx.writerow([wallet, f"T{count:09d}", day.isoformat(), kind, state, currency,
                             f"{usd / rate:.2f}", f"{rate:.8f}", channel, payee])
    (out / "winback-scenarios.json").write_text(json.dumps({
        "dataset": "synthetic_wallet", "simulated": True, "contacts": scenario,
    }, indent=2) + "\n")
    print(f"Synthetic wallet: {customers:,} fictional wallets, {count:,} synthetic transactions.")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("data/raw/synthetic_wallet"))
    p.add_argument("--customers", type=int, default=1800)
    p.add_argument("--seed", type=int, default=20261205)
    args = p.parse_args()
    generate(args.out, args.customers, args.seed)


if __name__ == "__main__":
    main()
