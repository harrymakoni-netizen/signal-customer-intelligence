# SIGNAL demo script (8 minutes, 20 November)

This archived run used the historical bank extract, which has been removed from the deployable data. Use the [Econet demo script](DEMO_SCRIPT.md) for the synthetic wallet.

**Setup before the session.**
- Run `npm run demo` (or `docker compose up`, see docs/DEPLOY.md). The first run prints the passwords of
  `rm.demo`, `supervisor.demo` and `viewer.demo` once in the terminal.
- Create a second supervisor for the four-eyes steps:
  `npm run user:add -- --username supervisor2.demo --role supervisor --generate`
- AI (Gemini) is switched off by default, so the AI steps (5, 6, 8, 13's briefing, 14) are skipped: the panels
  are hidden. Turn it on only with the bank's authorisation (docs/AI.md); then those steps apply as written.
- Open http://localhost:3000 in one window, and a private window for the supervisors.
- For the upload step, keep a small CSV pair ready, for example the first 20,000 rows of the synthetic_alt
  ledger plus its accounts file. Never upload the historical bank data to a shared machine.

Everything shown comes from the engine outputs through API v1, and customer IDs are pseudonyms. The AI explains,
drafts and answers; it never decides.

| # | Time | Click path | Say (one sentence) |
|---|---|---|---|
| 1 | 0:00 | Login → `rm.demo` (an RM lands on this week's plan; supervisors on the worklist, viewers on Management) | "Staff sign in with their own account; every decision and every AI call is recorded under that identity." |
| 2 | 0:15 | Tab 01 Currency audit → K = 500 | "Ranking in native amounts mixes currencies: converting to USD replaces 79% of the top 500, so the value ranking uses USD." |
| 3 | 0:35 | Tab 02 → Validation summary, rows 1–2 | "What works in our AI first. XGBoost reaches a validation PR-AUC of 0.999 (0.979 test), but recency alone nearly decides the outcome in this extract: customers who go quiet never return (0 of 30,404). For recently active customers, the simple overdue-ratio rule beats recency on all three dates (test 0.449 → 0.609). That was model selection: we compared a fitted model with the simpler signal on future dates, the simpler signal carried over, so SIGNAL uses it." |
| 4 | 1:15 | Tab 03 → Demo path (click to expand) → the Help customer → drawer | "Every recommendation shows its rule trace, a restriction caution where it applies, and 'what would change this decision', computed exactly from the rules." |
| 5 | 1:35 | Drawer → AI explanation → Write case note | "Gemini writes the case note from the decision facts only; every number is checked against those facts automatically, hence 'Facts verified', and it never changes the action." |
| 6 | 2:00 | Drawer → Record a decision → Outreach draft → Shona → Draft message → edit → Copy → Save decision | "The RM gets a respectful draft in Shona to edit and send themselves. It is labelled as a machine translation, it is filtered for scores and internal words, SIGNAL never sends it, and the edited text is saved with the decision." |
| 7 | 2:35 | Demo path → Sell → Propose Sell; private window `supervisor.demo` → Decision log → Approve with a reason | "An RM can only propose a Sell; a different supervisor approves it, and both steps go into the append-only audit trail." |
| 8 | 3:05 | RM window → Worklist → Ask SIGNAL: "Restricted accounts still transacting this month" | "Ask SIGNAL turns plain English into worklist filters with Gemini function calling. It can only call one query, it shows exactly how it read the question so you can edit it, and it never answers from its own knowledge: here, 3,074 restricted accounts still transact." |
| 9 | 3:40 | Tab 03 → Weekly plan | "Capacity turns the list into this week's plan: 25 reviews per branch, filled in priority order, with the Help cases below the line shown openly." |
| 10 | 4:00 | Supervisor window → Threshold sandbox → Help gap 3 → Run → Propose | "Supervisors can try thresholds safely: raising the Help gap to 3 drops Help from 5,963 to 5,401; a change needs another supervisor's approval." |
| 11 | 4:30 | Tab 03 → Pilot → Start pilot → Run historical replay | "A pilot holds out a random 20% who keep normal service; the replay difference is about zero because no intervention took place. It demonstrates the mechanics, and we never invent uplift." |
| 12 | 5:00 | Tab 04 Management → Behavioural segments | "Machine learning in the engine: k-means picks three behavioural segments by silhouette score (stability 0.90 between dates), and Gemini names them from the centroid statistics only. It is descriptive, not a prediction." |
| 13 | 5:30 | Tab 04 → Generate weekly briefing → Consistency review | "The executive briefing is written from the suppressed aggregates only, numbers checked; the consistency review flags groups for review, never personal attributes." |
| 14 | 6:05 | Tab 04 → AI quality | "And the AI is measured: 40 fixed pseudonymised cases and 20 questions give the grounding pass rate, banned-content violations, fallback rate, latency and exact-match. If it has not been run, the panel says 'not run'; we never estimate it." |
| 15 | 6:30 | Sidebar → 05 Data unlocks → summary strip → one blocked card (Recurring-payment monitor, with its stamped preview) → "Data request to the historical bank" | "Four modules need data beyond the core extract; win-back already has its own list under Next actions. On this extract none of the four is on: two need a new field; balances are in the extract but don't reconcile with the transactions (1 of 950,100), so that module stays off; and one needs more recent data. This preview, from our engineering-test data, shows what a module produces, not that it performs. And this is the one-page data request that switches them on, with no customer data in it." |
| 16 | 7:10 | Supervisor → Upload dataset → small CSV pair → map → validate → build (start it, narrate while it runs) | "A bank brings its own file: SIGNAL suggests the mapping, pseudonymises IDs, deletes the raw file, validates and builds, with no code changes." |
| 17 | 7:40 | Back to the historical bank extract → close | "Rules decide, models are selected on future dates, Gemini explains with every number checked, and everything is audited: ready for a pilot inside the bank's network." |

**Pinned customers.** The Demo path panel chooses customers by a documented, deterministic rule, not by hand:
- the top-ranked customer (USD order) for each action; for Help, the top-ranked one with the restriction
  caution;
- the top-ranked early-warning flag;
- the top-ranked Insufficient-evidence customer whose action is Wait (abstention) at 2025-11-15.

**Timing tips.**
- Step 16's build of a 20,000-row fixture takes about a minute: start it, then narrate while it runs.
- If time is short, keep step 15 and shorten step 16 to starting the build. If Gemini is slow, the templates appear (labelled). Say so and carry on.

**After the demo.** Stop any pilot you started, and change or deactivate the demo accounts (docs/SECURITY.md).
