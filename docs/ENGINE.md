# SIGNAL decision engine

SIGNAL turns a bank's transaction history into a ranked, explainable worklist: for each
active customer, **one recommended action, a plain-language reason, and every rule gate
that led there**. Staff approve, reject or defer; every decision is logged.

Everything below is computed by `engine/` from the pseudonymised competition extract and
reproduced by one command (`make all`, see [REPRODUCE.md](REPRODUCE.md)).

## Pipeline

```
datasets/<bank>.yaml ─▶ ingest ─▶ features (as of a date) ─▶ decide ─▶ build ─▶ dashboard + API
                         │            │                        │          │
                   validation    leak-free,              one rule     worklist.json,
                   + capability   current attributes      table       customer/{pid}.json,
                   switches       marked current-only                  summary.json
```

- **Dataset adapter (`engine/schema.py`, `datasets/*.yaml`).** A bank maps its own columns and
  codes onto a canonical schema; nothing bank-specific is in engine code (an AST test enforces it).
  Missing optional fields switch features off with a reason (e.g. no products → Sell disabled).
- **Features (`engine/features.py`).** Every customer's rhythm "as of" any date, using only events on
  or before it (guarded and tested by deleting later rows). Reproduces the published pipeline
  per customer on all four dates.
- **Decisions (`engine/decide.py`).** The only place rules live. The dashboard and API display
  its output; they never re-derive an action.
- **Evaluation (`engine/evaluate.py`).** Recency vs personal-rhythm scores on train / validation / test.

## Rules (first match wins)

| # | rule_id | Condition | Action | Reason shown | Status |
|---|---|---|---|---|---|
| 1 | `WAIT_EVIDENCE` | evidence Insufficient (< 4 qualifying events) | Wait | "Insufficient evidence: N events over D days" | validated definition |
| 2 | `HELP_GAP` | recency priority Elevated or High (31–89 days) **and** gap excess ≥ 2 | Help | "Silent {recency} days vs usual {median gap} days" | **experimental** (`help_gap_heuristic`) |
| 3a | `SVC_KYC` | Sell candidate\* whose KYC is not Verified or account is not Active | Service first | "Service first: KYC …, status …: resolve before any offer" | **experimental** (`product_gap_rule`) |
| 3b | `SELL_GAP` | Sell candidate\* with an allowed product gap | Sell | "Product review: {product}" | **experimental** (`product_gap_rule`) |
| 4 | `WAIT_DEFAULT` | anything else | Wait | "Normal activity or no justified intervention" | — |
| 5 | `INVESTIGATE_RESTRICTED_ACTIVE` | the decision would otherwise be **Wait**, account status is in the dataset's `restricted` codes, and customer-initiated activity within `investigate_recent_days` (30) | Investigate | "{status} account with customer activity {recency} days ago: verify the restriction's scope and enforcement" | **experimental** (`investigate_restricted_active`) |
| 6 | `SVC_OPEN_ISSUE` | the dataset has a service-issues file, the decision would otherwise be **Help** or **Sell**, and the customer has an unresolved complaint or service issue dated within `service_open_days` (180) before the scoring date | Service first | "Unresolved {type} since {date}: resolve it first, then check in (…). No product offer." / "…: resolve it first; no product offer yet." | **experimental** (`service_issue_rule`); adds the `open_service_issue` gate to every decision when the file exists |

**Investigate is a data-control check, not a prediction.** A restricted account should not normally keep
transacting; when one does, the restriction's scope or enforcement may be wrong (for example a
restriction that blocks only some channels, or one that was lifted in another system). The rule says
nothing about the customer's likelihood of going inactive. It runs only on customers who would otherwise
be Wait, so it never takes anyone from Help, Service first or Sell (their published counts are fixed). It
needs `customer_status` and a non-empty `restricted` list in the dataset YAML. The synthetic wallet leaves that list empty,
otherwise the `investigate_rule` capability is off and says why.

**Restriction caution on Help.** A Help customer whose status is restricted keeps Help and gets an extra
gate `account_restriction` (passed = false, "Check restriction scope before contact"). At 2026-08-01:
1,420 customers. Investigate rows carry `account_restriction` and `investigate_recent_activity` gates.

**Outcome wording.** The outcome everywhere is *90-day inactivity (no customer-initiated transaction), not
account closure*.

\* Sell candidate: recency priority Normal (≤ 14 days), tier High value or Top value **within
segment**, two or fewer products, evidence not Insufficient.

