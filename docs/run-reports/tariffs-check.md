# Tariff check

This is an archived record of earlier work. Its historical bank figures describe a removed dataset. Current wallet demonstration figures come from the generated synthetic preset.

Source of the table: Values as written in the SIGNAL final-round plan (from the historical bank Business Conditions, April 2026). Verify each row against the PDF.

**Sourced** means the value is as written in the plan's tariff table (cited to the historical bank Business Conditions, April 2026); it was not re-checked against that PDF here. **Assumed** means the plan did not say how the row applies, so the choice is an assumption IT should confirm. Nothing below is invented.

## Every tariff row

| Row | Currency | Rate | Minimum | Cap | Fixed | Charged | Applies to transaction types | Status |
|-----|----------|------|---------|-----|-------|---------|------------------------------|--------|
| Cash withdrawal (OTC rate) (`zig_otc_cash_withdrawal`) | ZWG | 2% | - | - | - | per transaction | ATM_WITHDRAWAL, CASH_WITHDRAWAL, OTC_WITHDRAWAL | **assumed** |
| Ledger fee (`zig_ledger_fee`) | ZWG | - | - | - | - | monthly | - | **no amount (adds nothing)** |
| Transfer (`zig_transfer`) | ZWG | 1% | 50 | 375 | - | per transaction | TRANSFER, BILL_PAYMENT | **assumed** |
| RTGS (`zig_rtgs`) | ZWG | 2.5% | 125 | 1250 | - | per transaction | RTGS | **sourced** |
| POS (Zimswitch) (`zig_pos_zimswitch`) | ZWG | 1.5% | - | 500 | - | per transaction | POS_PURCHASE, POS | **assumed** |
| ZIPIT (`zig_zipit`) | ZWG | 3% | - | - | - | per transaction | ZIPIT | **sourced** |
| Bank to wallet (`zig_bank_to_wallet`) | ZWG | 2.5% | - | 175 | - | per transaction | WALLET_TRANSFER, BANK_TO_WALLET | **sourced** |
| ZIMRA transfer (`usd_zimra_transfer`) | USD | 1% | - | 15 | - | per transaction | ZIMRA_TRANSFER, ZIMRA | **sourced** |
| Internet banking bill payment (`usd_ib_bill_payment`) | USD | 2% | - | 20 | - | per transaction | BILL_PAYMENT, BILLPAY | **assumed** |
| POS (Zimswitch) (`usd_pos_zimswitch`) | USD | 1.5% | - | 20 | - | per transaction | POS_PURCHASE, POS | **assumed** |
| Prepaid Visa ATM withdrawal (`usd_prepaid_visa_atm`) | USD | 3% | 3 | 100 | - | per transaction | ATM_WITHDRAWAL | **assumed** |
| Prepaid Visa online (`usd_prepaid_visa_online`) | USD | 2% | 2 | 200 | - | per transaction | ONLINE_PURCHASE, ECOMMERCE | **sourced** |
| Prepaid Visa monthly fee (`usd_prepaid_visa_monthly`) | USD | - | - | - | 2.5 | monthly | holders of Prepaid Visa, Prepaid Visa Card | **sourced** |
| Prepaid Visa issuance (`usd_prepaid_visa_issuance`) | USD | - | - | - | 5 | one off | holders of Prepaid Visa, Prepaid Visa Card | **sourced** |

Notes on the rows:

- `zig_otc_cash_withdrawal`: The plan gives the over-the-counter rate; applied to every cash withdrawal.
- `zig_ledger_fee`: The plan names ledger fees without an amount; not applied until IT enters one.
- `zig_transfer`: Bill payments in ZiG priced as transfers.
- `zig_pos_zimswitch`: The PDF may describe a merchant-side charge; treated as customer-side.
- `zig_zipit`: No cap.
- `usd_ib_bill_payment`: Applied to every bill payment, not only internet banking.
- `usd_pos_zimswitch`: The PDF may describe a merchant-side charge; treated as customer-side.
- `usd_prepaid_visa_atm`: The plan gives the prepaid Visa ATM rate; applied to every USD ATM withdrawal.
- `usd_prepaid_visa_monthly`: Charged to customers holding a prepaid Visa card.
- `usd_prepaid_visa_issuance`: One-off; not part of the annual estimate.

USD rules are also applied to other currencies (EUR, GBP, ZAR and the rest), converted to US dollars at each transaction's dated rate.

## What each transaction type is priced with (last 365 days before the scoring date)

### the historical bank extract (as of 2026-08-01)

| Transaction type | Rows | Priced by | Share priced |
|------------------|------|-----------|--------------|
| POS_PURCHASE | 135,272 | usd_pos_zimswitch (assumed); zig_pos_zimswitch (assumed) | 100% |
| FOREX_PURCHASE | 135,269 | **no tariff: adds nothing to the estimate** | 0% |
| BILL_PAYMENT | 135,166 | usd_ib_bill_payment (assumed); zig_transfer (assumed) | 100% |
| CASH_DEPOSIT | 135,059 | **no tariff: adds nothing to the estimate** | 0% |
| ATM_WITHDRAWAL | 135,017 | usd_prepaid_visa_atm (assumed); zig_otc_cash_withdrawal (assumed) | 100% |
| SERVICE FEE | 134,903 | **no tariff: adds nothing to the estimate** | 0% |

Customer transactions by what prices them: **0% sourced rows, 60% assumed rows, 40% no tariff** (bank fee rows excluded). The estimate is only as firm as the assumed rows.

No tariff, so nothing is added to the revenue estimate for: `FOREX_PURCHASE`, `CASH_DEPOSIT`, `SERVICE FEE`.

### demo_bank (as of 2026-07-31)

| Transaction type | Rows | Priced by | Share priced |
|------------------|------|-----------|--------------|
| SERVICE FEE | 79,703 | **no tariff: adds nothing to the estimate** | 0% |
| POS_PURCHASE | 32,331 | usd_pos_zimswitch (assumed); zig_pos_zimswitch (assumed) | 100% |
| CASH_DEPOSIT | 24,350 | **no tariff: adds nothing to the estimate** | 0% |
| BILL_PAYMENT | 23,669 | usd_ib_bill_payment (assumed); zig_transfer (assumed) | 100% |
| ATM_WITHDRAWAL | 12,930 | usd_prepaid_visa_atm (assumed); zig_otc_cash_withdrawal (assumed) | 100% |
| TRANSFER | 10,946 | zig_transfer (assumed) | 37% |
| BANK_TO_WALLET | 5,425 | zig_bank_to_wallet (sourced) | 37% |
| ZIPIT | 4,297 | zig_zipit (sourced) | 37% |
| ONLINE_PURCHASE | 4,234 | usd_prepaid_visa_online (sourced) | 63% |
| RTGS | 1,124 | zig_rtgs (sourced) | 39% |

Customer transactions by what prices them: **6% sourced rows, 61% assumed rows, 33% no tariff** (bank fee rows excluded). The estimate is only as firm as the assumed rows.

No tariff, so nothing is added to the revenue estimate for: `SERVICE FEE`, `CASH_DEPOSIT`.

`FOREX_PURCHASE` has no tariff row in the plan, so no rate is used for it and no rate was invented.
Bank-initiated fee rows (`SERVICE FEE`) are not priced either: they are the bank's own charges, shown next to the estimate as "actual fees" only when they look plausible.

