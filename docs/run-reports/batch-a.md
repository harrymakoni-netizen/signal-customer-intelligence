# Batch, Part A: quick items

| # | Item | Result |
|---|------|--------|
| 1 | One search box + filters | Done. The worklist search (`q`) now matches ID, name, branch, segment, product (held or suggested), what to do (for example "check in") and the alert stage. Filters on the list: tier, stage, segment, branch, product held. `product` and `stage` are new API filters (src/server/api-v1.ts). The report options now also list products. |
| 2 | Previous / Next on the profile | Done. The list a profile was opened from is kept in view state (`profileList`); the profile shows Previous customer, Next customer and "N of M in your list". Profiles opened from the bell or scenarios have no list, so the buttons are hidden. |
| 3 | Role names in one list | Done. `src/lib/signal/role-names.ts` is the only place role names are written; screens, the WhatsApp bot menu and the demo account names read from it. Some on-screen sentences still say "Relationship Manager" in plain prose (see final report). |
| 4 | Trend chart defaults to last 7 months | Done, with a "Last 7 / 12 months / All months" control. The headline still compares the latest month with three months earlier. |
| 5 | Demo role switch and demo bank label | Already done: "View as" in the top bar for demo accounts, the historical bank data is the default, one dropdown switches to the demo bank. New: a "Demo mode: synthetic customers" bar shows whenever the demo bank is on. |

Tests: new search/filter test in src/test/scope.test.ts. Also fixed a test that had started failing because it used a fixed calendar date (src/test/wa-bot.test.ts now uses the real clock as its start).