**Product gap.** For each segment, the products held by eligible customers with 3+ products,
ordered by frequency (ties alphabetical). Suggest the first one the customer doesn't hold,
skipping credit products for High risk ratings and SME Working Capital outside SME. If none
is allowed, the customer falls through to Wait.

**Early warning** (a flag; never changes the action): silent ≤ 30 days but overdue ratio ≥ 2.0.

**Worklist order:** Help → Service first → Sell → Investigate → Wait, then recency priority
(High → Normal), then 90-day USD value (or raw value for the currency comparison), then pseudonym.

### Gates (every one evaluated for every customer, shown in the drawer)

`evidence`, `help_risk_band`, `help_gap_excess`, `sell_risk_band`, `sell_tier`, `sell_products`,
`kyc_ok`, `status_ok`, `product_available`, plus `account_restriction` (restricted Help and Investigate
rows) and `investigate_recent_activity` (Investigate rows). A gate whose input data is missing is recorded as
*not assessable* (`passed: null`) — never silently passed.

## Configuration

- `engine/config.yaml` — portable thresholds: horizon 90 days, evidence (8 events and 90 days for
  Adequate; 4 for Limited), risk-band edges (14 / 30 / 60 / 89), help gap excess 2.0, sell max
  products 2, sell tiers, tier quantiles (80 / 95 %), consistency periods, early warning (30 days,
  ratio 2.0), audit K values, default date offsets. Any of them can be overridden per dataset.
- `datasets/synthetic_wallet.yaml` supplies the fictional wallet’s activity and completed status codes,
  its synthetic exchange-rate direction, wallet fields and scoring dates. Fees and interest are bank-initiated.

## What is experimental, and why

| Component | Why it is labelled experimental |
|---|---|
| `help_gap_heuristic` | A human-reviewed heuristic. Personal timing did not pass Gate 1 as a model feature (+0.002 PR-AUC over recency on the untouched test date), so Help is a prompt for staff judgement, not a validated prediction. |
| `product_gap_rule` (Sell, Service first) | Product gaps reflect what similar customers hold, not proven need or eligibility. Staff confirm every offer. Customer attributes are end-of-file positions, so the rule can only be used for current decisions, never back-tested. |
| Early warning | Supported on all three dates (below), but found after the main test was designed, so it is shown as a flag, not used to rank. |

## Regression targets (all pass; `pytest`)

| Target | Expected | Engine |
|---|---|---|
| Max \|native ÷ rate − supplied USD\| | ≤ 0.01 (≈ 0.0064) | 0.0063588 |
| Currency audit customers; top-20 / top-500 overlap | 6,513; 5 / 105 (79 % replaced) | 6,513; 5 / 105 |
| 2026-08-01 eligible (all Adequate), prevalence | 19,596, 0.5054 | 19,596, 0.50536 |
| 2026-08-01 reactivation group; eligible + reactivation | 30,404; 50,000 | 30,404; 50,000 |
| 2026-05-02 eligible = evaluated, prevalence | 29,645, 0.3354 | 29,645, 0.3354 |
| 2026-01-31 eligible / evaluated, prevalence | 39,668 / 39,660, 0.2502 | 39,668 / 39,660, 0.2502 |
| Gap stats: IQR = 0 / IQR < ¼ median | ≈ 23 % / ≈ 45 % | 23.276 % / 45.184 % |
| 2025-11-15 eligible / Insufficient | 40,950 / 29,580 (72.2 %) | 40,950 / 29,580 |
| Actions at 2026-08-01 | Help 5,963 · Service first 1,503 · Sell 477 · Investigate 3,074 · Wait 8,579 | same |
| Restricted eligible at 2026-08-01 | 4,872 = Help 1,420 · Service first 60 · Investigate 3,074 · Wait 318 | same |
| Sell products | Credit Card 310 · Digital Banking 167 | same |
| Recency PR-AUC (test, full cohort) | 0.916 | 0.916 |
| 30-day window: n, recency, overdue ratio | 13,012, 0.449, 0.609 | 13,012, 0.449, 0.609 |
| 14-day window: recency, overdue ratio | 0.167, 0.305 | 0.167, 0.305 |
| Overdue ratio beats recency (3 dates × 5 windows) | 15 of 15 | 15 of 15 |

Bootstrap (500 customer resamples, seed 42, test date, ≤ 30 days): overdue − recency PR-AUC
= +0.159, 95 % CI [+0.151, +0.168].

Beyond the targets: every feature matches the published pipeline snapshots per customer on all
four dates, and audit ranks match `outputs/audit_rankings.csv` exactly.

