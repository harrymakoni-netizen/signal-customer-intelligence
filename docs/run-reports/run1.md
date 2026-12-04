# Run 1: data and engine

Tests: pytest 251 passed; vitest 282 passed, 7 skipped (live AI); typecheck clean. Demo bank ingest 300 MB peak, build 410 MB peak
(both well under 1 GB); the 1M-row the historical bank build is prebuilt (about 1 GB locally, never built on Render).

## Done
1. **Tariff table** — `config/definitions.json` (one source of truth, read by engine and server), 14 rules seeded from the plan's
   values; unclear customer/merchant rows marked `assumption`; ledger fee marked `amount missing` (no amount in the plan).
   One unit test per rule (`tests/test_definitions.py`).
2. **Revenue engine** — `engine/revenue.py`, per date: estimated annual fee revenue (taxes never counted; ZiG at dated rates or one
   rate IT sets), actual fee rows beside it, ARPU, revenue at risk (band rate from the latest earlier date with a closed outcome
   window: leak-free), revenue lost, value tier (top 10% / next 30% / rest). API: `/revenue` (aggregates) and the customer endpoint.
3. **Trend fix** — headline is now the monthly churn rate (crossed the threshold during the month ÷ active at the start); share
   dormant is secondary; no 365-day base. Hand-computed month test. See "check by eye".
4. **Per-account-type thresholds** — current 90, savings 180, tobacco farmers 360 (clause 19), default 90; schema field
   `account_type`; engine uses them in trend, revenue and alerts; `GET/PUT /api/v1/definitions` (PUT: IT administrator, CSRF,
   validated, audited, stored in the database and written to the data disk for engine runs).
5. **Time to churn** — similar-customer share (same risk band and segment), with the exact wording
   "Of customers like this one, X% were still silent 90 days later."
6. **Alerts** — Early warning / At risk / Dormant against each customer's own threshold, "unusual for them" tag, "new" vs the
   previous scoring date; `alerts.json` per date; `GET /alerts` with filters.
7. **Service events** — optional third file in the schema (date, type, channel, resolved), pseudonymised at ingest, shown per
   customer through the API (context only).
8. **Demo bank** — `scripts/gen_demo_bank.py` (seed 20261204): 2,500 customers, 330,240 transactions, 2,915 service events;
   synthetic names and 12 officers; six branch names from the extract; ISO onboarding dates; tariff-priced fee rows.
   `datasets/demo_bank.yaml`; outputs built. **The upload wizard accepts it end to end** (validated, built in 20 s).
9. **Default dataset** the historical bank; **"Load demo bank"** button in the header (and "Back to the historical bank data").
10. **Wizard** — product mapping and dr_cr codes (Stage 0) and a date-format box for every mapped date field (blank = detected).

## Partly done
- Wizard credit-products box only appears when the products column has 50 or fewer distinct combinations; otherwise the server
  derives the product list itself (no credit products flagged).
- Service events can't be uploaded through the wizard (two file slots); the demo bank's ship with its yaml.
- IT edits to thresholds and tariffs apply to uploaded datasets at their next build and to bundled datasets at their next engine
  build (the Render image has no raw data to rebuild the historical bank).

## Check by eye
- **the historical bank extract shape**: exactly 1,048,575 rows (Excel's limit); at most 21 transactions per customer; one row per customer per
  month before Oct 2025. The trend marks those months "sparse" and starts at Nov 2025 by default. Churn then rises from 2.4%
  (Nov 2025) to 25.6% (Oct 2026). Ask the historical bank whether the file was truncated.
- **the historical bank fee rows are not real fees**: "SERVICE FEE" rows average US$1,005, like every other type; the screen says so and the
  estimate uses the tariff table.
- **synthetic_alt** has no transaction type the tariff table prices, so its estimated revenue is US$0.
- Tariff rows marked `assumption` (POS, ATM, bill payment mappings) need checking against the PDF.
