# SIGNAL build: progress log

This is an archived record of earlier work. Its historical bank figures describe a removed dataset. Current wallet demonstration figures come from the generated synthetic preset.

Platform v2 (SIGNAL_platform_v2_prompts.md) runs on branch `feat/platform-v2`, after the engine build
(Stages 0–7, merged in PR #2).

Run: unattended, Stages 1 → 7 of `SIGNAL_engine_prompts.md` (the prompt pack), on branch
`feat/engine`. Gate per stage = all tests and regression targets pass. Never push to main.

If context resets: re-read this file and the prompt pack, then resume after the last
stage marked **done**. Data lives in `data/raw/` (gitignored); if it is missing, stop.

## Stage 0: setup — done (6ea297e)
- 1,048,575 rows, 50,000 customers, columns match, max USD diff 0.0063588.
- Finding: fee code is `SERVICE FEE` (space). All rows `Completed`.

## Stage 0.5: dataset adapter — done (1488e99)
- Canonical schema, the historical dataset mapping, ingest + validation + capabilities + dates.
- Validation: passed, 0 unknown codes; activity 873,812, bank-initiated 174,763.
- synthetic_alt (engineering test only): ingests with no code changes; ADJ reported unknown; Sell off.
- Approved: dataset codes in yaml value_maps; config.yaml holds portable thresholds only.

## Stage 1: feature store — done (f0ba8fa)
| Target | Expected | Actual |
|---|---|---|
| dq max USD diff | ≤0.01 (~0.0064) | 0.0063588 |
| audit customers / top-500 / top-20 | 6,513 / 105 / 5 | 6,513 / 105 / 5 |
| 2026-08-01 eligible, all Adequate, prevalence | 19,596, yes, 0.5054±0.0005 | 19,596, yes, 0.50536 |
| 2026-08-01 reactivation; eligible+reactivation | 30,404; 50,000 | 30,404; 50,000 |
| 2026-05-02 eligible = evaluated, prevalence | 29,645, 0.3354 | 29,645, 0.3354 |
| 2026-01-31 eligible / evaluated, prevalence | 39,668 / 39,660, 0.2502 | 39,668 / 39,660, 0.2502 |
| gap stats iqr=0 / iqr<¼med | ~23% / ~45% | 23.276% / 45.184% |
| 2025-11-15 eligible / Insufficient | 40,950 / 29,580 (72.2%) | 40,950 / 29,580 (72.2%) |
- Extra: every feature matches outputs/snapshot_*.csv per customer on all 4 dates; audit ranks match outputs/audit_rankings.csv; truncation leakage test passes.
- Tests: pytest 47 passed.
- Decisions: added value_maps.audit_types (codes not in engine code); cache path data/cache/<dataset>/; end of day = 23:59:59.999999; tier_segment is current-only (ranks within segment).
- Not verifiable against published data: consistency, top_share (no published reference).

## Stage 2: decision engine — done (afc707b)
| Target (as_of 2026-08-01) | Expected | Actual |
|---|---|---|
| Help | 5,963 | 5,963 |
| Service first | 1,503 | 1,503 |
| Sell (Credit Card / Digital Banking) | 477 (310 / 167) | 477 (310 / 167) |
| Investigate | 0 | 0 (no rule defined) |
| Wait | 11,653 | 11,653 |
| Total | 19,596 | 19,596 |
- Known-answer fixture (T-0001…): all paths, gate trace complete, early-warning boundaries. Decision leakage test: byte-identical with rows after D deleted.
- Early warning flags 513 customers (flag only; does not change the action).
- Tests: pytest 67 passed.
- Decisions: risk-band names and which bands trigger Help/Sell moved to config.yaml (help_risk_bands, sell_risk_bands) so engine code holds no band literals; KYC/status data missing → no offer (Wait, reason says why); risk rating missing → credit products skipped; Service first labelled experimental (product_gap_rule) since it comes from the Sell-candidate path; a gate with missing input is recorded as passed=None ("not assessable").

## Stage 3: evaluation — done (4621572)
| Target (test date 2026-08-01) | Expected | Actual |
|---|---|---|
| Full cohort recency PR-AUC | 0.916 | 0.916 |
| 30-day window n / recency / overdue | 13,012 / 0.449 / 0.609 | 13,012 / 0.449 / 0.609 |
| 14-day window recency / overdue | 0.167 / 0.305 | 0.167 / 0.305 |
| Overdue beats recency, all date × window cells | 15 of 15 | 15 of 15 |
- Bootstrap (500, seed 42, test date): overdue − recency at ≤30 days mean +0.159, 95% CI [+0.151, +0.168]; positive in every window.
- `python -m engine evaluate --dataset X` built (open item #10 closed); writes data/out/<dataset>/eval.json and prints whether the early-warning result holds.
- Tests: pytest 74 passed.
- Decisions: cohort = eligible and evidence not Insufficient (matches the published evaluated cohort); bootstrap run for every window (the pack names no window); "holds" = overdue beats recency in all cells AND the ≤30-day bootstrap CI is above 0; seed via numpy default_rng(42); eval.json under data/out/<dataset>/ (per dataset).

## Stage 4: build command / data contract — done (e2350e1)
| Target | Expected | Actual |
|---|---|---|
| Engine worklist rows (as_of 2026-08-01) | 19,596 | 19,596 |
| Action counts in worklist / summary / src/data | 5,963 / 1,503 / 477 / 0 / 11,653 | same in all three |
| All output ids match ^C-\d{5}$, no personal fields | yes | privacy check passed (537 files) |
| Tab 1 / Tab 2 data files unchanged | yes | audit, audit_rankings, evaluation, snapshots, transactions byte-identical |
- `python -m engine build --as-of 2026-08-01 --out outputs/engine`: worklist.json (24 MB, full gates), 534 customer/{pid}.json (top 300 by each ordering + 50 Insufficient at the evidence-demo date + 4 named examples), summary.json, schema.json.
- scripts/build_data.py now reads outputs/engine/worklist.json (not worklist_test.csv); compact columns only go to the browser bundle (gates stay server-side for the Stage 5 API).
- Vitest checks changed (expected values genuinely changed): (1) "same rows, actions, reasons and both orderings" now compares against outputs/engine/worklist.json instead of worklist_test.csv; (2) "action chips…" expects Help 5,963 · Service first 1,503 · Sell 477 · Investigate 0 · Wait 11,653; (3) NEW "the action counts sum to 19,596". All other 18 checks untouched.
- Minimal frontend compatibility (full UI is Stage 6): "Service first" added to ActionKind, meta.actionKinds (order Help, Service first, Sell, Investigate, Wait) and the icon map, so Tab 3 renders the new action.
- Tests: pytest 78, vitest 21, tsc clean, npm run build OK.
- Decisions: output folder outputs/engine/ (inside the folder build_data.py reads; outputs/summary.json would otherwise be overwritten); outputs/engine committed like the rest of outputs/ (pseudonymised, needed at build time because Vercel does not run Python); the "50 Insufficient customers" come from the evidence-demo date (0 are Insufficient at the test date) and their files carry an evidence_demo_decision; activity_types listed in summary.json so the UI can classify timeline types without hardcoding codes; n_total, span, province and inactive_90 for the browser bundle come from outputs/snapshot_test.csv (Stage 1 proved the engine's features equal it per customer); named examples C-06389, C-47902, C-09811, C-00001 (featured, abstention and the two journey examples already used).

## Stage 5: API and decision log — done (8cec55f)
- Server routes inside the TanStack Start app (one deployable app): GET /api/worklist (action, risk_band, segment, early_warning, order usd|raw, page, size), GET /api/customer/:pid (404 outside the exported set), GET /api/summary, POST /api/decisions, GET /api/decisions, GET /api/decisions/export.csv. All inputs validated with zod; unknown pids rejected; reason ≤500 chars and required for reject/defer.
- Decision store interface: SQLite at data/decisions.db (gitignored) locally; in-memory (summary reports decision_store="memory" for the UI's demo-mode banner) on Vercel or when SQLite is unavailable. No cloud database.
- HTTP smoke test (node-server build): counts 5,963/1,503/477/0/11,653; Sell filter 477; unknown pid 404; reject without reason 400; decision persisted across a server restart and appears in the CSV.
- The 24 MB engine worklist is server-only (verified absent from the client bundle).
- Tests: vitest 32 (21 previous + 11 API/store), pytest 78, tsc clean.
- Decisions: node:sqlite (built into Node 22) instead of better-sqlite3 — a native module would need ssr.external, which AGENTS.md forbids, and node:sqlite needs no bundling (loaded at runtime; falls back to memory where absent); POST also rejects an action_shown that differs from the current action (409) so a stale screen cannot log against the wrong recommendation; staff_name required (1–100 chars); CSV export neutralises spreadsheet formulas; store chosen by SIGNAL_DECISION_STORE, else memory when VERCEL is set, else SQLite.

## Stage 6: dashboard (Tab 3 decision screen) — done (e0b87eb)
| Target | Expected | Actual (browser, node-server build) |
|---|---|---|
| Chips, order and labels | Help · Service first · Sell · Investigate · Wait | "Help · human-reviewed heuristic 5,963 / Service first · resolve account issue before any offer 1,503 / Sell · product-review opportunity 477 / Investigate · no rule defined yet 0 (disabled) / Wait 11,653" |
| Tab 1 caption follows K | K=20: 15 of 20, 75%; K=500: 79% | "15 of 20 (75%)…top-20"; "395 of 500 (79%)…top-500" |
| Filters | risk band, segment, early warning; USD/raw toggle | Sell filter 477 rows; early-warning filter 513; toggle switches rank_usd/rank_raw |
| Drawer | gate trace + rule_id, value profile, current-positions note, timeline, conversion evidence | all present (screenshot checked) |
| Decision panel | approve/reject/defer, reason required for reject/defer, staff name remembered, POST, history | reject without reason blocked; saved decision appears in history and Decision log; CSV link present |
| Demo-mode banner | visible when the store is in memory | visible with SIGNAL_DECISION_STORE=memory; absent with SQLite |
- Tab 3 is wired to the API (worklist, summary, decisions); Decision log is a sub-tab with filters and CSV export. Rows show reason, suggested product, early-warning badge and an "experimental" tag.
- Keyboard: rows focusable (Enter/Space opens the drawer), visible focus outlines on controls; no console errors.
- Tests: vitest 34 (adds the K-caption test and pseudonym search test), tsc clean, npm run build OK.
- Decisions: Tab 1 caption computed from the same topK overlap as the KPIs (static membershipNote removed from audit.json; no figure changed); /api/worklist gained a validated `q` pseudonym search (needed for the drawer and search box); the old browser-only decision log and its column sorting were replaced by the server log and API ordering; tier/evidence/branch filters dropped in favour of the pack's risk band / segment / early-warning set; AGENTS.md updated (decision storage rule, single source of rules, Vercel protection is ON — it previously said the site was public).

## Stage 7: verify, demo, ship — done (df4b4e9)
| Check | Result |
|---|---|
| pytest (all engine tests) | 78 passed |
| npm test (vitest) | 34 passed |
| npx tsc --noEmit | clean |
| npm run build | OK |
| Clean-machine `make all` (fresh clone of feat/engine + parquet via SIGNAL_DATA) | exit 0 in 2m48s; afterwards `git status` is empty — rebuilt outputs/engine and src/data are byte-identical to the committed ones |
| `npm run demo` | builds a Node server, serves on :3000 with the SQLite store, counts correct |
| Privacy scan (tracked files + build outputs) | 0 hits (1,287 files) |
- Added: Makefile (`make all`), `npm run demo`, `npm run engine`, docs/REPRODUCE.md, docs/ENGINE.md, scripts/privacy_scan.py.
- Fixes found by the clean-machine run: `make node` uses bun (bun.lock) with an npm fallback, because plain `npm install` crashes on this repo's existing `overrides` without an npm lockfile; generated src/data and outputs are excluded from Prettier (a Stage 6 format run had pretty-printed src/data — content identical, now restored to the generator's exact output); the privacy scan no longer matches its own documentation examples.
- Privacy scan false positives fixed at the cause, not allowlisted broadly: decimal fractions no longer match the phone pattern; emails allowed only inside vendored library bundles (licence headers); two of my own non-pseudonym literals reworded.
- PR feat/engine -> main opened, not merged.

## Open items
- #10 `engine evaluate --dataset X`: DONE in Stage 3.
- #11 synthetic_alt end-to-end: DONE (ingest → features → decide → evaluate → build, Sell disabled).
- None blocking. See the morning report for follow-ups (Vercel demo mode is in-memory by design; Windows needs cross-env for `npm run demo`).


---

# Platform v2

## Stage A: one versioned API over one data layer — done (876e5ff)
Branch `feat/platform-v2`, created from `main` (PR #2 merge) plus the later commit removing the previous
editor integration (23b64a9), which had not been merged.

| Target | Expected | Actual |
|---|---|---|
| Test-date actions (the historical bank extract, 2026-08-01) | 5,963 / 1,503 / 477 / 0 / 11,653 | same (engine summary, API v1, UI) |
| Every Tab 1 and Tab 2 figure unchanged | identical | 45 captured views (Tab 1 at K = 20/50/100/500 incl. page 2; Tab 2 for 4 periods × 3 metric K and 3 customers, incl. timeline dot counts; Tab 3) are identical to the pre-change capture, apart from the new scope line |
| Existing vitest checks pass unchanged apart from data-source wiring | pass | all 21 pass; only their data source changed (bundled JSON → API v1 handlers) |
| Precision@K, CIs, lift, PR-AUC of the rule rankings vs metrics_table.csv | exact | exact (12/12 rows, all fields), recomputed by the engine |
| Rhythm, timelines, audit ranks vs published snapshots / CSVs | exact | exact for all 1,428 display customers on all 4 dates |

- Engine: `python -m engine build --dataset X [--as-of D]` writes `outputs/engine/<dataset>/<as_of>/`
  (worklist, summary, rhythm) and dataset-level audit, evaluation, timelines and schema, plus
  `outputs/engine/index.json`. Built for the historical bank extract at 2026-08-01 (test, default), 2026-05-02, 2026-01-31,
  2025-11-15, and for synthetic_alt (engineering test) at 2025-04-03 / 2025-07-03 / 2025-10-02.
- API v1 (zod-validated, `meta` on every response): datasets, health, summary, audit?k, evaluation,
  worklist (with tier filter), customer/{pid}. Old `/api/*` routes are thin aliases. docs/API.md written.
- UI: header dataset and scoring-date selectors; "Dataset · Scoring date · Engine vX" on every screen;
  every tab and the drawer read API v1. Old static data removed (src/data/{audit,audit_rankings,
  evaluation,snapshots,transactions,worklist}.json and scripts/build_data.py).
- Tests: pytest 91 (adds tests/test_engine_outputs.py: 13 exact-match checks, and a byte-identical
  fresh-build check), vitest 52 (adds src/test/api-v1.test.ts: contract tests for every endpoint),
  tsc clean, lint 0 errors, build OK, privacy scan 0 hits.

Fixes found while making figures identical (both make the engine more correct, not just matching):
- **Value sums.** 90-day raw/USD values were summed with DuckDB's parallel SUM, whose order is not fixed;
  differences of ~1e-11 reordered near-ties and moved one PR-AUC by 4e-8. The engine now uses Kahan
  summation in (customer, date, transaction-order) order — deterministic and identical to the published
  pipeline for all 50,000 customers on all 4 dates.
- **Determinism.** A dictionary's key order came from a Python set, so two runs could write different
  bytes (same content). Now sorted; verified byte-identical across hash seeds.

Decisions (no target affected):
- Engine version 0.2.0 (output layout changed).
- The model rows (XGBoost, logistic-regression ablation), calibration bins, Brier and Gate 1 values are
  published pipeline results; the engine carries them in evaluation.json with provenance
  ("models not re-run by the engine") rather than re-running models (Stage 3 rule).
- Worklist stored column-wise with dictionaries (gate details included): all four the historical bank dates take
  ~18 MB instead of ~24 MB for one date; the API serves ordinary row objects.
- `generated_at` lives only in index.json; it is the one time-dependent output value
  (`SOURCE_DATE_EPOCH` fixes it). REPRODUCE.md updated accordingly.
- Display customers (rhythm/timelines) use the published definition and equal the published 1,428.
- New dataset-yaml fields: `named_examples`, `published_results`; config: `precision_k`,
  `bootstrap_reps_precision`, `bootstrap_seed_precision`.
- Decisions stay on the unversioned routes for the default dataset/date until Stage B; the drawer
  explains this on other scopes.
- After a dataset switch the selected customer becomes that dataset's first named example (or first
  display customer); customer requests wait for that, so no 404s.

Deferred: `/api/v1/{dataset}/{as_of}/management` (Stage F); v1 decisions (Stage B).

## Stage B: login, roles and audit trail — done (53e8dbe)
| Target | Expected | Actual |
|---|---|---|
| Unauthenticated access to every /api/v1 data route (and aliases) | 401, except health | 401 for all 22 routes; health 200 with no data |
| Role matrix, every route × every role | as specified | 88 role checks pass (src/test/api.test.ts) |
| Four-eyes | self-approval rejected | 403 for the proposer; a second supervisor approves (200) |
| Audit table | no update/delete path | SQLite triggers abort UPDATE/DELETE; no store method or route |
| No password-like literal in tracked files | none | grep test passes |
| Every Tab 1/2/3 figure unchanged | identical | 45 captured views identical to the Stage A capture (signed in as a viewer) |
| Test-date actions | 5,963 / 1,503 / 477 / 0 / 11,653 | same (API with session, UI) |

- Server: `src/server/security/` (scrypt hashing, signed sessions with 8 h absolute / 30 min idle expiry and
  server-side revocation, double-submit CSRF, rate limit 5/min per username+IP, 10-failure 15-min lockout,
  SQLite store with users/decisions/append-only audit_events/revoked sessions, SIGNAL_USERS for serverless),
  `src/server/routes.ts` (the role guard every route file goes through), `src/server/api-auth.ts`
  (login/logout/me, v1 decisions with Sell propose → supervisor review, audit log, user admin).
- Old unversioned decision routes and `decision-store.ts` removed; decisions are now
  `/api/v1/{dataset}/{as_of}/decisions` with identity from the session (no staff-name field).
- CLI: `npm run user:add | user:list | user:demo | user:export-env` (hidden prompt, ≥12 characters, or a
  generated password printed once). `npm run demo` is now a cross-platform Node script (Windows included):
  writes a random SIGNAL_SESSION_SECRET to .env.local, creates the demo accounts on first run (passwords
  printed once), builds and starts the server with SQLite at data/signal.db.
- UI: SIGNAL-branded login page ("Authorised users only. Competition data is pseudonymised."), user menu
  (name, role, sign out), decision panel by role (viewer: read-only with the reason; Sell: "Propose Sell" with
  a disabled Approve titled "Supervisor approval required"; supervisors review other people's proposals with a
  required reason), Decision log shows status and reviewer, supervisor Audit log screen (event/user filters,
  CSV), admin Users screen (admins see no customer data).
- Browser end-to-end (node-server build, SQLite): wrong password → generic error; cookies HttpOnly/SameSite
  Strict; RM proposes a Sell → logout → supervisor approves → audit log shows proposal, approval, logins,
  logout, failure; viewer has no decision controls and no audit-log button; admin sees only Users and gets 403
  on data. Serverless path: memory store + SIGNAL_USERS login works, demo banner on.
- Docs: docs/SECURITY.md (new), docs/API.md (auth, decisions, role table), docs/REPRODUCE.md, AGENTS.md.
- Tests: vitest 176 (api.test.ts rewritten for Stage B: 137 tests), tsc clean, lint 0 errors, build OK,
  privacy scan 0 hits, pytest unchanged.

Decisions (no target affected; conservative options):
- Admin is excluded from customer data (pack: "user management only").
- A production deployment without a valid secret answers every request with 503 instead of crashing on
  import; it never serves data without the secret.
- Login, rate limit and lockout share one generic 401 message; unknown usernames are hashed against a dummy
  hash so timing reveals nothing.
- The IP hash salt is derived from the session secret (no extra secret to manage).
- Decisions stay limited to the default dataset and its test date in the UI (as in Stage A);
  synthetic datasets are engineering tests.
- `.gitignore` now ignores all of `data/`, `*.db`, `.env*`; eslint ignores `.venv`, `data`, `outputs`.
- Demo accounts are created on the user's machine by `npm run demo` (or `npm run user:demo`), not in this
  build environment, so no password ever exists outside the terminal that created it.
- Audit events include `login_rate_limited`, `user_reactivated` and `user_password_reset` in addition to the
  required ones.

## Stage C: Investigate rule and refinements — done (cad9ec6)
| Target (the historical bank extract, 2026-08-01) | Expected | Actual |
|---|---|---|
| Actions | Help 5,963 · Service first 1,503 · Sell 477 · Investigate 3,074 · Wait 8,579 (19,596) | same (engine, API, UI chips) |
| Restricted eligible | 4,872 = Help 1,420 · Service first 60 · Wait 3,392 before the rule | 4,872 = 1,420 · 60 · (3,074 Investigate + 318 Wait) |
| Restriction gate on Help | 1,420, passed = false, "Check restriction scope before contact" | 1,420 |
| Help / Service first / Sell unchanged | yes | yes (rule only applies to would-be-Wait decisions) |

- `INVESTIGATE_RESTRICTED_ACTIVE` (experimental, data-control check) in engine/decide.py; `restricted` codes in
  the dataset yaml (the historical bank extract: Restricted; synthetic_alt: Frozen, engineering test), `investigate_recent_days: 30`
  in config.yaml; capability `investigate_rule` (off, with the reason, without customer_status or restricted codes).
- Worklist encoding columnar-v2: gate_names is the union of gates; flag `x` = gate not in that row's trace
  (restricted Help rows carry `account_restriction`; Investigate rows also `investigate_recent_activity`).
- UI: Investigate chip enabled with its count and tooltip ("experimental data-control check, not a prediction");
  value-tier filter (Top value / High value / Core, within segment) restored; outcome wording
  "90-day inactivity (no customer-initiated transaction), not account closure" in the Tab 2 header and the drawer;
  drawer labels for the two new gates. Browser-checked: 3,074 Investigate rows, reason and both gates in the
  drawer, Top value filter over all actions 983 rows, no console errors.
- Known-answer tests: restricted + recent + otherwise Wait → Investigate (and the 30/31-day boundary); restricted
  Help → Help with failed restriction gate; restricted + recency 45 → Wait; Active + recent → not Investigate;
  restricted Sell candidate stays Service first; customer_status missing → capability off.
- Tests: pytest 100, vitest 176 (only the count checks changed: data-numbers "action chips", api-v1
  ACTIONS_AT_TEST), tsc clean, lint 0 errors, build OK, privacy scan 0 hits. ENGINE.md updated.

Decisions:
- The reason uses the account's own status code ("{status} account with customer activity …"): for the historical bank extract it
  reads exactly "Restricted account with customer activity N days ago: verify the restriction's scope and
  enforcement", and engine code stays free of dataset codes (test_no_hardcoding).
- "Would otherwise be Wait" includes WAIT_EVIDENCE (no Insufficient customers at the test date, so no count effect).
- Restricted rows that stay Wait (old activity) get no extra gate (unchanged trace).

## Stage E: pre-registered validation programme — done (878467c)
Pre-registration committed on its own **before** any E1–E4 code existed: 0ca586a ("Pre-registration: early-warning
model test and calibration"). The code then implemented that document without changes to any definition.

**E1 and E2 are results, not targets (pack rule 2 exception). Reported as they came out:**

| E1 early-warning model test (recency ≤ 30) | Train | Validation | Test |
|---|---|---|---|
| Customers / inactive | 33,230 / 10.5% | 23,044 / 14.9% | 13,012 / 26.5% |
| A: recency, PR-AUC | 0.335 | 0.347 | 0.449 |
| B: recency + overdue_ratio + gap_excess | 0.910 | 0.559 | 0.342 |
- Test B − A = −0.108, 95% CI [−0.129, −0.089] (1,000-sample customer bootstrap, seed 42). B beats A on
  validation but not on test → **E1: NOT PASSED**.
- Diagnosis (implementation checked, not re-specified): Model A reproduces the published recency PR-AUCs exactly
  (0.335 / 0.347 / 0.449, n 13,012). Model B, fitted on the train date, puts a large negative weight on recency
  given overdue_ratio (coefficients −6.37 recency, +3.95 log overdue, +4.81 log gap_excess); the ratios'
  ranges shrink as the extract ages (overdue_ratio max 10 at train, 2.5 at test), so the fitted combination does
  not transfer. The single-score result of Stage 3 (overdue_ratio alone beats recency: 0.609 vs 0.449 at test)
  still holds; it is the pre-specified multivariable model that fails.

| E2 calibration (test date) | Validation ECE | Test ECE | Test Brier |
|---|---|---|---|
| Uncalibrated | — | 0.325 | 0.306 |
| Platt | 0.006 | 0.226 | 0.207 |
| Isotonic (chosen: lower validation ECE) | 0.001 | 0.212 | 0.201 |
- Display gate (test ECE ≤ 0.05 and Brier below uncalibrated): **NOT PASSED** (ECE 0.212). The UI keeps
  showing risk bands only; no probability is displayed anywhere. Outcome prevalence moves from 0.25 (train) to
  0.34 (validation) to 0.51 (test), so a calibration fitted on validation cannot hold on test.

E3 (descriptive): IQR floor 0.10/0.25/0.50 → gap_excess test PR-AUC 0.910/0.909/0.908, Help count 5,963 in all
three; Help threshold 1.5/2/3 → 6,246/5,963/5,401 Help customers, 100% inactive in each; early-warning
threshold 2.0 → 513 flagged at test, precision 100%; channel-shuffle placebo changes digital-share PR-AUC by
≤ 0.007 (no channel signal); peer baseline: personal overdue beats the segment-typical rhythm on every date
(test 0.609 vs 0.449, +0.159 [+0.151, +0.169]).

E4: 0 of 30,404 customers silent 90+ days returned within 90 days at the test date (0 of 20,355 at validation,
0 of 10,332 at train): inactivity is absorbing in this extract. Further regularities: onboarding dates
2014-03-01 to 2022-03-01; bill payments split evenly across 3 merchant categories; activity split evenly
across 7 channels.

synthetic_alt (ENGINEERING TEST ONLY, never performance evidence): E1 PASS, E2 gate PASS, not absorbing. These
only show the code runs on another schema.

- `python -m engine evaluate --dataset X --suite all` → `outputs/engine/<dataset>/validation_v2.json`
  (engine/validation.py); added to `make engine`. Served in the API v1 evaluation response as `validation_v2`.
- UI (Tab 2): neutral "Validation summary" table at the top (question | result | what SIGNAL does), all numbers
  from engine outputs; the red Gate 1 banner is gone (its text is kept, neutral, as "Gate 1 detail" in the
  panel); a "Validation" panel with the E1 badge and CI, reliability chart with the display-gate status,
  sensitivity tables, peer-vs-personal comparison and the E4 table and regularities. Engineering-test datasets
  carry a visible label.
- Tests: tests/test_validation.py (gate logic on synthetic inputs, ECE bins, artifact-feature ban, train-only
  preprocessing, determinism: two runs byte-identical and equal to the committed file, the historical bank figures), vitest
  validation_v2 contract test. pytest and vitest totals in the Stage G report.

Decisions:
- New dataset-yaml fields: `value_maps.digital_channels` and `extract_checks` (onboarding / merchant-category
  columns and bill-payment types, read for aggregates only).
- Calibrated probabilities are never shown for engineering-test datasets even though synthetic_alt passes its
  gate (honest labelling: synthetic results are not evidence). For the historical bank extract the gate failed, so no
  probability display was built.
- Segment (a current attribute) is used only for the peer baseline, as pre-registered.
- decide.py docstring reworded ("HTTP endpoints") because "API" is now also a channel code and the no-hardcoding
  test matches it.

## Stage H: container packaging and Render files — done (a997605; nothing deployed)
| Check (scripts/container_test.sh on the built image) | Result |
|---|---|
| `docker build` | OK; image 1.14 GB uncompressed (Python 3.11 slim + Node 22 binary + engine deps; library test folders stripped) |
| Health | `/api/v1/health` → `{"status":"ok"}`; Docker HEALTHCHECK on it |
| Empty volume, no login | every data route 401 (datasets, worklist, alias, audit log, users) |
| First-run admin | SIGNAL_BOOTSTRAP_ADMIN → one-time setup link in the log; works once (second use 403); setup page and admin sign-in checked in a browser, no CSP violations |
| Decisions persist | admin creates an rm; rm records a decision; `docker restart` on the same volume → users and the decision are still there; no new setup link |
| Security headers | CSP, X-Frame-Options DENY, HSTS (production), Referrer-Policy, nosniff, Permissions-Policy; no X-Powered-By |
| Privacy scan inside the image | 0 hits in 160 files under /app; no .parquet, .db or .env file anywhere outside /data |
| Non-root, Python engine importable | yes / yes |
| `docker compose config` without SIGNAL_SESSION_SECRET | fails with a clear message (no insecure default) |

- Files: Dockerfile (multi-stage; build stage bun + Node build, runtime python:3.11-slim-bookworm with the Node 22
  binary copied from node:22-bookworm-slim; user `signal`; all state under /data), .dockerignore,
  docker-compose.yml (one service, named volume, secrets from .env), .env.example (no values), render.yaml
  (Docker web service from main, 5 GB disk at /data, health check, generated session secret,
  SIGNAL_BOOTSTRAP_ADMIN sync:false, paid starter plan with the free-tier note, autoDeploy false),
  docs/DEPLOY.md (local Docker, Render step by step, bank deployment, backups, what not to do),
  scripts/container_test.sh, `make container`.
- App: one-time first-run admin setup (src/server/security/bootstrap.ts, POST /api/v1/auth/setup, setup page),
  security headers in src/server.ts, store initialised at start-up, DATABASE_URL logged as not supported (SQLite
  only), privacy_scan.py `--root` mode for the image.
- Tests: vitest 179 (adds first-run setup tests), tsc clean, lint 0 errors, build OK, privacy scan 0 hits.

Decisions:
- Runtime base is python:3.11-slim plus the official Node binary instead of Node + apt-installed Python: the
  Debian package mirror is blocked in this build environment, and the result is smaller and needs no apt.
- An optional BuildKit secret `build_ca` lets the image build behind a TLS-inspecting proxy (used here); it is
  mounted only during the install steps and never stored in the image. Render and normal builds ignore it.
- The setup token lives only in memory as a SHA-256 hash; a restart before use prints a new link.
- Upload inside the container is not available yet: it depends on Stage D2, which was not built (see deferred).
  The image still contains Python and the engine, so D2 can enable it without packaging changes.
- Postgres adapter: not built (no cloud database rule); DATABASE_URL is ignored with a log line.
- Google Fonts are allowed in the CSP (the existing UI loads Inter); everything else is self-only.

## Stage D: dataset switcher and data intake — done (8693f11)
| Target | Expected | Actual |
|---|---|---|
| Switching datasets changes meta in every API response | yes | summary, audit, evaluation, worklist, intake: meta.dataset / as_of / engineering_test_only follow the selection (vitest) |
| No the historical bank pid in synthetic responses or the reverse | none | a the historical bank-only pid is 404 on synthetic_alt (and vice versa); every synthetic worklist row is a synthetic pid |
| synthetic_alt end to end (ingest → features → decide → build → API → UI) | runs | pytest (engine) + vitest (API) + scripts/ui_smoke_synthetic.cjs (browser): banner, 3 tabs, drawer, intake; no NaN/undefined; no console errors |
| Sell with no product data | "Disabled: product data not supplied", 0, tooltip | yes (chip disabled, tooltip with the capability reason, rule note replaced) |

- Permanent amber banner on engineering-test datasets ("Engineering test dataset: proves SIGNAL runs on a
  differently shaped bank file. Not evidence of model performance."); header badge reads "Synthetic
  engineering-test data" instead of "Competition extract" there.
- Data intake screen (all data roles; button in the header): validation report with status, counts, date
  range, reconciliation, warnings and unknown codes; capability switches with reasons; derived dates with their
  source; column mapping. Engine writes `outputs/engine/<dataset>/intake.json` in `build` (aggregates only);
  API `GET /api/v1/{dataset}/{as_of}/intake` (role-checked like the other data routes).
- Tests: pytest 109, vitest 191, tsc clean, lint 0 errors, build OK, privacy scan 0 hits.

Decisions:
- Data intake is open to viewer, rm and supervisor ("all roles if simpler"); admin stays data-free.
- Pseudonyms restart at C-00001 in every dataset, so "no cross-dataset pid" is tested as: lookups of the other
  dataset's ids fail and every id served belongs to the selected dataset.

## Stage F: management view (Tab 4) — done (dc360c5)
| Target | Expected | Actual |
|---|---|---|
| Totals reconcile with the worklist | yes | KPI action counts Help 5,965 · Service first 1,505 · Sell 475 · Investigate 3,075 · Wait 8,580 (rounded to 5; within ±2 of 5,963 / 1,503 / 477 / 3,074 / 8,579), eligible 19,595 (19,596) |
| Suppression rule | cells < 10 → "<10", no back-calculation | counts rounded to 5; < 10 suppressed; secondary suppression repeated on rows and columns until no line has exactly one suppressed cell (tested on every date) |
| No pid in management outputs | none | none (pytest scans every management.json) |

- Engine: `engine/management.py` writes `outputs/engine/<dataset>/<as_of>/management.json` in `build` — by branch,
  segment, main currency (most frequent activity currency in the 90 days) and province: eligible, actions, risk
  bands, early-warning flags, 90-day USD activity of Help / Service first / Investigate customers ("activity
  associated with flagged customers", rounded to US$1,000, suppressed with its count), Sell suggestions by product,
  segment × action matrix.
- New optional canonical customer field `province` (the historical bank extract: branch_province); synthetic_alt has none and
  the table says so. Re-ingest needed once; every other output byte-identical.
- API `GET /api/v1/{dataset}/{as_of}/management` (viewer and supervisor only; rm and admin 403): the engine file,
  the previous scoring date's KPIs for comparison, and decision counts from the store (same small-cell rule).
- UI Tab 4 "Management" (shown to viewers and supervisors): KPI tiles with the change since the previous date,
  sortable group table (branch / segment / currency / province), USD-activity bars by currency, Sell products,
  segment × action matrix, caption "Transaction activity, not profit or balances.", privacy footnote.
- Also (Stage G, built here): the Demo path panel on Tab 3 (`GET /api/v1/{dataset}/{as_of}/demo-path`), pins
  chosen by a documented rule; docs/DEMO.md.
- Tests: pytest 127 (adds tests/test_management.py: 17), vitest 202, tsc clean, lint 0 errors. Browser: Tab 4
  renders with 18 "<10" cells, sorting works, no NaN, no console errors; rm sees only 3 tabs.

Decisions:
- Tab 4 for viewer and supervisor only, as the pack says; rm gets 403 (conservative).
- Rounding to 5 plus iterated secondary suppression (both allowed by the pack) rather than one of them.
- The management matrix key is `by_segment`, not `rows`: the engine's privacy check treats `rows` maps as
  pid-keyed and correctly refused segment names there; the check was not loosened.
- AGENTS.md updated: four tabs plus Data intake / Audit log / Users screens.
- Demo path: 7 pins (one per action now that Investigate exists, plus early warning and Insufficient); the
  Insufficient pin prefers action Wait (abstention), because restricted active Insufficient customers are
  Investigate. A drawer render guard fixes a transient negative SVG width when jumping to another date.

## Stage G: demo path, documentation, final verification — done (cd7b825; PR opened, not merged)
| Check | Result |
|---|---|
| pytest | 127 passed |
| vitest | 202 passed (4 files) |
| tsc --noEmit | clean |
| eslint | 0 errors (9 pre-existing warnings) |
| npm run build | OK |
| docker build + scripts/container_test.sh | image 1.14 GB; ALL CONTAINER CHECKS PASSED (health, 401 on empty volume, headers, one-time setup, admin no data, decision persists across restart, privacy scan inside image 0 hits / 179 files, non-root) |
| `make all` on a clean clone of feat/platform-v2 | exit 0; pytest 127 and vitest 202 inside it; afterwards the only change is `outputs/engine/index.json` `generated_at` — every other engine output (incl. validation_v2, management, intake) byte-identical |
| npm run demo | builds and serves; writes a session secret to .env.local; creates rm.demo / supervisor.demo / viewer.demo with passwords printed once; health 200, data 401 without login. Pure Node script: works on Windows |
| Privacy scan (tracked files + build outputs) | 0 hits in 343 files; grep test finds no password, hash dump or session secret in tracked files |

- Demo path panel (Tab 3) and docs/DEMO.md (7-minute script) — built with Stage F.
- Docs updated: README, docs/API.md, docs/ENGINE.md, docs/REPRODUCE.md; docs/SECURITY.md (Stage B) and
  docs/DEPLOY.md (Stage H) are current.

## Deferred (not built in this run, by the pack's priority rule)
- **D2 upload wizard** (admin/supervisor upload, map, validate, build, open): not built. The container already
  ships Python and the engine, so it can be added without packaging changes. DEMO.md skips the upload step.
- **I data-ready modules** and **J differentiators** (weekly plan J1, pilot setup J2, drawer counterfactual J3,
  sandbox what-if J4): not built. DEMO.md skips those steps.
- Postgres adapter (DATABASE_URL): not built (no cloud database); logged as unsupported.
- Calibrated-probability display: not built because the E2 display gate failed on the historical bank extract (by design).


---

# Platform v3 (branch `feat/platform-v3`, from feat/platform-v2; PR #3 still open)

## v3.0 Tab 2 validation summary, row 2 — done (09b5bf4)
- Row 2 now reads, with every number from engine outputs (evaluation.json `activity_windows`, window 30, and
  validation_v2.json `e1_early_warning`): "Simple overdue-ratio rule beats recency on all 3 dates (test 0.449 →
  0.609; found after the main test). Pre-registered fitted-model test E1: not passed (test 0.342; a fitted model
  did not carry over to later dates)" → "Uses the transparent rule as an early-warning flag, not a fitted score".
- docs/ENGINE.md: new section "Early warning: a transparent rule, not a fitted score"; DEMO.md step 4 updated.

## v3.1 J1 capacity-aware weekly plan — done (09b5bf4)
| Target | Expected | Actual |
|---|---|---|
| Capacity respected, priority order kept | yes | unit test on a fixture + every branch of the engine worklist: planned ≤ capacity, rank order ascending, only in-scope actions |
| Plan covers the in-scope worklist | planned + below line = in scope | 150 + 10,867 = 11,017 (= 5,963 + 1,503 + 477 + 3,074) |
| Capacity edits | supervisors only, audited | rm 403; invalid 400; `capacity_changed` audit event with from/to |
| 2026-08-01 actions | 5,963 / 1,503 / 477 / 3,074 / 8,579 | unchanged |

- Engine: `engine/plan.py` writes `<as_of>/plan.json` in `build` (historical precision of the worklist ordering at
  each capacity K: the share of the top-K planned customers inactive within 90 days; "not a forecast");
  `plan:` block in engine/config.yaml (25 reviews per branch per week; actions Help, Service first, Sell,
  Investigate).
- Server: `src/server/api-plan.ts` allocates the engine's ordered worklist into each branch's capacity (never
  changes an action); `GET /api/v1/{dataset}/{as_of}/plan` (viewer, rm, supervisor), `POST
  /api/v1/{dataset}/plan/capacity` (supervisor). Capacities live in a new `settings` table (SQLite) / memory.
- UI: Tab 3 → "Weekly plan": capacity, planned, below the line, Help not covered, historical precision at
  capacity (100% for the top 150 at the test date: in this extract the most silent Help customers all went
  inactive), per-branch table with an editable capacity for supervisors and the ordered list.
- Header: Data intake / Audit log buttons collapse to icons below 2xl so the header fits at 1440 px.

## v3.2 J3 "what would change this decision" — done (3275793)
| Target | Expected | Actual |
|---|---|---|
| Rule-derived and exact | each statement confirmed by re-running decide() | tests/test_whatif.py re-runs decide() for every counterfactual of all 19,596 customers at 2026-08-01: all confirmed |
| Known-answer cases | pack examples | "Becomes Help if silent 11 more days" (minimal: one day less is not Help); "Becomes Sell if KYC is Verified"; Investigate → "Becomes Wait if silent 19 more days" (31 days) and "…if the account status is Active (restriction lifted)"; Insufficient → "with more history"; Help → "Leaves the eligible list (reactivation group) after 20 more silent days" |
| 2026-08-01 actions | 5,963 / 1,503 / 477 / 3,074 / 8,579 | unchanged |

- Engine: `counterfactuals()` and `silence_features()` in engine/decide.py (the only place rules live). Drivers:
  more silence (candidate days at risk-band edges, the Help gap-excess threshold, the investigate window; first
  day that changes the action), KYC passing, account status passing, more history, the credit block. The
  silence helper reproduces the feature store's gap_excess and overdue_ratio (tested on 2,000 real rows).
- Worklist encoding columnar-v3: adds the sentences (dictionary-coded) and the 90-day outcome per row. The
  outcome is evaluation-only: the server keeps it in a separate map and never puts it in a worklist row or
  decision (tested); J2's historical replay will use it. Worklist for 2026-08-01: 3.1 MB.
- UI: the drawer shows "What would change this decision" under the gate trace, labelled as an explanation of the
  rule, not a prediction. Browser-checked for Investigate, Service first and Wait.
- Tests: pytest 137, vitest 206, tsc clean, lint 0 errors, privacy scan 0 hits.
- Also in this commit (D2 groundwork, not yet used): engine cache and report folders relocatable with
  SIGNAL_CACHE_DIR / SIGNAL_REPORT_DIR; runtime loading of uploaded datasets in src/server/engine-data.ts.

## v3.3 D2 upload wizard — done (e36b2d8)
| Target | Expected | Actual |
|---|---|---|
| synthetic_alt CSVs through the wizard API vs the CLI path | byte-identical worklist | identical for all 3 scoring dates (src/test/upload.test.ts) |
| Oversized / wrong type / path traversal | rejected | 413 / 415 (PNG bytes named .csv; .exe) / 400 (`../../etc/x.csv`, bad id); nothing left on disk |
| Missing required field | blocks the build | spec 400 ("required fields not mapped: txn_date"), build 409 |
| Raw file after ingest | deleted by default | deleted; "keep raw" is admin only (403 for a supervisor) |
| viewer and rm | 403 | 403 |
| UI smoke test, 5 steps on a small fixture | completes | scripts/ui_smoke_upload.cjs: upload → map (date format %d/%m/%Y detected) → codes → validate (passed with warnings) → build → open (banner, default date) |
| Inside the container | works | container test: upload, map, validate, build, outputs under /data/engine, raw deleted |

- Engine: `python -m engine profile` (columns, types, distinct counts, masked samples for identifier-like
  columns, low-cardinality values, suggested mapping by name, date-format detection with preview),
  `wizard-yaml` (wizard answers → dataset yaml validated by the same schema), `reindex`; SIGNAL_MEM_LIMIT_MB
  memory cap; `evaluate --suite all --out`.
- Server (src/server/upload.ts): capability = Python with the engine + writable data folder + not serverless;
  streaming upload with size limit and content sniffing; fixed stored names; Python as a subprocess with fixed
  arguments, a minimal environment (no secrets), a time limit and a memory limit; background build with
  progress and cancel; admin delete of everything; every step audited. Uploaded datasets live in
  `$SIGNAL_DATA_DIR/engine` and are merged into the dataset index at run time (never committed).
- UI: "Upload dataset" (supervisor header button; admin screen tab): the 5-step wizard, the "Will be discarded"
  list, keep-raw for admins, build progress/cancel, the switcher label "Uploaded: <name> · not validated by
  SIGNAL team", and a banner that thresholds are uncalibrated for uploaded data.
- Decision: the generated yaml lives in `$SIGNAL_DATA_DIR/datasets/` (not `datasets/uploads/` in the repo) so it
  works in the read-only container image and can never be committed.
- Tests: pytest 137, vitest 209, container tests all pass.

## v3.4 J4 threshold sandbox with four-eyes approval — done (572fca2)
| Target | Expected | Actual |
|---|---|---|
| Sandbox isolation | live config unchanged until a four-eyes approval | engine/config.yaml byte-identical after runs, proposals and approval; summary still Help 5,963; nothing written before approval |
| Four-eyes | proposer cannot approve | 403 for the proposer; a second supervisor approves (reason required); approved change recorded with the engine version |
| Recompute | counts and historical precision from the engine | help_gap_excess_min 3 → Help 5,401 (562 Help → Wait), as in E3; inactive rate per action and early-warning precision shown |
| Roles / validation | supervisors only; allowed thresholds and ranges | rm 403; unknown key 400; out of range 400; non-increasing band edges 400 (engine check) |
| 2026-08-01 actions | 5,963 / 1,503 / 477 / 3,074 / 8,579 | unchanged |

- Engine: `python -m engine sandbox` (engine/sandbox.py) re-runs decide() at one date with validated overrides
  (help gap, early-warning ratio and window, Sell max products, investigate window, risk-band edges) and writes
  nothing; `thresholds()` applies an approved change only when SIGNAL_APPROVED_CONFIG_DIR holds
  `<dataset>.json` (never set for the committed outputs).
- Server: src/server/api-sandbox.ts — run (Python subprocess, as D2), propose (audited), review (four-eyes; on
  approval writes `$SIGNAL_DATA_DIR/config/<dataset>.json`, applied at the next local rebuild). Bundled datasets
  need their ingested cache on the machine; otherwise the API says so (503).
- UI: Tab 3 → "Threshold sandbox" (supervisors): inputs with live values, live vs sandbox table, moved counts,
  "Propose config change" with a reason, proposals list with approve/reject for other supervisors. Browser-checked
  with two supervisors.

## v3.5 J5 drift monitoring — done (db452ab)
| Target | Expected | Actual |
|---|---|---|
| PSI computation | correct | known answers: identical 0; same distribution < 0.01; one-SD shift > 0.2; too few values → n/a |
| Flag | PSI > 0.2 = "material shift: review thresholds" | consistent on every feature/pair (tested) |
| Pairs | consecutive scoring dates | 2025-11-15→2026-01-31→2026-05-02→2026-08-01 (the historical bank extract); synthetic_alt likewise |

- Engine: engine/monitoring.py → `outputs/engine/<dataset>/drift.json` in `build`: PSI of recency, med_gap,
  overdue_ratio and usd_value_90 among eligible customers (deciles of the earlier date), medians, action-mix change,
  capability changes. the historical bank extract shows material shifts in med_gap, overdue_ratio and usd_value_90 between dates —
  consistent with E1 (a fitted model did not carry over) and with the extract's ageing.
- API `GET /api/v1/{dataset}/{as_of}/drift` (data roles); UI: "Monitoring" panel on the Data intake screen.

## v3.6 J6 consistency review — done (f0b353d)
| Target | Expected | Actual |
|---|---|---|
| Suppression | cells under 10 | a rate is shown only if the group and the numerator both have ≥ 10 customers; counts rounded to 5 (tested on every output and a fixture) |
| Review rule | Help or Sell rate > 2x (or < 0.5x) the overall rate → "review", not a verdict | fixture: 10% vs 26.8% overall → review; 40% → no review. 2026-08-01: Sell in Bulawayo (0.15x) and Manicaland (2.10x) provinces, Borrowdale (2.10x) and Samora Machel (0.15x) branches |
| Personal attributes | not in the pipeline; stated | statement shown in the panel and stored in every output |

- Engine: engine/consistency.py → `<as_of>/consistency.json` in `build` (segment, province, branch).
- API `GET /api/v1/{dataset}/{as_of}/consistency` (viewer and supervisor, like Tab 4); UI: "Consistency review"
  panel in Tab 4 with a grouping selector.

## v3.7 J2 built-in pilot (mechanics demo, honestly labelled) — done (7a278da)
| Target | Expected | Actual |
|---|---|---|
| Seeded, reproducible randomisation | recorded and audited | holdout iff sha256(seed:pid) < share; seed generated, stored with the pilot and in the `pilot_started` audit event; 20% share gives 20.0 ± 2% |
| Holdout excluded from the worklist | yes | Help total 5,963 − holdout during the pilot (no holdout pid in any page); out-of-scope actions unchanged; plan in-scope reduced by the holdout; stop restores 5,963 |
| No fabricated uplift | yes | live pilot: retained activity "not available yet, none estimated"; measures only from recorded decisions (unsuitable-contact rate = rejects / treatment decisions, Sell take-up, staff minutes per decision) |
| Historical replay | assign at train + outcomes at train+90, labelled | "Mechanics demonstration: no intervention took place, so no uplift is expected"; computed from the engine's recorded outcomes (independently re-computed in the test). Browser example: retained 52.5% vs 52.2%, difference +0.3 pts, 95% CI [−1.6, +2.2] |

- Server: src/server/api-pilot.ts (start/stop for supervisors, dashboard for data roles, replay for supervisors);
  the worklist and plan routes hide the active pilot's holdout. Outcomes come from the engine's worklist outcome
  column (columnar-v3), kept server-side.
- UI: Tab 3 → "Pilot": start form (actions, holdout share), active pilot with seed and measures, stop, and the
  historical replay with its warning label.
- Test fix: the role-matrix test preloads the 2025-11-15 worklist (the demo path reads it), avoiding a cold-load timeout.

## v3.8 Stage I data-ready modules with synthetic_rich — done (e3d23e9)
| Target | Expected | Actual |
|---|---|---|
| the historical bank extract eligible counts unchanged | 5,963 / 1,503 / 477 / 3,074 / 8,579 | unchanged; all four the historical bank worklists byte-identical after the rebuild |
| Every module ON end to end on synthetic_rich | yes | win-back (predictive: 450 of 776 silent customers returned at the train date; test PR-AUC 0.872), onboarding (218 recent; rule `ONBOARDING_CHECKIN` used), recurring payments (1,779 with a recurring payee; missed ones flagged), fee/tax burden, balance trend (100.0% consistent) |
| Every module correctly OFF on the historical bank extract | with the right reason | win-back descriptive "No customer returned after 90+ days of silence in this extract (0 of 30,404)"; onboarding "no customers onboarded since 2022-03-01"; recurring "no payee_id field"; fee/tax "fee rows are not linked to transactions"; balance "no balance_after field" |
| Known-answer fixtures | every module | recurring missed only while other activity continues (20 days overdue), irregular payee ignored; balance consistency 1.0 / 0.75; fee burden 2%; onboarding status and rule; recurring Help gate and optional rule |

- Schema: optional canonical fields `payee_id`, `fee_for_txn_id`, `tax_amount`, `balance_after`, `onboarding_date`;
  the historical bank extract maps `onboarding_date` (re-ingested; 2014-03-01 to 2022-03-01).
- Engine: engine/modules.py → `<as_of>/modules.json` (status, win-back track, per-customer evidence) in `build`;
  decide.py `_modules()` (I2 onboarding check-in replaces WAIT_EVIDENCE for recent joiners; I3 recurring-payment gate
  on Help, optional `HELP_RECURRING_STOPPED` rule, config `modules.recurring_help_rule: false`); recurring flags
  merged into the features before decide when the module is on.
- synthetic_rich: scripts/gen_synthetic_rich.py (seed 20261117; 3,000 customers, 389,599 rows) +
  datasets/synthetic_rich.yaml, labelled everywhere "Engineering test dataset: proves the module works, not that it
  predicts"; added to `make engine` (ingest, build, evaluate --suite all). Its E1/E2 results are engineering-test only.
- API `GET /api/v1/{dataset}/{as_of}/modules`; the customer endpoint adds `module_evidence` and recognises win-back
  customers. UI: "Modules" panel on the Data intake screen (ON/OFF, requirement, "Available when your data includes
  …"), Tab 3 → "Win-back" track, "Module evidence" in the drawer.
- Fixes found by the browser smoke on synthetic_rich: the Data intake screen crashed when USD reconciliation is "not
  assessable" (a sentence, not numbers) — fixed; the smoke script now runs on any dataset and visits the Tab 3 sub-views.
- Decisions: the win-back track is never part of the eligible worklist; "Onboarding check-in" is a rule/reason with
  action Wait (the five actions are unchanged); module status uses the key `title` because the privacy check forbids
  a `name` key; synthetic KYC codes are KYC_OK/KYC_NO (avoiding a clash with the PASS label in the hardcoding test);
  tests/__init__.py added so module tests can reuse the known-answer fixtures.
- Tests: pytest 160, vitest 215, lint 0, privacy scan 0 hits.

## v3 final verification — done (666336c; PR opened, not merged)
| Check | Result |
|---|---|
| pytest | 160 passed |
| vitest | 215 passed (5 files) |
| tsc --noEmit · eslint · npm run build | clean · 0 errors · OK |
| docker build + scripts/container_test.sh (with the upload fixture) | image 1.17 GB; ALL CONTAINER CHECKS PASSED, including the upload wizard inside the container |
| `make all` on a clean clone of feat/platform-v3 | exit 0 (pytest 160; vitest 212 passed + 3 upload tests skipped because the synthetic CSVs are outside the clone); afterwards only `outputs/engine/index.json` `generated_at` differs — every other output of all three datasets byte-identical |
| npm run demo | builds and serves; secret in .env.local; demo accounts created with passwords printed once; health 200, data 401 without login |
| UI smoke tests | ui_smoke_synthetic.cjs on synthetic_alt and synthetic_rich (all tabs and Tab 3 sub-views, no NaN/undefined, no console errors); ui_smoke_upload.cjs (5-step wizard) |
| Privacy scan | 0 hits in 454 files |
| 2026-08-01 regression | Help 5,963 · Service first 1,503 · Sell 477 · Investigate 3,074 · Wait 8,579 |

- DEMO.md rewritten for every new feature (15 steps, 8 minutes); README, ENGINE.md, API.md, DEPLOY.md updated.

## Deferred / not done in v3
- Postgres adapter (DATABASE_URL): not built (no cloud database).
- Calibrated probabilities: not shown (E2 gate failed on the historical bank extract; never shown for engineering-test data).
- A Win-back "review" decision type: the track is listed and openable but decisions on silent customers are not
  recorded (the five actions and the decision API are unchanged).

## Postgres storage adapter (branch feat/postgres) — done, PR open (not merged, not deployed)

Task: Postgres adapter as the production default (the no-cloud-database rule was lifted for this task only).
Branch created from `origin/feat/platform-v3` (866f195); note PR #4 had in fact already been merged into main.

- **Store selection:** `DATABASE_URL` set → Postgres (no silent fallback: a failed start answers 503 on
  health and is retried on the next request); else SQLite at `$SIGNAL_DATA_DIR/signal.db`; else memory with
  the demo banner. `SIGNAL_DECISION_STORE=memory` still forces memory.
- **Store interface is async** (`MaybePromise`), every caller awaits. New atomic operations:
  `reviewDecision` (conditional UPDATE, null if no longer pending → 409) and `casSetting` (compare-and-set)
  used by pilots, config proposals and the upload list. User ids are text (old SQLite INTEGER ids still work).
- **Postgres adapter** (`src/server/security/store-postgres.ts`, postgres.js 3.4.5, pure JS, no ssr.external):
  users, login failures, revoked sessions, decisions/Sell proposals, audit trail, settings (capacities, pilots
  with seeds, config proposals, upload metadata). TLS `require` in production (`SIGNAL_DB_SSL` override;
  `disable` refused in production); pool 5 on Vercel, 10 elsewhere (`SIGNAL_DB_POOL_MAX`).
- **Migrations:** `db/migrations/001_init.sql`, applied on start-up and by `npm run db:migrate` in one
  transaction under `pg_advisory_xact_lock`; bundled into the server build with `import.meta.glob`.
- **Database-level guarantees:** audit_events triggers reject UPDATE/DELETE/TRUNCATE; CHECK constraints keep
  customer ids pseudonymous (`^C-[0-9]{5}$`) in decisions and audit; role CHECK on users.
- **`npm run db:copy-sqlite-to-postgres`:** copies users (same ids), decisions, audit, revocations, settings;
  idempotent; a conflicting row aborts the whole copy; sequences advanced.
- **Render:** render.yaml adds `signal-db` (Postgres 16, paid `basic-256mb`, `ipAllowList: []`) and
  `DATABASE_URL` via `fromDatabase`; disk kept for uploads/cache. Docker image now carries scripts/db.ts,
  db/migrations and the postgres client so the CLIs work against Postgres.
- **Fix found by the Postgres run:** upload size rejection could delete the partial file before the write
  stream had created it (left a file behind); now waits for the stream to close.
- Memory store's password reset now also clears the lock counter (as SQLite and Postgres did).

| Check | Expected | Actual |
|---|---|---|
| 2026-08-01 counts | Help 5,963 · Service first 1,503 · Sell 477 · Investigate 3,074 · Wait 8,579 | same (engine/outputs unchanged) |
| vitest, memory store | all pass | 237 passed |
| vitest, SQLite store (`SIGNAL_TEST_STORE=sqlite`) | all pass | 237 passed |
| vitest, Postgres 16 (`SIGNAL_TEST_STORE=postgres`, docker) | all pass | 237 passed |
| audit UPDATE/DELETE/TRUNCATE in Postgres | rejected | rejected (test + manual psql) |
| two simultaneous Sell approvals | exactly one 200 | [200, 409] (store, API and live server over TLS) |
| migrations twice / three concurrent starts | no-op / applied once | as expected |
| pytest | 160 passed | 160 passed |
| tsc, eslint, build | clean | clean |

Decisions: settings stay one key/value table (same shape as SQLite, so the copy is 1:1) with
compare-and-set for concurrency; pilot assignments are not stored row by row because they are reproducible
from the recorded seed (as before). Render DB has no external access by default (privacy first); opening it
for Vercel is a documented, deliberate step that needs the bank's authorisation (AGENTS.md rule).
Render docs could not be fetched from this sandbox (render.com blocked), so the plan name `basic-256mb` and
TLS on Render's internal endpoint are from knowledge, not verified; `SIGNAL_DB_SSL=prefer` is the documented
fallback.

## AI features with Google Gemini (branch feat/ai) — done, PR open (not merged, not deployed)

Task: make SIGNAL's AI visible, useful and verifiable; Gemini explains, drafts and answers, never decides.
Branch from `feat/postgres` (PR #5 not merged at the time).

| Stage | Commit | Result |
|---|---|---|
| 5 k-means segments (engine) | f5b1440 | the historical bank extract k=3 (silhouette 0.315), ARI 0.902; deterministic (identical md5 on rerun) |
| 0-4 server AI layer | 2e644be | allowlist serializer, grounding check, outreach filter, function-call validation, fallbacks, audit, rate limit, cache |
| UI | 1769188 | drawer case note + outreach (EN/Shona/Ndebele), Ask SIGNAL, briefing, segments, AI quality panel |
| 6 evaluation | 8d6be11 | 40 cases, 20 questions; Gemini metrics **not run** (no key); keyword fallback exact-match 14/20 |
| 7-8 docs | 5bcd12b (PR #6) | docs/AI.md, DEMO.md (8 min), Tab 2 E1 wording as model selection, API.md, AGENTS.md |

- Model id default `gemini-3.8-flash` (from the pinned @google/genai 3.3.0 SDK docs; ai.google.dev was not
  reachable from the build sandbox, so not verified against Google's model page; `GEMINI_MODEL` overrides).
- No live Gemini call was possible here: the session's Gemini connection answered 403 (permission denied).
  All AI tests use a mocked client; the live smoke test and live eval run only with GEMINI_API_KEY.
- Regression: engine decisions untouched (segments are a new file); 2026-08-01 counts unchanged.
- Decisions: names of segments come from train-date centroids (stable across dates); only check-passing AI
  results are cached; outreach text saved with the decision is refused if it contains a pseudonym; province
  filter refused (not in worklist rows); outreach banned-word list extended (risk band, model, score,
  monitoring, overdue ratio, early warning, worklist, SIGNAL) as the conservative option.