## Portability (engineering test, not evidence of performance)

`datasets/synthetic_alt.yaml` + `scripts/gen_synthetic_alt.py` generate a deliberately different
random dataset (other column names, codes, USD-per-native rates, date format, irregular history,
no products column). It runs end to end — ingest → features → decide → evaluate → build — with
no code changes and Sell correctly disabled. It proves the engine is not tied to one extract; its
numbers mean nothing about model quality.

## Early warning: a transparent rule, not a fitted score

Two different results answer "does personal timing improve early warning for recently active customers
(silent ≤ 30 days)?", and they are reported together:

- **The simple overdue-ratio rule beats recency on all 3 dates** (PR-AUC: train 0.335 → 0.796, validation
  0.347 → 0.654, test 0.449 → 0.609; `evaluation.json` → `activity_windows`, window 30). This single-score
  comparison was found after the main test (Gate 1), so it is reported as an exploratory finding, with its
  bootstrap CI on the test date (+0.151 to +0.168).
- **The pre-registered fitted-model test E1 did not pass** (test PR-AUC 0.342 for the fitted model vs 0.449 for
  recency; `validation_v2.json` → `e1_early_warning`). The logistic model fitted on the train date put a large
  negative weight on recency given the ratios; the ratios' ranges shrink as the extract ages, so the fitted
  combination did not carry over to later dates.

What SIGNAL does: it uses the transparent rule (silent ≤ 30 days and overdue ratio ≥ 2.0) as an
**early-warning flag**, shown next to the action and never changing it, and it does not show a fitted score or
probability. All numbers in the UI come from the engine outputs above.

## Validation programme and management outputs

- `python -m engine evaluate --dataset X --suite all` runs the pre-registered programme (docs/PREREGISTRATION.md;
  engine/validation.py) and writes `outputs/engine/<dataset>/validation_v2.json`. The historical fit did
  not pass the calibration display gate. See [the archived evaluation](PROGRESS.md). The synthetic
  wallet reports risk bands and has no per-customer probability.
- `build` also writes `intake.json` (validation report aggregates, capabilities, derived dates, column mapping)
  and, per scoring date, `management.json` (engine/management.py: counts rounded to 5, cells under 10
  suppressed, iterated secondary suppression, no pseudonyms).
- Optional canonical customer field `province` (management view only).

## Stage I: data-ready modules (switched on by data)

Each module needs its fields AND a data-sufficiency condition; otherwise it is OFF and says exactly what it needs.
They never claim a prediction the data cannot support. Output: `<as_of>/modules.json` (status, win-back track,
per-customer evidence lines shown in the drawer). New optional canonical fields: `payee_id`, `fee_for_txn_id`,
`tax_amount`, `balance_after` (transactions) and `onboarding_date` (customers).

| Module | Needs | Historical bank benchmark (archived) | synthetic_rich (engineering test) |
|---|---|---|---|
| I1 Win-back track | always; a return-likelihood score only if ≥ 200 customers returned after 90+ days of silence on a historical date | ON, descriptive: "No customer returned after 90+ days of silence in this extract (0 of 30,404)" | ON, predictive (score fitted at the train date, PR-AUC reported at the test date) |
| I2 Onboarding check-in | onboarding_date with ≥ 10 customers onboarded within 180 days | OFF: no customers onboarded since 2022-03-01 | ON: Insufficient-evidence newcomers get rule `ONBOARDING_CHECKIN` (action stays Wait) |
| I3 Recurring-payment monitor | payee_id with ≥ 10 customers holding a recurring payee (≥ 3 payments, median gap 20–40 days, IQR ≤ 25% of the median) | OFF: no payee_id | ON: a missed payment while other activity continues adds a failed `recurring_payment` gate to Help; optional rule `HELP_RECURRING_STOPPED` (config `modules.recurring_help_rule`, off) |
| I4 Fee and tax burden | fee_for_txn_id and/or tax_amount | OFF: fee rows are not linked to transactions | ON: fees + taxes as % of 90-day activity, trend vs prior 90 days (evidence only) |
| I5 Balance trend | balance_after reconciles with the amounts for ≥ 95% of consecutive transactions (per account, txn_ts then txn_seq order, previous balance + CR / − DR amount, within 0.01) | OFF (data quality): balance_after is present but reconciles for 1 of 950,100 consecutive transactions | ON: 90-day trend and "sustained drawdown" evidence |

### Wallet evidence modules

