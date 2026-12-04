# SIGNAL final round: final report

Branch `claude/practical-cori-z6h2we`, not merged to `main` (waiting for "ship to main").

The work is in four runs, each with its own report:
[audit](audit.md) · [Run 1](run1.md) · [Run 2](run2.md) · [Run 3](run3.md) · [Run 4](run4.md)

## Final test pass

| Check | Result |
|---|---|
| `npm test` (vitest) | 312 passed, 7 skipped |
| `pytest` (engine) | 251 passed |
| `npx tsc --noEmit` | clean |
| `npx eslint src` | 0 errors |
| `npm run build` | passes |
| Browser, 4 roles × desktop 1440 px and phone 390 px | homes, profile, reports, campaigns and WhatsApp rehearsal all work; no horizontal scroll; no SIGNAL logo; the IT Administrator gets 403 on customer routes |

## The non-negotiables

| # | Rule | Status |
|---|---|---|
| 1 | the historical bank logo and look only; no SIGNAL logo on product screens | **Done.** The sidebar shows the historical bank wordmark, or the historical bank symbol when collapsed or on a phone; sign-in uses the full-colour logo. No product screen loads a SIGNAL logo (checked in the browser for all roles). |
| 2 | Plain language; every number explained | **Done on the new screens.** All four homes, the profile, Reports and Settings have plain labels and an (i) tooltip on every figure. Model-evidence screens are off the business menus. **Partly**: the older Worklist and plan and Management screens keep some older wording. |
| 3 | Nothing contacts a customer automatically | **Done.** Every WhatsApp message is a staff button press. "Done" records a contact note only. Campaigns create leads, not messages. AI drafts are copied or sent by staff. |
| 4 | IT Administrator never sees customer profiles | **Done.** The server refuses every customer route, AI customer route and WhatsApp route to IT (tested). The IT menu has no customer screen. |
| 5 | No secrets in the repo or chat | **Done.** `GEMINI_API_KEY` and the `KAPSO_*` keys are read from the environment only. Tests use mocks; test numbers are built at run time. |
| 6 | Memory safety on Render | **Done.** DuckDB uses 1 thread and a 300 MB limit by default, with spill to disk. Demo-bank ingest peaked at about 300 MB and build at about 410 MB. The Node server reads engine outputs, not full tables. |
| 7 | Synthetic demo data; real branch names | **Done.** The demo bank (seed 20261204) has synthetic customers, officers and complaints across six real the historical bank branch names. **Check**: the branch list is marked "verify" until the products file is saved (see your tasks below). |
| 8 | Honest money and time-to-churn labels | **Done.** Revenue always reads "Estimated fee revenue; excludes interest, balances and float." Time to churn reads "Of customers like this one, X% were still silent 90 days later", with "a group rate, not a prediction for this person." |
| 9 | Earlier findings kept | **Done.** The engine's decision rules are unchanged: overdue ratio before recency, currency correction, inactivity treated as absorbing. No per-customer probability is shown anywhere. |
| 10 | Full tests at the end | **Done** (table above). |

## What was built

- **Run 1, data and engine**
  - One set of definitions: dormancy by account type, tariffs, tiers and alert stages.
  - Monthly churn into dormancy, with sparse months detected and hidden by default.
  - Estimated fee revenue from an editable tariff table, revenue at risk and revenue lost, value tiers,
    alerts and time to churn.
  - The synthetic demo bank, and memory limits for the engine.
- **Run 2, roles and screens**
  - Four roles, each with its own home, menu and portfolio limit.
  - The customer profile page.
  - IT Settings (thresholds, tariffs, ZiG rate) and Users with portfolio editing.
  - the historical bank branding and the phone layout.
- **Run 3, reports and AI**
  - Three reports with a picker, CSV and PDF.
  - Campaign lists that reach Relationship Managers as leads.
  - Ask SIGNAL for managers, answered from report figures.
  - The "unusual for them" explanation.
  - AI on the profile, with the portfolio limit on every AI customer route.
- **Run 4, WhatsApp and polish**
  - A two-way WhatsApp thread, simulator by default, with Kapso live mode and a signed webhook.
  - The plain-language pass and the one-command local demo.

## Open risks

1. **Kapso details not confirmed.** docs.kapso.ai was blocked from the build environment. The message
   format, the signature format and the status event names follow the plan and Meta's Cloud API, and are
   marked "verify" (`docs/WHATSAPP.md`). Use the simulator for the presentation unless live mode has been
   tested end to end.
2. **Live Gemini not checked from here.** All AI is tested with a mocked client, and the key in Render was
   not usable from this sandbox. Run one case note and one Ask SIGNAL question on Render before presenting.
3. **The historical bank extract is truncated.** It has exactly 1,048,575 rows (the Excel limit), and before October
   2025 there is about one row per customer per month. Trends start at the first full month (November 2025);
   earlier months are hidden by default.
4. **Fee rows in the historical bank data are implausible.** SERVICE FEE rows average about US$1,005, so actual fees
   are shown with a warning, and estimated revenue comes from the tariff table.
5. **Some tariffs are assumptions.** Three tariff amounts are assumptions and one (the ZiG ledger fee) is
   missing. Settings marks them, and they need checking against the tariff guide.
6. **No account type in the historical bank data.** Everyone gets the 90-day default threshold; the per-type
   thresholds apply on the demo bank.
7. **Settings apply at the next build.** Edits apply when a dataset is next built: uploaded datasets on
   their next upload or rebuild, and bundled datasets at the next `python -m engine build`.
8. **Shona and Ndebele drafts are machine translations.** They are labelled as such and need a fluent
   speaker's check before use.

## Your tasks (only you can do these)

1. **Save `docs/historical-bank_products.txt`** (the v2 products and branch list). Then confirm the six branch names
   and the tariff amounts marked "assumption" or "amount missing" in IT → Settings.
2. **Render plan.** You said Render is now on Standard 2 GB; nothing more is needed.
3. **Gemini on Render.** Make sure there is a single `SIGNAL_AI_ENABLED` row with the lowercase value
   `true`, and that `GEMINI_API_KEY` is set. Redeploy, then try a case note and an Ask SIGNAL question.
4. **Kapso (only if you want live WhatsApp)**, following the steps in `docs/WHATSAPP.md`:
   - set `KAPSO_API_KEY`, `KAPSO_PHONE_NUMBER_ID` and `KAPSO_WEBHOOK_SECRET`;
   - create the webhook at `https://<your Render service>/api/v1/whatsapp/webhook`;
   - get the two templates approved;
   - set `WHATSAPP_ALLOWLIST` to your phone, then `WHATSAPP_MODE=live`.

   Otherwise leave `WHATSAPP_MODE=simulator`.
5. **Network for future sessions (optional).** If a later session should read Kapso's docs, add
   `docs.kapso.ai` to the network allow-list of the "signal-customer-intelligence" cloud environment.
6. **Check the tariff PDF and branch list** against what Settings shows.
7. **Merge when ready.** Review the branch and say "ship to main" when you want it merged.

## Check by eye before the presentation

- Sign in as each demo user on a laptop and a phone; open a customer as the RM and as the BM.
- Run the WhatsApp rehearsal once, as `rm.demo`, on a demo-bank customer.
- As `viewer.demo`, create a campaign, then confirm it appears as leads for `rm.demo`.
- Print one report to PDF from Chrome.
- With AI on, ask "How much fee revenue is at risk in Harare Main?" and compare the answer with the
  Revenue report for that branch.
