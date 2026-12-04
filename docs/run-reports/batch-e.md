# Batch, Part E: reports

| # | Item | Result |
|---|------|--------|
| 17 | Weekly or monthly choice in the report picker | Done. The picker has a Period choice (shown for the High-risk report): weekly = reaching the dormancy threshold within 7 days of the as-of date, monthly = within 30 days. The list is built at request time from `alerts.json`; no new engine output, and the trend stays monthly. |
| 18 | One-click high-risk PDF | Done as a button on the Reports page ("High-risk PDF"): it opens the High-risk report for the chosen period and the browser's print window, where you choose Save as PDF (the same route the other reports use; the menu and buttons are hidden in print). Relationship and Branch Managers get customer rows (their own portfolio or branch, soonest first, up to 300); Marketing Head and Head Office get totals only (counts to the nearest 5, groups under 10 shown as <10, dollars to the nearest 1,000). CSV also works. "High-risk" is defined on the screen: At risk stage and reaching the threshold within the period. |
| 19 | Sample report | Done: `SIGNAL_sample_high_risk_report.pdf` (4 pages), printed from the running app: page 1 is the Marketing Head's totals-only monthly report on the historical bank data; pages 2 to 4 are a Branch Manager's Harare Main list on the demo bank (synthetic names, with the "Demo mode: synthetic customers" bar). It is not committed to git because the first page holds the historical bank-derived figures; it is handed over with this report. |

Tests: src/test/highrisk.test.ts (weekly inside monthly, soonest first, scope, totals-only rounding with no customer, CSV, bad period, IT refused). Full suite: vitest 373, lint, tsc and build clean.

Also found and fixed while testing: a Branch or Relationship Manager with no portfolio set was treated as an aggregate viewer by the report code (counts rounded, no rows). Staff are now identified by role, so they get customer rows (all customers) when no portfolio is set.
