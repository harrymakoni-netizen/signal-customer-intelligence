# Final report for this batch (parts A to G)

Branch `claude/practical-cori-z6h2we`, one commit per part, nothing shipped to main. Per-part notes: `batch-a.md` to
`batch-g.md` in this folder, plus `tariffs-check.md`. Full suite at the end: vitest 373 passed, 7 skipped, pytest 296 passed, `tsc`, lint
and `vite build` clean.

## Done
- **A1** One search box (ID, name, branch, segment, product held or suggested, what to do, alert stage) and filters (tier,
  stage, segment, branch, product held) on the worklist. **A2** Previous / Next customer on the profile, following the
  filtered list. **A4** Trend chart defaults to the last 7 months, with 12 months and all months.
- **B8** Short call script on the profile (check-in, put-it-right, call-after-approval; none for Wait or Account control
  check). **B9** The bell keeps each person's alerts in the database with the date each stage changed, a "New today" tag
  and the existing "open complaint on a high-value customer" group.
- **C10 to C14** Product catalogue (ten extract products, the historical bank display names, IT-editable), fit rules in
  `engine/decide.py` with reasons, `offers.json` per date, propose / approve / decline with four-eyes, held-back offers shown
  with the reason, AI WhatsApp draft for an approved offer, Marketing "Products: who fits" with a one-click campaign, Branch
  Manager queue, branch alerts and team view.
- **D15, D16** Alert stages at a third and two-thirds of the dormancy threshold (30, 60, 90 days on the default); time to
  churn at 30, 60 and 90 more days with the same groups and minimum size, "not enough similar customers" instead of a guess.
- **E17 to E19** Weekly or monthly high-risk list, one-click high-risk PDF (customer rows for Relationship and Branch
  Managers, totals only for Marketing Head and Head Office), and the sample report `SIGNAL_sample_high_risk_report.pdf`
  (handed over with this report; not committed because page 1 holds the historical bank-derived figures).
- **F21** Four scripted scenarios with Open customer, Case note and WhatsApp draft buttons. **G22** Tariff check.

## Already done before this batch (reported and moved on)
- **A5** "View as" role switch (demo accounts, top bar), the historical bank data as default with a one-click dropdown to the demo bank.
  I added the "Demo mode: synthetic customers" bar whenever the demo bank is on. The switch is shown for demo accounts on
  both datasets, not only on the demo bank (see decisions below).
- **B6** Open complaint or failed KYC blocks Sell ("Fix an issue first", offer on hold with the reason).
- **B7** Likely reasons, channels ("Not on internet banking") and products held on the profile.
- The AI case note already ended with the engine's "Suggested next step", word for word.

## Partly done
- **A3 Role names in one list.** Done for the screens' role labels, menus, the WhatsApp bot menu and the demo account names
  (`src/lib/signal/role-names.ts`). About 88 sentences in the code (help text, error messages, the sign-in page) still
  write a role name in plain prose, so renaming a role there is still a find-and-replace.
- **B9** The change date comes from the inbox's own record (the engine keeps no stage history), and it lives in the
  settings store, not a new table.
- **C10** Descriptions only restate your display names and source links are empty, because `docs/historical-bank_products.txt` is
  not in the repository. The optional extras (Prepaid Visa, City Hopper and remittance partners, CashUp) were not added.
- **F20** 4,000 customers, officers, complaints and ISO onboarding dates are done, but **6 branches, not 7**: the six in
  the historical bank extract; I could not verify a seventh real branch and did not invent one.

## Not done
- The failed online onboarding scenario. The optional extra products. A seventh branch.

## Check by eye (I ran the screens in a browser only for Reports and Demo scenarios)
1. Customer profile on the demo bank: "Suggested offers" block, Propose offer, then as a Branch Manager approve it in "Product
   offers waiting for your approval", then the "Draft a WhatsApp message (AI)" button (needs AI on).
2. Marketing Head: "Products: who fits" and "Make a campaign", then the lead on a Relationship Manager's list.
3. IT Administrator, Settings: the wide Product catalogue table and the tariff status words (sourced, assumed, no amount).
4. Branch Manager home: product offers queue, branch alerts, team view ("not linked" shows when no SIGNAL user matches an
   officer's name, which is the case for the demo accounts).
5. Relationship Manager home: the Early warning and bell counts are much larger than before (the stage is now by days silent,
   not by the overdue ratio).
6. High-risk PDF print preview on your browser (I printed it with Chromium).
7. The search box on a phone width.

## Decisions I made that you may want to change
- **High-risk** = alert stage At risk (two-thirds of the threshold or more, not dormant yet). **Weekly** = reaches the
  threshold within 7 days of the as-of date, **monthly** = within 30 days.
- **Revenue at stake on an offer** = the customer's estimated yearly fee revenue (clearly labelled), because no product
  revenue or rate is available and none was invented. Marketing's "their fee revenue a year" is the same figure summed.
- **Rule settings are assumptions** (flagged on the IT screen): Fixed Deposit balance US$1,000 and Call Deposit US$5,000,
  foreign-currency share 35% of activity (at least 3 purchases), regular income = a credit of at least US$50 in each of the
  last 3 months, mortgage tenure 3 years. On the historical bank extract balances fail the reconciliation check, so Fixed Deposit
  and Call Deposit cannot be assessed there; on the demo bank there are no foreign-exchange transactions.
- "N more days later" is counted from the scoring date, not from the date a customer went dormant.
- The earlier demo scenarios "stopped regular bill" and "left internet banking" were replaced by your four.
- A Relationship or Branch Manager with no portfolio set now sees customer rows in the high-risk report (all customers)
  instead of rounded totals.
- Also fixed on the way: a test with a fixed calendar date (wa-bot expiry) and the worklist gate-order assumption.

## Tariffs (G22), in one line
On the historical bank extract nothing is priced by a sourced row: POS, bill payments and ATM withdrawals are all priced by rows
marked assumed, and FOREX_PURCHASE and CASH_DEPOSIT have no tariff and add nothing. Details in `tariffs-check.md`.

## For you to do
- Review, then say "ship to main". After it merges, Render rebuilds; the offers and catalogue need no migration.
- Give me the seventh branch name and `docs/historical-bank_products.txt` (or the website text) if you want those two items closed.
