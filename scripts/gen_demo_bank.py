"""Generate the SIGNAL demo bank: FULLY SYNTHETIC (no real customers, names, officers or complaints), seeded.

Writes three CSV files the upload wizard accepts end to end (and datasets/demo_bank.yaml maps for the one-click demo):
  transactions.csv     CustomerID, TxnID, TransactionDate (DD/MM/YYYY), TransactionType, Status, Currency, Amount, FxRate
                       (ZiG per USD), PayeeID, FeeForTxnID, TaxAmount (IMTT 2% on transfers), BalanceAfter, Channel, CrDr (CR money in, DR money out)
  customers.csv        CustomerID, DisplayName (synthetic), Segment, AccountType, Branch, Province, RelationshipOfficer
                       (synthetic), KycStatus, AccountStatus, RiskRating, ProductsHeld (" | ", synthetic product holdings), OnboardingDate (ISO YYYY-MM-DD)
  service_events.csv   CustomerID, EventDate (ISO), EventType, Channel, Resolved (Yes/No)
Branch and officer assignments in this generated dataset are fictional. Fee rows are priced with the tariff table in config/definitions.json, so the
actual fees and the estimate agree. Seed 20261204 (the final's date) unless --seed is given.
Usage: python scripts/gen_demo_bank.py [--out data/raw/demo_bank] [--customers 4000] [--seed 20261204]
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from datetime import date, timedelta
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.definitions import load_definitions, rule_for, tariff_fee  # noqa: E402

START, END = date(2024, 7, 1), date(2026, 10, 30)
TRAIN, TEST = date(2026, 1, 31), date(2026, 8, 1)
NDAYS = (END - START).days
WINBACK_CONTACT_DATE = date(2026, 5, 1)
WINBACK_RETURN_DATE = date(2026, 5, 12)
BRANCHES = [("Harare Main", "Harare"), ("Samora Machel", "Harare"), ("Borrowdale", "Harare"),
            ("Bulawayo Main", "Bulawayo"), ("Gweru", "Midlands"), ("Mutare", "Manicaland")]
FIRST = ["Tendai", "Rumbidzai", "Tatenda", "Nyasha", "Farai", "Chipo", "Tafadzwa", "Rutendo", "Kudakwashe", "Vimbai",
         "Tinashe", "Ruvimbo", "Takudzwa", "Nokuthula", "Sibusiso", "Thandiwe", "Mandla", "Sipho", "Busisiwe", "Themba",
         "Blessing", "Precious", "Simbarashe", "Fadzai", "Tapiwa", "Chiedza", "Munashe", "Ropafadzo", "Kundai", "Panashe"]
LAST = ["Moyo", "Ncube", "Sibanda", "Dube", "Mpofu", "Ndlovu", "Chikwanha", "Mutasa", "Chirwa", "Mhlanga", "Nyathi",
        "Gumbo", "Marufu", "Zvobgo", "Mashingaidze", "Mukwena", "Chinembiri", "Mazarura", "Tshuma", "Khumalo"]
OFFICERS = ["T. Mlambo", "R. Chigumba", "N. Banda", "S. Mudzingwa", "K. Ndebele", "P. Murove", "J. Sithole", "M. Chiwara",
            "L. Mapfumo", "D. Maposa", "F. Rusike", "E. Nkomo"]
# Sample products for the synthetic bank. SME Working Capital is SME only.
PRODUCTS = ["Current Account", "Savings Account", "Foreign Currency Account", "Call Deposit", "Fixed Deposit",
            "Digital Banking", "Credit Card", "Mortgage", "Personal Loan", "SME Working Capital"]
PRODUCT_WEIGHT = [.18, .16, .10, .08, .10, .20, .06, .03, .06, .08]
# the account type sets the dormancy threshold; the product it holds is one of the ten
ACCOUNT_PRODUCT = {"Current Account": "Current Account", "Savings Account": "Savings Account",
                   "Tobacco Farmers Account": "Current Account"}
CREDIT = {"CASH_DEPOSIT"}  # money in; every other row, fees included, is money out
SERVICE = ["failed transaction", "card blocked", "long queue", "complaint", "app login problem", "ATM issue", "fee dispute"]
TYPES = {"POS_PURCHASE": .30, "ATM_WITHDRAWAL": .12, "BILL_PAYMENT": .12, "TRANSFER": .10, "CASH_DEPOSIT": .22,
         "ZIPIT": .04, "BANK_TO_WALLET": .05, "ONLINE_PURCHASE": .04, "RTGS": .01}
CHANNEL = {"POS_PURCHASE": ["POS"], "ATM_WITHDRAWAL": ["ATM"], "BILL_PAYMENT": ["App", "Internet Banking", "USSD"],
           "TRANSFER": ["App", "Internet Banking", "Branch"], "CASH_DEPOSIT": ["Branch", "Agent"], "ZIPIT": ["App", "USSD"],
           "BANK_TO_WALLET": ["App", "USSD"], "ONLINE_PURCHASE": ["Internet Banking"], "RTGS": ["Internet Banking", "Branch"],
           "SERVICE FEE": ["System"]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/raw/demo_bank")
    ap.add_argument("--customers", type=int, default=4000)
    ap.add_argument("--seed", type=int, default=20261204)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)
    defs = load_definitions()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    zig = []  # ZiG per USD, a slow drift
    v = 26.0
    for _ in range(NDAYS + 1):
        v *= 1 + rng.normal(0.0002, 0.002)
        zig.append(v)
    officers = {b: [o for k, o in enumerate(OFFICERS) if k % len(BRANCHES) == i] for i, (b, _) in enumerate(BRANCHES)}
    types, tp = list(TYPES), np.array(list(TYPES.values())) / sum(TYPES.values())
    events, custs, svc = [], [], []
    winback = []
    n_returners = 0
    for i in range(a.customers):
        cid = f"DB{100000 + i}"
        arche = rng.choice(["steady", "lapsing", "churned", "returner", "newbie", "late_stopper"],
                           p=[0.36, 0.14, 0.08, 0.08, 0.08, 0.26])
        seg = rng.choice(["Retail", "SME", "Corporate"], p=[0.74, 0.20, 0.06])
        br, prov = BRANCHES[int(rng.choice(len(BRANCHES), p=[.24, .14, .12, .22, .14, .14]))]
        acct = rng.choice(["Current Account", "Savings Account", "Tobacco Farmers Account"], p=[0.62, 0.33, 0.05])
        ccy = str(rng.choice(["USD", "ZWG"], p=[0.62, 0.38]))
        n_prod = int(rng.choice([1, 2, 3, 4], p=[0.30, 0.35, 0.23, 0.12]))
        base_prod = ACCOUNT_PRODUCT[str(acct)]
        pool = [(p, w) for p, w in zip(PRODUCTS, PRODUCT_WEIGHT) if p != base_prod and (p != "SME Working Capital" or seg == "SME")]
        pw = np.array([w for _, w in pool]) / sum(w for _, w in pool)
        picks = rng.choice([p for p, _ in pool], size=min(n_prod, len(pool)), replace=False, p=pw)
        prods = [base_prod] + [str(p) for p in picks]
        if ccy == "ZWG" and rng.random() < 0.25 and "Foreign Currency Account" not in prods:
            pass  # a ZiG customer with no FCA: a product-fit example
        join = TEST - timedelta(days=int(rng.integers(20, 170))) if arche == "newbie" else START - timedelta(days=int(rng.integers(60, 2400)))
        name = f"{rng.choice(FIRST)} {rng.choice(LAST)}"
        custs.append([cid, name, seg, acct, br, prov, str(rng.choice(officers[br])),
                      rng.choice(["VERIFIED", "PENDING", "EXPIRED"], p=[0.88, 0.08, 0.04]),
                      rng.choice(["ACTIVE", "RESTRICTED", "DORMANT"], p=[0.93, 0.05, 0.02]),
                      rng.choice(["LOW", "MEDIUM", "HIGH"], p=[0.55, 0.32, 0.13]), " | ".join(prods), join.isoformat()])
        afflu = float(np.exp(rng.normal(0, 0.7))) * {"Retail": 1.0, "SME": 3.0, "Corporate": 8.0}[seg]
        gap = float(np.clip(np.exp(rng.normal(np.log(9), 0.45)), 3, 25))
        first = max(join, START)
        t = float((first - START).days) + float(rng.uniform(0, gap))
        stop, silent = NDAYS + 1.0, None
        if arche == "lapsing":
            stop = float((TEST - START).days - rng.integers(35, 86))
        elif arche == "churned":
            stop = float((TEST - START).days - rng.integers(100, 260))
        elif arche == "returner":
            silent = ((TRAIN - START).days - int(rng.integers(95, 170)), (TRAIN - START).days + int(rng.integers(5, 80)))
        elif arche == "late_stopper":
            stop = float(rng.uniform(120, NDAYS))
        payee = f"P{int(rng.integers(1, 80)):04d}" if rng.random() < 0.35 else None
        payee_stop = float((TEST - START).days - rng.integers(40, 75)) if payee and rng.random() < 0.3 else NDAYS + 1.0
        bill_usd = float(rng.uniform(15, 90)) * afflu ** 0.3
        next_bill = t + float(rng.uniform(0, 30))
        rate = lambda d: 1.0 if ccy == "USD" else zig[min(int(d), NDAYS)]
        bal = round(float(rng.uniform(200, 2500)) * afflu * rate(t), 2)
        local = []
        while True:
            t += float(rng.gamma(4.0, gap / 4.0))
            bill = payee and next_bill < t and next_bill < min(stop, payee_stop)
            d = next_bill if bill else t
            if bill:
                next_bill += float(rng.normal(30, 1.0))
                t = min(t, next_bill)
            if d > NDAYS or d >= stop:
                break
            if silent and silent[0] <= d < silent[1]:
                t = float(silent[1])
                continue
            day = int(d)
            if bill:
                typ, amt = "BILL_PAYMENT", bill_usd * rate(day)
            else:
                typ = str(rng.choice(types, p=tp))
                amt = float(np.exp(rng.normal(np.log(25), 0.8))) * afflu * rate(day) * (6 if typ in ("CASH_DEPOSIT", "RTGS") else 1)
            amt = round(max(amt, 0.5), 2)
            failed = rng.random() < 0.01
            if typ == "CASH_DEPOSIT":
                bal = round(bal + amt, 2)
                local.append([day, typ, amt, "", None, "", bal, "COMPLETED"])
                continue
            if bal < amt * 1.3:
                dep = round(float(rng.uniform(300, 1500)) * afflu * rate(day), 2)
                bal = round(bal + dep, 2)
                local.append([day, "CASH_DEPOSIT", dep, "", None, "", bal, "COMPLETED"])
            if not failed:
                bal = round(bal - amt, 2)
            tax = round(amt * 0.02, 2) if typ in ("TRANSFER", "ZIPIT", "BANK_TO_WALLET", "RTGS") else ""
            pay = payee if bill else (f"P{int(rng.integers(100, 999)):04d}" if typ in ("BILL_PAYMENT", "TRANSFER", "ZIPIT") else "")
            local.append([day, typ, amt, pay, None, tax, bal, "FAILED" if failed else "COMPLETED"])
            r = None if failed else rule_for(typ, ccy, defs)
            if r is not None:
                fee = round(tariff_fee(r, amt), 2)  # the bank's fee on this transaction, in the account currency
                if fee > 0:
                    bal = round(bal - fee, 2)
                    local.append([day, "SERVICE FEE", fee, "", len(local) - 1, "", bal, "COMPLETED"])
        # Seed a quiet cohort independently of the generator's random stream.
        # Churned customers here stopped before the fictional contact date. Some
        # make a completed bill payment afterwards, using the normal ledger format.
        if arche == "churned" and local and len(winback) < 32:
            winback.append({"pid": f"C-{i + 1:05d}", "contact_date": str(WINBACK_CONTACT_DATE)})
            if n_returners < 19:
                resume_day = (WINBACK_RETURN_DATE - START).days
                amt = round(min(max(bal / 5, 0.5), 14 * rate(resume_day)), 2)
                if bal >= amt:
                    local.append([resume_day, "BILL_PAYMENT", amt, "", None, "", round(bal - amt, 2), "COMPLETED"])
                    n_returners += 1
        for e in local:
            events.append((cid, ccy, e))
        # service issues: more of them, and more unresolved, for customers who went quiet
        n_svc = int(rng.poisson(2.0 if arche in ("lapsing", "churned", "late_stopper") else 0.4))
        for _ in range(n_svc):
            when = START + timedelta(days=int(rng.uniform(max(0, (first - START).days), min(NDAYS, stop if stop < NDAYS else NDAYS))))
            typ = str(rng.choice(SERVICE, p=[.18, .12, .12, .20, .14, .14, .10]))
            open_ = rng.random() < (0.45 if arche in ("lapsing", "late_stopper") else 0.15)
            svc.append([cid, when.isoformat(), typ, str(rng.choice(["Branch", "Call centre", "App", "Email"])), "No" if open_ else "Yes"])
    # global order by date, then each customer's own order; TxnID follows that order so same-day ties keep the balance chain
    order = sorted(range(len(events)), key=lambda k: events[k][2][0])
    pos, refs = {}, {}
    for n, k in enumerate(order, 1):
        refs[k] = f"T{n:09d}"
    start_of = {}
    for k, (cid, _, _) in enumerate(events):
        start_of.setdefault(cid, k)
    with (out / "transactions.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["CustomerID", "TxnID", "TransactionDate", "TransactionType", "Status", "Currency", "Amount", "FxRate",
                    "PayeeID", "FeeForTxnID", "TaxAmount", "BalanceAfter", "Channel", "CrDr"])
        for k in order:
            cid, ccy, (day, typ, amt, pay, parent, tax, bal, status) = events[k]
            fee_for = refs[start_of[cid] + parent] if parent is not None else ""
            w.writerow([cid, refs[k], (START + timedelta(days=day)).strftime("%d/%m/%Y"), typ, status, ccy, f"{amt:.2f}",
                        f"{(1.0 if ccy == 'USD' else zig[day]):.4f}", pay, fee_for, f"{tax:.2f}" if tax != "" else "",
                        f"{bal:.2f}", str(rng.choice(CHANNEL[typ])), "CR" if typ in CREDIT else "DR"])
    with (out / "customers.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["CustomerID", "DisplayName", "Segment", "AccountType", "Branch", "Province", "RelationshipOfficer",
                    "KycStatus", "AccountStatus", "RiskRating", "ProductsHeld", "OnboardingDate"])
        w.writerows(custs)
    with (out / "service_events.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["CustomerID", "EventDate", "EventType", "Channel", "Resolved"])
        w.writerows(sorted(svc, key=lambda r: (r[0], r[1])))
    (out / "winback-scenarios.json").write_text(json.dumps({
        "dataset": "demo_bank", "simulated": True, "contacts": winback,
    }, indent=2) + "\n")
    print(f"demo bank: {len(events):,} transactions, {len(custs):,} customers, {len(svc):,} service events -> {out}")


if __name__ == "__main__":
    main()
