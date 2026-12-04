# Step A: audit of `claude/practical-cori-z6h2we` against Runs 1 to 4 (v2 plan)

Date: 27 Nov 2026. Branch tip before this plan: `2939709` (branding, Stage 0 hardening, Stage 1a dormancy trend).
Status per item: **done and tested**, **partly done**, **not started**. Only partly done and not started items are built.

## Data facts found during the audit (they change what the screens can claim)

- **Possible truncation.** The historical bank extract has exactly **1,048,575** transaction rows, which is Excel's row limit
  (2^20 - 1). `txn_seq` runs 1 to 1,048,575 with no gaps. Every one of the 50,000 customers has **at most 21 transactions**
  (average 4.2 before Oct 2025, 16.8 from Oct 2025). Before October 2025 each month holds exactly one row per active customer;
  from October 2025 the rows are dense and then decay month by month. We cannot prove truncation from the file alone, but the row
  count is a red flag: ask the historical bank whether the extract was cut at the Excel limit.
- **Why the old trend had a late-2025 cliff.** The 365-day "share currently dormant" base mixes the sparse pre-Oct-2025 history with the
  dense period. Run 1.3 replaces the headline with the monthly new-dormancy rate.
- **No account type** in the extract (`txn_type`, `channel`, `merchant_category`, `products_held` exist; no account product/type per account).
  Per-account-type dormancy thresholds therefore fall back to the default (90 days) on the historical bank data; the demo bank carries an account type.
- **Branch names**: Harare Main, Samora Machel, Borrowdale, Gweru, Bulawayo Main, Mutare. Their provinces in the extract do not match
  geography (e.g. Gweru in "Harare", Borrowdale in "Manicaland"), so the extract's branch-province pairs are synthetic. Marked "verify".
- **`docs/historical-bank_products.txt` is not in the repo.** Tariffs are seeded from the values written in the plan (Run 1.1) and every row is
  marked `source: plan text, verify against Business Conditions April 2026`. Branch list: taken from the extract, marked "verify".

## Run 1: data and engine

| # | Item | Status | Notes |
|---|------|--------|-------|
| 1 | Tariff table | not started | |
| 2 | Revenue engine (estimated revenue, actual fees, ARPU, at risk, lost, value tier) | not started | |
| 3 | Trend fix: monthly new-dormancy rate headline, no artifact, truncation check | partly done | engine/trends.py + Management card exist (365-day base, share dormant); headline must change |
| 4 | Per-account-type dormancy thresholds (table, seed, IT edit, engine use) | not started | |
| 5 | Time to churn (similar-customer band rate) | not started | |
| 6 | Alerts: Early warning / At risk / Dormant stages + "unusual for them" + stored with date | partly done | engine has an early-warning flag (overdue ratio >= 2, silent <= 30 days); no stages, no storage |
| 7 | Service events schema | not started | |
| 8 | Demo bank regeneration (names, officers, branches, complaints, service events, ISO onboarding date) | partly done | a synthetic generator exists outside the repo (Nov final-demo datasets); no names, officers, complaints |
| 9 | the historical bank default + "Load demo bank" one click | partly done | the historical bank is default; no one-click demo bank |
| 10 | Upload wizard: product mapping, dr_cr codes, date format for every date field | partly done | products + dr_cr mapping done and tested (tests/test_upload_products.py); date formats auto-detected for every mapped date field (tests/test_upload_dates.py) but the screen only lets the user edit the txn_date format |

## Run 2: roles and screens

| # | Item | Status | Notes |
|---|------|--------|-------|
| 1 | Four roles with seeded demo users, role decides home and menu | partly done | roles viewer, rm, supervisor, admin exist with role homes; need RM / Marketing Head / IT Administrator / Branch Manager |
| 2 | Scope rules (RM portfolio, BM branch, Marketing aggregates, IT data only) | not started | admin already sees no customer data |
| 3 | Home screens per role | partly done | role homes point at existing tabs |
| 4 | Customer profile page (one scrolling page, fixed order) | partly done | evidence drawer has rules, what-would-change, value, rhythm, transactions, decisions |
| 5 | Offers: RM proposes, BM approves, status on profile | done and tested | Sell four-eyes (rm/supervisor propose, another supervisor approves) with history in the drawer; maps to RM / Branch Manager once roles are renamed |
| 6 | Search by name, account or branch within scope | partly done | pseudonym search only |
| 7 | Plain-language pass + tooltips | not started | |
| 8 | Mobile-responsive home screens and profile | partly done | iPad fixes; phone width not done |
| 9 | Remove SIGNAL logos; the historical bank logo only | partly done | the historical bank wordmark, symbol and favicon added; SIGNAL logos still on sign-in and sidebar |

## Run 3: reports and AI

| # | Item | Status | Notes |
|---|------|--------|-------|
| 1 | Three reports + picker, PDF/CSV | partly done | trend CSV and PNG only |
| 2 | Campaign lists to RMs as leads | not started | |
| 3 | Gemini: case notes, drafts (EN/SN/ND), briefing, segment names, "unusual for them" | partly done | all but "unusual for them" built with grounding, filter, fallback, audit; never run against the live API; default model id unverified |
| 4 | Management chatbot over report functions | partly done | Ask SIGNAL turns questions into worklist filters only |
| 5 | AI quality panel in IT view only | partly done | panel exists on Management |

## Run 4: WhatsApp and polish

| # | Item | Status |
|---|------|--------|
| 1 | Kapso send/receive with documented fields | not started |
| 2 | Two-way thread, quick replies, 24-hour window rule, status events | not started |
| 3 | Simulator + mode indicator (+ kapso-sandbox if documented) | not started |
| 4 | Safeguards (staff send, notes, log, allow-list in test) | not started |
| 5 | Env vars only, webhook URL documented | not started |
| 6 | Polish (empty/loading/error states, styling, titles, no console errors) | partly done |
| 7 | One-command local start with demo bank preloaded + README section | partly done (`npm run demo` exists; no demo bank) |
| 8 | Final test pass, four roles, desktop and phone | not started |
