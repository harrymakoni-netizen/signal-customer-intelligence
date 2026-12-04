"""Tariff check: every tariff row the revenue estimate can use, and what each transaction type in the data is priced with.

Usage: python scripts/tariff_check.py > docs/run-reports/tariffs-check.md
A row is "sourced" when its status is "stated" (the value is as written in the plan's tariff table, which cites
the historical bank Business Conditions, April 2026; it has not been re-checked against that PDF here) and "assumed" when its
status is "assumption" (the plan did not say how the row applies). A row with status "amount missing" has no amount
and adds nothing. A transaction type that no rule prices adds nothing to the estimate. No rate is invented.
"""

from __future__ import annotations

import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.definitions import load_definitions, rule_for  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
LABEL = {"stated": "sourced", "assumption": "assumed", "amount missing": "no amount (adds nothing)"}
DATASETS = [("synthetic_wallet", "2026-08-01"), ("demo_bank", "2026-07-31")]


def money(v, cur):
    return "-" if v is None else f"{v:g}"


def main() -> None:
    d = load_definitions()
    t, rv = d["tariffs"], d["revenue"]
    print("# Tariff check\n")
    print(f"Source of the table: {t['source']}\n")
    print("**Sourced** means the value is as written in the plan's tariff table (cited to the historical bank Business Conditions, "
          "April 2026); it was not re-checked against that PDF here. **Assumed** means the plan did not say how the row "
          "applies, so the choice is an assumption IT should confirm. Nothing below is invented.\n")
    print("## Every tariff row\n")
    print("| Row | Currency | Rate | Minimum | Cap | Fixed | Charged | Applies to transaction types | Status |")
    print("|-----|----------|------|---------|-----|-------|---------|------------------------------|--------|")
    for r in t["rules"]:
        pct = "-" if r["pct"] is None else f"{r['pct']:g}%"
        types = ", ".join(r["txn_types"]) or ("holders of " + ", ".join(r["products"]) if r["products"] else "-")
        print(f"| {r['label']} (`{r['id']}`) | {r['currency']} | {pct} | {money(r['min'], r['currency'])} | "
              f"{money(r['max'], r['currency'])} | {money(r['fixed'], r['currency'])} | {r['basis'].replace('_', ' ')} | "
              f"{types} | **{LABEL[r['status']]}** |")
    print()
    notes = [f"- `{r['id']}`: {r['note']}" for r in t["rules"] if r["note"]]
    print("Notes on the rows:\n\n" + "\n".join(notes) + "\n")
    other = "also applied to other currencies" if rv.get("apply_usd_rules_to_other_currencies") else "not applied to other currencies"
    print(f"USD rules are {other} (EUR, GBP, ZAR and the rest), converted to US dollars at each transaction's dated rate.\n")
    print("## What each transaction type is priced with (last 365 days before the scoring date)\n")
    for name, as_of in DATASETS:
        p = ROOT / "data" / "cache" / name / "canonical.parquet"
        if not p.exists():
            print(f"_{name}: no cached data on this machine._\n")
            continue
        df = duckdb.connect().execute(f"""
            SELECT txn_type, currency, count(*) n FROM read_parquet('{p}')
            WHERE is_completed AND txn_date <= DATE '{as_of}' AND txn_date > DATE '{as_of}' - 365 GROUP BY 1, 2""").df() \
            if "is_completed" in duckdb.connect().execute(f"SELECT * FROM read_parquet('{p}') LIMIT 0").df().columns else None
        if df is None:
            df = duckdb.connect().execute(f"""
                SELECT txn_type, currency, count(*) n FROM read_parquet('{p}')
                WHERE txn_date <= DATE '{as_of}' AND txn_date > DATE '{as_of}' - 365 GROUP BY 1, 2""").df()
        by_type: dict[str, dict] = {}
        basis = {"sourced": 0, "assumed": 0, "unpriced": 0}  # transaction rows by what prices them
        for r in df.itertuples():
            x = by_type.setdefault(r.txn_type, {"n": 0, "priced": 0, "rules": set()})
            x["n"] += int(r.n)
            rule = rule_for(r.txn_type, r.currency, d)
            if rule:
                x["priced"] += int(r.n)
                x["rules"].add(f"{rule['id']} ({LABEL[rule['status']]})")
                basis["sourced" if rule["status"] == "stated" else "assumed"] += int(r.n)
            elif r.txn_type != "SERVICE FEE":
                basis["unpriced"] += int(r.n)
        print(f"### {name} (as of {as_of})\n")
        print("| Transaction type | Rows | Priced by | Share priced |")
        print("|------------------|------|-----------|--------------|")
        none = []
        for typ, x in sorted(by_type.items(), key=lambda kv: -kv[1]["n"]):
            share = x["priced"] / x["n"] if x["n"] else 0
            by = "; ".join(sorted(x["rules"])) or "**no tariff: adds nothing to the estimate**"
            print(f"| {typ} | {x['n']:,} | {by} | {share:.0%} |")
            if not x["priced"]:
                none.append(typ)
        print()
        tot = sum(basis.values()) or 1
        print(f"Customer transactions by what prices them: **{basis['sourced'] / tot:.0%} sourced rows, "
              f"{basis['assumed'] / tot:.0%} assumed rows, {basis['unpriced'] / tot:.0%} no tariff** "
              "(bank fee rows excluded). The estimate is only as firm as the assumed rows.\n")
        if none:
            print("No tariff, so nothing is added to the revenue estimate for: " + ", ".join(f"`{n}`" for n in none) + ".\n")
    print("`FOREX_PURCHASE` has no tariff row in the plan, so no rate is used for it and no rate was invented.\n"
          "Bank-initiated fee rows (`SERVICE FEE`) are not priced either: they are the bank's own charges, shown next to "
          "the estimate as \"actual fees\" only when they look plausible.\n")


if __name__ == "__main__":
    main()
