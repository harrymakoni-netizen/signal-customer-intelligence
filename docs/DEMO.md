# SIGNAL demo script (8 minutes, 20 November)

**Setup before the session.** Run `npm run demo` (or `docker compose up`, see docs/DEPLOY.md). The first run prints
the passwords of `rm.demo`, `supervisor.demo` and `viewer.demo` once in the terminal. Create a second supervisor for
the four-eyes steps (`npm run user:add -- --username supervisor2.demo --role supervisor --generate`). Open
http://localhost:3000 in one window and a private window for the supervisors. For the upload step, keep a small CSV
pair ready (for example the first 20,000 rows of the synthetic_alt ledger plus its accounts file); never upload
BancABC data to a shared machine.

Everything shown comes from the engine outputs through API v1, and customer IDs are pseudonyms.

| # | Time | Click path | Say (one sentence) |
|---|---|---|---|
| 1 | 0:00 | Login → `rm.demo` | "Staff sign in with their own account; every decision is recorded under that identity, with roles checked on the server." |
| 2 | 0:20 | Tab 01 Currency audit → K = 500 | "Ranking in native amounts mixes currencies: converting to USD replaces 79% of the top 500, so the value ranking uses USD." |
| 3 | 0:45 | Tab 02 → Validation summary, rows 1–2 | "Customers who go quiet never return in this extract (0 of 30,404), so recency sets the risk band. For recently active customers, the simple overdue-ratio rule beats recency on all three dates (test 0.449 → 0.609; found after the main test), but our pre-registered fitted model did not carry over to later dates — so SIGNAL uses the transparent rule as an early-warning flag, not a fitted score." |
| 4 | 1:25 | Tab 03 → Demo path → the Help customer → drawer | "Every recommendation shows its rule trace, a restriction caution where it applies, and 'what would change this decision', computed exactly from the rules." |
| 5 | 1:50 | Demo path → Service first | "A product gap exists, but KYC fails, so the action is to fix that first; the drawer says it becomes Sell if KYC is verified." |
| 6 | 2:10 | Demo path → Sell → Propose Sell; private window `supervisor.demo` → Decision log → Approve Sell with a reason | "An RM can only propose a Sell; a different supervisor approves it, and both steps go into the append-only audit trail." |
| 7 | 2:45 | RM window → Demo path → Investigate | "Investigate is a data-control check, not a prediction: 3,074 restricted accounts still transact, and each restriction should be verified." |
| 8 | 3:00 | Tab 03 → Weekly plan | "Capacity turns the list into this week's plan: 25 reviews per branch, filled in priority order, with the Help cases that fall below the line shown openly." |
| 9 | 3:25 | Supervisor window → Tab 03 → Threshold sandbox → Help gap 3 → Run → Propose | "Supervisors can try thresholds safely: raising the Help gap to 3 drops Help from 5,963 to 5,401; a change needs another supervisor's approval and never touches the live configuration." |
| 10 | 4:00 | Tab 03 → Pilot → Start pilot → Run historical replay | "A pilot holds out a random 20% (seeded and audited) who keep normal service; the historical replay shows a difference of about zero, because no intervention took place — it is a mechanics demonstration, and we never invent uplift." |
| 11 | 4:40 | Tab 04 Management → Consistency review | "Executives see the portfolio by branch, segment, currency and province, cells under ten suppressed, plus a consistency review that flags groups for review — never personal attributes, which are not in the pipeline." |
| 12 | 5:15 | Header → Data intake → Modules and Monitoring | "On this extract most future modules are honestly OFF, with the exact data they need, and monitoring flags material drift between scoring dates." |
| 13 | 5:45 | Dataset → `synthetic_rich` → Data intake, then Tab 03 → Win-back | "On our engineering-test dataset every module switches on — win-back, onboarding, recurring payments, fees, balances — which proves the modules work, not that they predict." |
| 14 | 6:20 | Supervisor → Upload dataset → upload the small CSV pair → map → codes → validate → build → open | "A bank brings its own file: SIGNAL suggests the mapping, drops unmapped columns, pseudonymises IDs, deletes the raw file, validates and builds — with no code changes and nothing leaving the machine." |
| 15 | 7:35 | Back to `bancabc_2026` → close | "One container, staff login with four-eyes control, pre-registered validation, and honest labels: ready for a pilot inside the bank's network." |

**Pinned customers.** The Demo path panel chooses customers by a documented, deterministic rule, not by hand: the
top-ranked customer (USD order) for each action (for Help, the top-ranked one with the restriction caution), the
top-ranked early-warning flag, and the top-ranked Insufficient-evidence customer whose action is Wait (abstention)
at 2025-11-15.

**Timing tips.** Step 14's build of a 20,000-row fixture takes about a minute: start it, then narrate the steps
while it runs. If time is short, skip step 13.

**After the demo.** Stop any pilot you started, and change or deactivate the demo accounts (docs/SECURITY.md).
