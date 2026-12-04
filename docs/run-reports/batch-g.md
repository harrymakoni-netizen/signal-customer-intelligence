# Batch, Part G: tariffs check

| # | Item | Result |
|---|------|--------|
| 22 | List every tariff row, rate, caps and transaction type; mark sourced or assumed; say which types have no tariff | **Done**: `docs/run-reports/tariffs-check.md` (regenerate with `python scripts/tariff_check.py`). All 14 tariff rows are listed with rate, minimum, cap, fixed amount, how charged, the transaction types they apply to, and a status of sourced (as written in the plan's table, which cites the historical bank Business Conditions, April 2026; not re-checked against that PDF here), assumed, or no amount. The IT Settings tariff table now uses the same words. |

Plain findings (from the tables in that file):
- On the historical bank extract **no priced transaction type is priced by a sourced row.** POS_PURCHASE, BILL_PAYMENT and ATM_WITHDRAWAL are priced only by rows marked assumed, so the whole fee estimate rests on assumptions IT should confirm (60% of customer transactions are priced by assumed rows, 0% by sourced rows).
- **No tariff, so nothing is added to the estimate:** `FOREX_PURCHASE` (40% of rows are FOREX_PURCHASE or CASH_DEPOSIT, both unpriced), `CASH_DEPOSIT`, and bank `SERVICE FEE` rows. No rate was invented for FOREX_PURCHASE.
- On the demo bank, ZWG transfers, bank-to-wallet, ZIPIT and RTGS are priced by rows with a sourced or assumed status, and USD transfers have no tariff row, so only 37% to 39% of those types are priced.
