# SIGNAL demo script (7 minutes, 20 November)

Setup before the session: `npm run demo` (or `docker compose up`, see docs/DEPLOY.md). The first run prints
the passwords of `rm.demo`, `supervisor.demo` and `viewer.demo` once in the terminal; keep them at hand. Open
http://localhost:3000 in one window, and a private window for the supervisor.

Everything shown comes from the engine outputs through API v1; customer IDs are pseudonyms.

| # | Time | Click path | Say (one sentence) |
|---|---|---|---|
| 1 | 0:00 | Login page → `rm.demo` → Sign in | "Staff sign in with their own account; every decision is recorded under that identity and the role is checked on the server." |
| 2 | 0:30 | Tab 01 Currency audit → K = 500 | "Ranking customers in native amounts mixes currencies: converting to USD replaces 79% of the top 500, so the value ranking uses USD." |
| 3 | 1:15 | Tab 02 Rhythm & risk → Validation summary (top) | "We pre-registered our tests: personal timing does not replace recency for the whole book, and in this extract customers who go quiet never return — 0 of 30,404 — so recency sets the risk band." |
| 4 | 1:45 | Validation summary row 2, then the Validation panel | "For recently active customers the simple overdue-ratio rule beats recency on all three dates (0.449 to 0.609 on test), but our pre-registered fitted model did not carry over, so SIGNAL uses the transparent rule as an early-warning flag, not a fitted score — and with the calibration gate failed, it shows risk bands, not probabilities." |
| 5 | 2:15 | Tab 03 Next actions → Demo path → the pinned Help customer | "Help comes with its reason and full gate trace; this one is a restricted account, so the drawer adds a caution: check the restriction's scope before contact." |
| 6 | 2:45 | Demo path → the Service first customer | "Here a product gap exists, but KYC or account status fails, so the action is to resolve that first — never an offer." |
| 7 | 3:05 | Demo path → the Sell customer → Propose Sell → Send proposal | "An RM can only propose a Sell; the Approve button explains why it is disabled: supervisor approval required." |
| 8 | 3:30 | Private window → `supervisor.demo` → Tab 03 → Decision log → the pid → Approve Sell with a reason | "A different supervisor approves it — the proposer can never approve their own — and both steps land in the append-only audit trail." |
| 9 | 4:00 | Header → Audit log (supervisor) | "Every sign-in, decision, proposal and approval is here, with hashed IPs, exportable as CSV." |
| 10 | 4:20 | Back to the RM window → Demo path → the Investigate customer | "Investigate is a data-control check, not a prediction: a restricted account that still transacts — 3,074 of them — should have its restriction verified." |
| 11 | 4:45 | Demo path → the Insufficient-evidence customer (2025-11-15) | "When there are too few events we abstain and say so, instead of calling the customer low risk." |
| 12 | 5:10 | Supervisor window → Tab 04 Management | "Executives see the portfolio by branch, segment, currency and province — transaction activity, not profit — with every cell under ten customers suppressed." |
| 13 | 5:50 | Header Dataset → `synthetic_alt` → Data intake | "Same code, a differently shaped bank file: the yaml maps the columns, the validation report flags an unknown code, and Sell switches itself off because there is no product data — labelled as an engineering test, not evidence." |
| 14 | 6:40 | Back to `bancabc_2026` → close | "One container, login and four-eyes control, pre-registered validation, and honest labels: ready for a pilot inside the bank's network." |

Pinned customers (Demo path panel) are chosen by a documented, deterministic rule, not by hand: the top-ranked
customer (USD order) for each action — for Help, the top-ranked one with the restriction caution — plus the
top-ranked early-warning flag and the top-ranked Insufficient-evidence customer whose action is Wait (abstention) at 2025-11-15.

Not in this build (the pack's later stages, deferred): the weekly plan (J1), pilot setup (J2), the drawer
counterfactual (J3), the sandbox what-if (J4), the Modules view (I) and the upload wizard (D2). Skip those
steps; the script above fits in 7 minutes without them.

After the demo: change or deactivate the demo accounts (docs/SECURITY.md).
