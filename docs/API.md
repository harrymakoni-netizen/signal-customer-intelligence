# SIGNAL API v1

One versioned API over the engine's single data layer (`outputs/engine/`, written by
`python -m engine build`). Every tab of the dashboard reads through it. Implemented as TanStack Start
server routes (`src/routes/api/v1/`, logic in `src/server/api-v1.ts`); all inputs are validated with zod.

## Conventions

- **Scope.** Data routes are `/api/v1/{dataset}/{as_of}/…`. `dataset` must match `^[a-z0-9_]{1,64}$` and
  `as_of` must be `YYYY-MM-DD`; both must exist in `outputs/engine/index.json`, otherwise **404**.
  Malformed values return **400**. User input never reaches a file path except through this check.
- **meta.** Every data response includes:
  ```json
  "meta": {
    "engine_version": "0.2.0",
    "dataset": "synthetic_wallet",
    "as_of": "2026-08-31",
    "generated_at": "2026-11-16T18:44:17+00:00",
    "capabilities": { "currency_audit": { "enabled": true, "detail": "…" }, "…": {} },
    "engineering_test_only": true
  }
  ```
- **Identifiers.** Customers appear only as pseudonyms (`C-00001`…). No personal fields exist in any response.
- **Errors.** `{"error": "…", "issues": [...]}` with status 400 (invalid input), 401 (no valid session),
  403 (role not permitted, missing CSRF token, or the four-eyes rule), 404 (unknown scope/customer),
  409 (conflict) or 429 (login rate limit). Unknown query parameters and body fields are rejected (400).
- **Authentication.** Every route except `GET /api/v1/health` and `POST /api/v1/auth/login` needs the
  `signal_session` cookie (HttpOnly, SameSite=Strict, Secure over HTTPS, HMAC-SHA256 signed; 8 h absolute,
  30 min idle). Every POST also needs the `X-CSRF-Token` header equal to the `signal_csrf` cookie.
  Roles are checked on the server for every route (table below). See docs/SECURITY.md.

## Endpoints