- **Shift to agent cash-out** needs `channel`. Configure `channel_shift` with digital channel codes, agent channel codes and cash-out activity types. The engine compares completed customer-initiated transactions across the latest and previous 30 days, with at least five channel-tagged transactions per period. A flag requires digital share to fall and agent cash-out share to rise by at least 20 percentage points each.
- **Merchant purchase gaps** needs merchant IDs mapped to canonical `payee_id` and purchase types configured in `merchant_activity_types`. The engine checks completed purchases over the prior year. A merchant counts as lapsed when the last purchase was at least 30 days before the scoring date. The synthetic merchant list in Impact uses the same purchase history. Profile evidence contains the number of lapsed merchants.
- Both modules write status, coverage and evidence to `modules.json`. They do not feed `engine/decide.py`. The default synthetic wallet already includes the required fields, so it shows two active features and four with blockers without altering the ledger, scored worklist or contact seed. The all-role capability response keeps customer evidence behind the scoped profile API.

The win-back track is a separate list (Tab 3 → Win-back) and is never mixed into the eligible worklist counts. The contact log uses completed customer activity to measure returns after contact. See [Customer returns](WIN_BACK.md). `scripts/gen_synthetic_rich.py` (fixed seed) generates synthetic_rich with every pattern the modules need;
it is labelled everywhere "Engineering test dataset: proves the module works, not that it predicts".

## Operating features (J1–J6)

- **J1 weekly plan** (`plan.json`): historical precision of the worklist order at each capacity; allocation per
  branch by the server, never changing an action.
- **J2 pilot**: seeded holdout (sha256(seed:pid) < share), hidden from worklist and plan; measures from recorded
  decisions; the historical replay is labelled a mechanics demonstration.
- **J3 what would change this decision**: `counterfactuals()` in decide.py, every statement confirmed by decide().
- **J4 threshold sandbox**: `python -m engine sandbox`; approved (four-eyes) changes apply only through
  SIGNAL_APPROVED_CONFIG_DIR at the next local rebuild.
- **J5 monitoring** (`drift.json`): PSI between consecutive scoring dates; > 0.2 flagged for review.
- **J6 consistency review** (`consistency.json`): suppressed action rates by segment, province and branch; > 2x
  differences in Help or Sell marked for review; no personal attributes in the pipeline.

## Privacy

Customers appear only as pseudonyms (`C-00001`…; `T-0001`… in synthetic test fixtures). The raw
data never enters git. `scripts/privacy_scan.py` checks every tracked file and build output for
emails, phone numbers, national-ID patterns and non-pseudonym identifiers.

## Customer profile facts (`profiles.json`, final round)

`engine/profiles.py` writes `outputs/engine/<dataset>/<as_of>/profiles.json` at every build (or alone with
`python -m engine profiles --dataset <yaml>`). For each eligible customer it records channels used in the last
90 days and in the 365 days before, products held, and the possible reasons for going quiet, most important
first: an unresolved complaint or service issue (the rule-6 window), KYC or account status not passing, a main
channel stopped (at least 3 uses and 25% of earlier activity, none lately), a missed recurring payment, fees and
taxes up by at least 3 points of 90-day activity, and a sustained balance drawdown. Only data on or before the
scoring date is used. Settings are in `config/definitions.json` → `profile`. These facts explain; they never
change the action.


## Alert stages and time to churn (batch, part D)

- **Stages by days silent** (`engine/definitions.py` `alert_stage`, fractions in `config/definitions.json` `alerts.early_after` /
  `risk_after`): Early warning from a third of the customer's own dormancy threshold, At risk from two-thirds, Dormant once
  the threshold is reached (for the next 30 days). On the 90-day default that is 30, 60 and 90 days silent; a 180-day
  savings account gets 60, 120 and 180; a 360-day account 120, 240 and 360. The overdue ratio no longer decides a stage; it
  only drives the "unusual for them" tag.
- **Time to churn at 30, 60 and 90 days** (`engine/revenue.py`, horizons in `time_to_churn.horizons`): "Of customers like
  this one, X% were still silent N more days later." The feature store gains the outcome columns `inactive_30` and
  `inactive_60` (evaluation only, like `inactive_90`). Each horizon uses the latest earlier scoring date whose own outcome
  window has closed, the same similar-customer groups (risk band, then segment) and the same minimum group size; a group
  below the minimum has no figure and the profile says "Not enough similar customers to say for N more days". Nothing is
  interpolated. Revenue at risk still uses the 90-day rate.
