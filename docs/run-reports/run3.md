# Run 3: reports and AI

Branch `claude/practical-cori-z6h2we`. Tests at the end of the run: vitest 303 passed (7 skipped, 14 new
in `src/test/run3.test.ts`), pytest 251 passed, `npx tsc --noEmit` clean, lint 0 errors, `npm run build`
passes. Browser check: a Marketing campaign reached a Relationship Manager's home as leads, and all three
reports with CSV export were checked at 1440 px and 390 px with no horizontal scroll.

## Done

- **Three reports** (`src/server/reports.ts`, the Reports screen for Marketing Head, Branch Manager and
  Relationship Manager):
  - **Dormancy trend**: monthly churn into dormancy, people who came back, and the share dormant. It starts
    after the sparse months by default.
  - **Revenue at risk and lost**, by branch, or by segment when a branch is chosen.
  - **Worklist summary**: customers to contact by action and early warnings, by branch or segment.
  - **Picker**: segment, branch, currency and period (from and to months for the trend). The scoring date
    is the header date.
  - **Export**: CSV (title, notes and source lines, safe against spreadsheet formulas) and PDF (the print
    view hides the menu; choose "Save as PDF").
  - **Privacy**: for the Marketing Head, counts are rounded to 5, groups under 10 show as "<10", and US
    dollars are rounded to 1,000. Branch and Relationship Managers see their own customers, with exact
    worklist counts.
- **Campaign lists** (`src/server/campaigns.ts`):
  - The Marketing Head picks criteria (segment, branch, value tier, alert stage), names the campaign and
    sends it.
  - The Marketing Head only ever sees a rounded count.
  - Relationship and Branch Managers see the matching customers in their own portfolio as "Campaign leads"
    on their home screen. The campaign name also appears as a badge on their ranked list.
  - Creating or closing a campaign is audited. Nobody is contacted automatically.
- **Gemini** (model `gemini-3.8-flash`, switch `SIGNAL_AI_ENABLED`, key `GEMINI_API_KEY` from the
  environment only):
  - Case notes and outreach drafts in English, Shona and Ndebele now sit on the customer profile. They are
    labelled, editable, and copied by staff; SIGNAL never sends.
  - New: the "unusual for them" explanation on the profile. It must pass a grounding check and a no-jargon
    check; otherwise the plain template is used.
  - The portfolio briefing and segment names are unchanged.
  - Case notes, outreach drafts, the unusual explanation and the existing worklist Ask now refuse a
    customer outside the user's portfolio (403).
  - With AI off, every AI panel is hidden and the rest works as before.
- **Ask SIGNAL for managers** (Marketing overview and Branch overview):
  - Gemini picks one report function (dormancy trend, revenue at risk, worklist summary) and its filters,
    using only values from the dataset's own lists.
  - SIGNAL runs the report and writes the answer from its figures, then shows the report table under the
    answer.
  - The Marketing Head and the IT Administrator get totals only: questions about individual customers are
    refused and audited (`ai_refused`).
  - A Branch Manager's revenue and worklist answers cover their branch.
- **The AI quality panel** is now on the IT Administrator's Settings screen only, matching the server rule.
- Docs: `docs/API.md` (all Run 1 to 3 routes) and `docs/AI.md` (new features and rules).

## Partly done

- **Currency** filters the dormancy trend only. Revenue and worklist reports are in US dollars across
  currencies, because the engine has no per-customer currency there. The report says so when a currency
  is chosen.
- **The dormancy trend shows one group at a time** (segment, currency or branch). The engine stores
  one-way breakdowns only, and the report notes which group it shows.
- **PDF** uses the browser's print-to-PDF, not a server-generated file.
- **Ask SIGNAL for managers** needs the AI switch on, like every AI feature. With AI off, the Reports
  screen gives the same figures.
- **Live Gemini is not checked from this sandbox.** The key in Render belongs to the deployment; every AI
  test here uses a mocked client.

## Check by eye

- With `SIGNAL_AI_ENABLED=true` on Render:
  - Ask "How much fee revenue is at risk in Harare Main?" as the Marketing Head, and compare the answer
    with Reports → Revenue at risk and lost → Branch: Harare Main.
  - Ask "List the top customers in Gweru" as the Marketing Head, and confirm it is refused.
- Have a fluent speaker read one Shona and one Ndebele draft before the demo.
- Print a report to PDF from Chrome and confirm the menu is hidden.