| Method | Path | Returns |
|---|---|---|
| GET | `/api/v1/health` | `{"status":"ok"}`. No data, no auth. |
| POST | `/api/v1/auth/login` | Body `{username, password}`. Sets the session and CSRF cookies; returns `{user, store}`. One generic 401 for any failure; 429 after 5 attempts a minute per username and IP; 10 consecutive failures lock the account for 15 minutes. |
| POST | `/api/v1/auth/setup` | First-run administrator setup with the one-time token from the server log (SIGNAL_BOOTSTRAP_ADMIN). Public; single use; 24 h. |
| POST | `/api/v1/auth/logout` | Revokes the session server-side and clears the cookies. Any role. |
| GET | `/api/v1/auth/me` | `{user: {id, username, display_name, role}, store: "postgres"\|"sqlite"\|"memory", users_source}`. Any role. |
| GET | `/api/v1/datasets` | Every dataset: name, `engineering_test_only`, capabilities, `default_as_of`, its dates and their roles (train / validation / test / evidence_demo). `default_dataset`. |
| GET | `/api/v1/{dataset}/{as_of}/summary` | Action counts, eligible, reactivation group, evidence mix, Sell products, early-warning count, capabilities, derived dates, display customers, named examples, segments and tiers present. |
| GET | `/api/v1/{dataset}/{as_of}/audit?k=` | Currency audit for review capacity `k` (1–500, default 20): window, customers, data-quality checks and note, `topk` (common, replaced, replaced_pct, currency mixes), the top-`k` lists by raw and USD rank, the 12 rank-shift movers (largest \|raw − USD rank\| in the union of both lists), and the published top-K table (`topk_all`). `{"enabled": false, "reason": …}` when the dataset has no FX rates. |
| GET | `/api/v1/{dataset}/{as_of}/evaluation` | Periods (eligible, evaluated, prevalence, evidence mix, abstention, reactivation per scoring date), Precision@K with bootstrap CIs and PR-AUC for the rule-based rankings (recomputed by the engine), published model results with provenance (`published_models`, `null` for datasets without them), PR-AUC by activity window with bootstrap, gap statistics, and `validation_v2` (the pre-registered E1–E4 programme, see docs/PREREGISTRATION.md; `null` until `engine evaluate --suite all` has run). |
| GET | `/api/v1/{dataset}/{as_of}/worklist?action=&risk_band=&segment=&tier=&early_warning=&branch=&recency_min=&recency_max=&overdue_min=&overdue_max=&behaviour_segment=&q=&order=usd\|raw&page=&size=` | One page (`size` ≤ 200) of the worklist: every row has the action, reason, `rule_id`, suggested product, risk band, early-warning flag, rhythm figures, value profile and the full gate trace. `q` searches pseudonyms. `overdue_min` is exclusive (ratio > value); `behaviour_segment` is the engine's k-means segment; `province` answers 400 (not in the worklist rows). |
| GET | `/api/v1/{dataset}/{as_of}/capabilities` | All five roles. Dataset and scoring date, synthetic flag, active and total feature counts, and each feature’s name, value, location, status and blocker. Customer coverage counts are rounded to the nearest 5 and suppressed below 10 for non-IT roles. The feature tally counts modules. |
| GET | `/api/v1/{dataset}/{as_of}/unlocks/` | IT only. Technical status checks, required mappings and blocker fixes for Data requirements. Engineering-test previews are restricted to this endpoint. |
| GET | `/api/v1/{dataset}/{as_of}/unlocks/request.csv` · `request.html` | IT only. Downloadable CSV and printable HTML with one row per blocked feature and its data requirement. No customer records. |
| GET | `/api/v1/{dataset}/{as_of}/segments` | Behavioural k-means segments: method, k, silhouette by k, stability (ARI), profiles at this date (suppressed small cells), and names (Gemini from train-date centroids, or the template). viewer, rm, supervisor. |
| GET | `/api/v1/{dataset}/{as_of}/ai/case-note/{pid}` | AI case note (provider-selected, grounding-checked; template if AI is off or fails). viewer, rm, supervisor. Every AI response carries `source` (`ai`\|`template`), `verified`, `model`, `label` (badge), `fallback_reason`, `cached`. 429 after 30 AI requests per minute per user. |
| POST | `/api/v1/{dataset}/{as_of}/ai/outreach/{pid}` | Outreach draft `{language: en\|sn\|nd, channel: sms\|whatsapp\|email}` for Help, Service first and Sell (409 otherwise). rm, supervisor. Never sent by SIGNAL. |
| POST | `/api/v1/{dataset}/{as_of}/ai/ask` | Ask SIGNAL `{question}`: structured function calling to `query_worklist` only; returns `interpreted` filters, `interpreted_as`, and the worklist rows (or `mapped: false` with suggestions). viewer, rm, supervisor. |
| POST | `/api/v1/{dataset}/{as_of}/ai/briefing` | Portfolio narrative for `{period?: weekly\|monthly}` (weekly by default), grounded in management and selected report aggregates. viewer, supervisor. |
| GET | `/api/v1/ai/status` | `enabled` (the server switch `SIGNAL_AI_ENABLED`, off by default), provider, setup status, model, badge and rate limit. Any signed-in role. `?usage=1` returns per-task aggregate routing, tokens and estimated cost to IT Administrators. While AI is off, the case-note, outreach, ask and briefing routes answer 503; segments still answer (numbered names). |
| GET | `/api/v1/ai/quality` | AI evaluation results (`outputs/engine/ai_eval.json`), or `{status: "not run"}`. Supervisor. |
| GET | `/api/v1/{dataset}/{as_of}/intake` | Data intake for the dataset: validation report (status, errors, warnings, counts, date range, reconciliation, unknown codes), capability switches with reasons, derived dates and their source, column mapping (source → canonical). Aggregates only. |
| GET | `/api/v1/{dataset}/{as_of}/customer/{pid}` | One customer: `info` (segment, branch, currency), `decision` (the worklist row with gates, or `null` if not eligible), `rhythm` at `as_of` (display customers), `timeline` (display customers), `audit` row (audited customers), and (Run 1–2, final round) `person`, `money`, `alert`, `service_issues` and `profile` (engine `profiles.json`: channels in the last 90 days and before, channels stopped, the highlight channel such as internet banking and whether it is used, products held, the product that fits for a Sell decision, and the possible reasons for going quiet in plain words). RM and BM only, within their portfolio. 404 if the pid is not in the dataset's outputs. |
| GET | `/api/v1/{dataset}/{as_of}/decisions?pid=&status=&limit=` | Decisions recorded for this dataset, newest first. |
| POST | `/api/v1/{dataset}/{as_of}/decisions` | Body `{pid, action_shown, decision, reason, outreach_text?}` (`outreach_text`: the edited outreach draft, ≤ 1,200 characters, no pseudonyms; saved with the decision. Its audit entry records only whether text was saved). `decision` is approve, reject or defer (reason required for reject and defer, ≤ 500 characters); for a **Sell** row only `propose` is accepted and the record gets status `pending_approval`. Identity, role, rule_id and engine version come from the session and the engine, never from the client. 409 if `action_shown` differs from the current action. |
| POST | `/api/v1/decisions/{id}/review` | Supervisor only. Body `{decision: approve\|reject, reason}` (reason required). 403 if the reviewer proposed it (four-eyes); 409 if it is not pending. |
| GET | `/api/v1/decisions/export.csv` | Every decision as CSV; cells starting with `= + - @` are neutralised. |
| GET | `/api/v1/audit-log?event=&username=&limit=` | IT Administrator only. The append-only audit trail, newest first. |
| GET | `/api/v1/audit-log/export.csv` | IT Administrator only. The audit trail as CSV (formula-safe). |
| GET/POST | `/api/v1/admin/users` | Admin only. List users / create one (`{username, display_name, role, password?}`; without a password one is generated and returned once). 409 when users come from SIGNAL_USERS. |
| POST | `/api/v1/admin/users/{id}/deactivate`, `/reactivate`, `/reset-password` | Admin only. |
| GET | `/api/v1/{dataset}/{as_of}/management` | Viewer and supervisor only. Portfolio aggregates (engine `management.json`: by branch, segment, currency, province; KPIs; flagged customers' 90-day USD activity; Sell products; segment × action), the previous scoring date's KPIs, and decision counts. Counts rounded to 5, cells under 10 customers `{value: null, suppressed: true}`, secondary suppression. No pseudonyms. |
| GET | `/api/v1/{dataset}/{as_of}/plan` | J1 weekly plan: the engine's ordered worklist filled into each branch's weekly capacity (planned, below the line, Help not covered), and the historical precision of the ordering at that capacity. |
| POST | `/api/v1/{dataset}/plan/capacity` | Supervisor. `{branch, capacity}` (0–1000); audited `capacity_changed`. |
| GET/POST | `/api/v1/uploads` | D2, admin and supervisor. List uploads and the capability (off on serverless: "Upload is available in the local deployment only") / create `{name}`. |
| POST | `/api/v1/uploads/{id}/file?role=transactions\|customers&filename=` | Raw body, streamed to disk; ≤ SIGNAL_UPLOAD_MAX_MB (500); content checked (parquet magic or UTF-8 CSV with a header); fixed stored names. |
| POST | `/api/v1/uploads/{id}/profile` · `/spec` · `/ingest` · `/build` · `/cancel` | Profile (columns, types, masked samples, suggested mapping, date format) · mapping and codes → dataset yaml · engine ingest (validation report, capabilities; raw file deleted unless an admin keeps it; a hard fail blocks the build) · background build + validation suite · cancel. |
| GET | `/api/v1/uploads/{id}` | Upload state and build progress. |
| POST | `/api/v1/uploads/{id}/delete` | Admin. Removes the upload, its yaml, cache, reports and outputs. |
| GET | `/api/v1/{dataset}/{as_of}/modules` | Stage I module status (ON/OFF, requirement, detail, what it adds) and the win-back track. The customer endpoint adds `module_evidence` lines. |
| GET | `/api/v1/{dataset}/{as_of}/drift` | J5 drift between consecutive scoring dates (PSI, action mix, capability changes). |
| GET | `/api/v1/{dataset}/{as_of}/consistency` | J6, viewer and supervisor. Suppressed action rates by segment, province and branch; review marks. |
| POST | `/api/v1/{dataset}/{as_of}/sandbox` | J4, supervisor. `{overrides}` → live vs sandbox counts and historical inactivity rates (engine run; nothing written). |
| GET/POST | `/api/v1/{dataset}/{as_of}/config-proposals` | J4, supervisor. List / propose `{overrides, reason}`. |
| POST | `/api/v1/config-proposals/{id}/review` | J4, supervisor other than the proposer (four-eyes). `{decision, reason}`; approval records the change for the next rebuild. |
| GET/POST | `/api/v1/{dataset}/{as_of}/pilot` | J2. Dashboard (data roles) / start `{actions, holdout_share}` (supervisor). While active, holdout customers are hidden from the worklist and plan. |
| POST | `/api/v1/{dataset}/{as_of}/pilot/stop` · `/pilot/replay` | J2, supervisor. Stop; historical replay (labelled mechanics demonstration). |
| GET | `/api/v1/{dataset}/{as_of}/demo-path` | The pinned demo customers and the deterministic rule that chose them. |
| POST | `/api/v1/admin/users/{id}/wa-code` | WhatsApp staff bot, IT Administrator. Issues a one-time access code for a Relationship Manager, Marketing Head or Branch Manager; the code is returned once and only its hash is kept. Audited `wa_code_created`. |
| GET | `/api/v1/admin/wa-codes` · POST `/api/v1/admin/wa-codes/{id}/cancel` | IT Administrator. Codes with status (active, in use, expired, cancelled) and the last three digits of the phone; cancel signs the person out of WhatsApp. No codes are returned. |
| POST | `/api/v1/ai/test` | IT Administrator. Tests the selected provider with a one-word prompt. Returns `ok`, a plain status message and latency when available. Never echoes the key. Audited `ai_test`. |
| GET | `/api/v1/whatsapp/log` | IT Administrator. The last 20 calls the WhatsApp webhook received and what SIGNAL did with each (field names only, never message text or full phone numbers). |
| POST | `/api/v1/whatsapp/bot/practice` | `{text}` or `{reset: true}` → the bot's replies. The in-app practice box: same conversation as WhatsApp, no phone and no Kapso. |
| GET | `/api/v1/{dataset}/{as_of}/reports/{kind}?segment=&currency=&branch=&from=&to=&format=csv` | Run 3. `kind` = `dormancy`, `revenue` or `worklist`. Marketing Head: the whole bank, counts rounded to 5, groups under 10 shown as `null` ("<10"), US dollars to 1,000. Relationship and Branch Managers: their own customers (worklist counts exact). `?options=1` lists the picker values. `format=csv` adds title, notes and source lines, formula-safe. IT Administrator: 403. |
| GET/POST | `/api/v1/{dataset}/{as_of}/campaigns[?leads=1]` | Run 3. List campaigns (Marketing: rounded size only; RM/BM: size and, with `leads=1`, their own matching customers) / create `{name, note, criteria:{segment?, branch?, tier?, stage?, product?}, launch_as_of?, channel?: call\|message\|email, message?}` (channel and wording are suggestions for staff) (start date: one of the dataset's dates, not after `as_of`; a random 10% of matching customers is held back as a control group and never given as leads) (Marketing Head only; audited `campaign_created`). `worklist?enrich=1` adds `campaigns: [name]` per row. |
| GET/POST | `/api/v1/{dataset}/{as_of}/followups[?view=due\|winback\|summary]` | Contact log. POST `{pid, channel: call\|message\|email\|visit, outcome, note?, next_follow_up?, campaign?, contacted_at?, message_text?, simulated?}` (Relationship and Branch Managers, own customers only; audited `followup_logged` without message or note text). `view=due`: the person's open follow-ups. `view=winback`: RM/BM scope, contact outcomes and estimated revenue. `view=summary`: Marketing and Head Office see rounded and suppressed totals. Simulated sends use `outcome: sent`, an SMS or WhatsApp channel and edited message text (up to 600 characters). Opt-outs, 21:00–07:00 CAT quiet hours and a rolling seven-day limit block simulated sends. Past contacts can still be recorded and carry the reasons they fall outside the limits. |
| GET | `/api/v1/{dataset}/{as_of}/merchants` | Synthetic wallet purchase gaps by fictional merchant. Relationship and Branch Managers see only their own customers. |
| GET | `/api/v1/{dataset}/{as_of}/followups/customer/{pid}` | One customer's contact history (own customers only), including ISO/CAT timestamps, message text, simulated status, contact limit flags, response and return outcome. |
| POST | `/api/v1/{dataset}/{as_of}/followups/{id}/done` | Mark a follow-up as done (audited `followup_done`). |
| POST | `/api/v1/{dataset}/{as_of}/campaigns/{id}/close` | Marketing Head. Audited `campaign_closed`. |
| GET | `/api/v1/{dataset}/{as_of}/campaigns/{id}/results` | Viewer, RM, BM, Head Office. What happened to the campaign's customers between its start date and `as_of`: customers who returned (a completed customer-initiated transaction within 30 days of the start) in the campaign group vs the control group, the difference in points, estimated fee revenue of those who came back, staff follow-up (decisions recorded, offers proposed/approved) and a breakdown by alert stage on the start date. Rounded for Marketing and Head Office; `status: "waiting"` when there is no later data date yet. |
| POST | `/api/v1/{dataset}/{as_of}/ai/ask-reports` | Run 3 Ask SIGNAL for managers (Marketing Head, Branch Manager, IT Administrator; AI switch on). `{question}` → the report Gemini chose, its filters, an answer built only from that report's figures, and the report. Customer-level questions from the Marketing Head or IT are refused (audited `ai_refused`). |
| GET | `/api/v1/{dataset}/{as_of}/ai/unusual/{pid}` | Run 3, RM and BM within their portfolio. One or two plain sentences on why the silence is unusual for this customer (grounding and jargon check; template fallback). |
| GET/PUT | `/api/v1/definitions` | Run 1. Effective definitions (dormancy thresholds, tariffs, ZiG rate and read-only contact limits) / IT Administrator edits to definitions (audited `definitions_changed`). |
| GET | `/api/v1/{dataset}/{as_of}/trends` · `/revenue` · `/alerts` | Run 1. Dormancy trend (Management roles), revenue aggregates (data roles), alerts (RM/BM, within their portfolio; stage counts cover their own customers). |
| GET · PUT | `/api/v1/admin/scopes` · `/api/v1/admin/users/{id}/scope` | Run 2, IT Administrator. Each user's branch and relationship-manager name (audited `user_scope_changed`). |

### Who may call what

| Route group | viewer | rm | supervisor | admin |
|---|---|---|---|---|
| Data (datasets, summary, audit, evaluation, worklist, customer, intake, demo path), list/export decisions | ✓ | ✓ | ✓ | – |
| Management (Tab 4) | ✓ | – | ✓ | – |
| Record a decision (Help, Service first, Investigate, Wait) | – | ✓ | ✓ | – |
| Propose a Sell | – | ✓ | ✓ | – |
| Approve or reject someone else's Sell proposal | – | – | ✓ | – |
| Audit log and its export | – | – | ✓ | – |
| User administration | – | – | – | ✓ |
| me, logout | ✓ | ✓ | ✓ | ✓ |

The full matrix (every route × every role, plus unauthenticated) is tested in `src/test/api.test.ts`.

## Unversioned aliases (one release)

`/api/summary`, `/api/worklist` and `/api/customer/{pid}` serve the v1 response for the default dataset and
scoring date (`synthetic_wallet`, `2026-08-31`), with the same authentication and roles. `/api/summary` also
reports `decision_store` (`postgres`, `sqlite` or `memory`). The old unversioned decision routes were removed.

## Data layer behind the API

```
outputs/engine/index.json                      datasets, dates, capabilities, engine version, generated_at
outputs/engine/<dataset>/audit.json            currency audit (ranks, top-K, data-quality checks)
outputs/engine/<dataset>/evaluation.json       periods, Precision@K, PR-AUC windows, published models
outputs/engine/<dataset>/timelines.json        transactions of the display customers
outputs/engine/<dataset>/contact_activity.json completed customer-initiated activity dates for return measurement
outputs/engine/<dataset>/validation_v2.json    pre-registered validation programme (E1–E4)
outputs/engine/<dataset>/intake.json           data intake report (validation summary, capabilities, dates, mapping)
outputs/engine/<dataset>/<as_of>/worklist.json decisions (column-wise encoding; see its `encoding` field)
outputs/engine/<dataset>/<as_of>/summary.json  counts and capabilities at that date
outputs/engine/<dataset>/<as_of>/rhythm.json   rhythm features of the display customers at that date
outputs/engine/<dataset>/<as_of>/management.json  suppressed portfolio aggregates (Tab 4)
```

Built for `synthetic_wallet` at 2026-08-31 (test, default), 2026-05-31 (validation), 2026-02-28 (train) and
2025-12-31 (evidence demo), and for `synthetic_alt` (engineering test only) at its derived dates.

## Product offers (batch, part C)

Engine file `offers.json` per scoring date (engine/offers.py; the fit rules are `product_fits` in engine/decide.py and the
catalogue and rule settings are `products` in config/definitions.json, editable by IT in Settings). Suggested only: staff
propose, a Branch Manager approves, nobody is contacted by SIGNAL.

| Route | Who | What |
|-------|-----|------|
| `GET  /api/v1/:ds/:asOf/offers/customer/:pid` | Relationship and Branch Managers, own customers | Suggested offers with reasons, held-back offers with the reason, status of each proposal |
| `POST /api/v1/:ds/:asOf/offers` `{pid, product, reason?}` | Relationship and Branch Managers | Propose a suggested offer (409 if it is not suggested or already waiting) |
| `GET  /api/v1/:ds/:asOf/offers?view=pending` / `view=team` | Branch Manager | Offers waiting for approval; worklist size and contacts logged per relationship officer |
| `POST /api/v1/:ds/:asOf/offers/:id/review` `{decision: approve\|decline, reason}` | Branch Manager | Approve or decline; never one's own proposal; a reason is needed to decline |
| `GET  /api/v1/:ds/:asOf/offers?view=products` | Marketing Head, Head Office | Per product: customers who fit (rounded to 5, under 10 hidden), their estimated yearly fee revenue, main segment |
| `POST /api/v1/:ds/:asOf/ai/outreach/:pid` with `offer_product` | Relationship and Branch Managers | An AI draft about an approved offer (409 until approved) |
| `PUT  /api/v1/definitions` `{products: {catalogue, settings}}` | IT Administrator | Edit the catalogue; names, descriptions and on/off apply at once, rule settings at the next engine build |

Worklist search: `q` now matches ID, name, branch, segment, product (held or suggested), what to do and the alert stage;
new filters `product` (held) and `stage`. Campaign criteria gain `product` (customers who fit it).

## High-risk report (batch, part E)

`GET /api/v1/:ds/:asOf/reports/highrisk?period=weekly|monthly[&segment][&branch][&format=csv]` (Marketing Head, Relationship
Manager, Branch Manager, Head Office). High-risk = alert stage At risk (silent for two-thirds of the customer's own dormancy
threshold or more, not dormant yet) that reaches the threshold within 7 days (weekly) or 30 days (monthly) of the as-of date;
the list is built at request time from `alerts.json`, so no new engine output is needed. Relationship and Branch Managers get
customer rows for their own portfolio or branch (up to 300, soonest first); Marketing Head and Head Office get totals only
(counts to the nearest 5, groups under 10 shown as <10, US dollars to the nearest 1,000). The Reports screen has a one-click
"High-risk PDF" button that opens the print window for this report.

### Retention landing

`GET /api/v1/{dataset}/{as_of}/retention` is for Relationship and Branch Managers. It returns up to ten scoped customers in engine alert order, `quiet_this_month`, `monthly_revenue_at_risk_usd`, and `missing_risk_figures`. Quiet counts cover current inactivity spells that reached the customer’s configured threshold during the selected scoring month. The engine converts its annual risk estimate to a monthly figure using the same historical cohort rate. Missing estimates remain null. Management and IT receive HTTP 403.


The capabilities route reads `modules.json` and the intake column mapping. It returns no customer or merchant identifiers, profile evidence, or preview figures. A blocked feature reports a kind, the relevant canonical fields and a fix. A null coverage count means the report did not measure coverage. Rebuild older uploads to assess the latest modules. The existing Win-back list continues to use its own response and does not contribute to the capability tally.
