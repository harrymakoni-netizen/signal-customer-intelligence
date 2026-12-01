# Ask SIGNAL: more questions it can answer

**Problem.** Ask SIGNAL could only call three reports (dormancy trend, revenue at risk, worklist), so every other question
got the same three topics back.

**Change.**
- Three more reports can be called: **high-risk customers** (weekly or monthly), **products that fit** (the offers file,
  optionally one product), and **alert stages** (Early warning, At risk, Dormant). Each uses the same rules as its report
  screen: managers get their own customers, Marketing Head and Head Office get totals only with the usual rounding.
- Keyword fallback routes the new questions too (for example "high-risk", "which products fit", "early warning").
- Example questions per role now show the new topics.
- Greeting help text lists the new topics.

**Bug found and fixed.** The worklist keyword "to do" matched inside "into dormancy", so "churn into dormancy" questions
were sent to the worklist. Keywords now use word boundaries.

**Bug found and fixed.** A manager's high-risk answer read "NaN high-risk customers", because the manager's version of the
report stored no total. The total is now stored.

**Tests.** src/test/ask-reports-new.test.ts (routing, answers per role, totals only for Marketing and Head Office, the
product answer matches the offers file, IT gets no customer rows). src/test/run3.test.ts example text updated.
Full suite: vitest 379 passed, pytest 296 passed, tsc, lint and build clean.

**Checked in a browser on the production build (demo bank, Relationship Manager):**
- "How many of my customers are high-risk this month?" → 24 high-risk customers (own portfolio, monthly).
- "Which products fit the most customers?" → Fixed Deposit 182, Savings Account 121, Call Deposit 79.
- "How many customers are in early warning?" → Early warning 49, At risk 30, Dormant 7.
- "hello" → greeting with examples.

**Not done.** Revenue-at-stake for products is not in the assistant's answer; it is on the Products screen. Weekly
figures use the same monthly engine data, so "this week" is the next seven days from the scoring date, not calendar weeks.
