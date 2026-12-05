# SIGNAL and AI

SIGNAL uses AI in two ways.

- **Machine learning in the engine** (Python, no external service): the validation models (XGBoost
  comparison, the pre-registered E1 test), the early-warning rule, the win-back score on `synthetic_rich`, and the
  behavioural **k-means segments**.
- **An optional AI provider on top of the engine** explains, drafts and helps staff find reports. Every action
  comes from `engine/decide.py`. AI output is labelled **“AI draft, check before use”**. The simulator
  adds **“simulated”**. When a request fails or a provider awaits setup, SIGNAL uses a deterministic
  template and shows **“AI unavailable, showing standard text”**.

## Providers

Set `SIGNAL_AI_ENABLED=true` to enable the selected provider. `SIGNAL_AI_PROVIDER` defaults to `caimex`.
An invalid provider value leaves AI generation unavailable.

| Provider | Configuration | Status |
|---|---|---|
| CAIMEX | `CAIMEX_BASE_URL`, `CAIMEX_API_KEY`, `CAIMEX_MODEL_SMALL`, `CAIMEX_MODEL_STRONG` | OpenAI-style chat API: `POST {base}/chat/completions`, bearer key, tool calls and `usage` decoded. Defaults: base `https://api.caimex.ai/v1`, `mistral-small-2603` (small) and `mistral-large-4-0` (strong), prices from the public catalogue; each can be overridden by env. Only `CAIMEX_API_KEY` is required. Mocked-contract tests pass; a live call needs the key. |
| Gemini | `SIGNAL_AI_PROVIDER=gemini`, `GEMINI_API_KEY`, optional `GEMINI_MODEL` | Optional Google Gen AI SDK provider. Its existing model default is `gemini-3.8-flash`, configurable if the account uses a different model. |
| Simulator | `SIGNAL_AI_PROVIDER=simulator` | Deterministic offline responses, with no provider keys or network calls. |

The [internal CAIMEX contract](../src/server/ai/caimex-contract.ts) receives a task, the selected model,
allowlisted input and generation options. The builder will construct an authenticated request within the
configured HTTPS origin and decode the documented response. It currently returns no builder, so supplying
environment variables alone cannot make a CAIMEX call.

The owner needs to provide:

- The base HTTPS URL and exact generation endpoint path and method.
- The authentication scheme and a credential through the deployment secret settings, with account or project requirements if applicable.
- Supported small and strong model identifiers.
- Request and response schemas or working examples, including structured outputs, errors and usage fields.
- Input and output token prices and billing currency if the panel should show a live cost estimate.

Small and strong are SIGNAL routing tiers. They are assigned to actual CAIMEX models only when configured.
The [routing table](../src/server/ai/routing.ts) explains the trade-offs. In **IT Administrator → Settings → AI usage**,
staff can test the selected provider and see per-task usage from the latest AI audit events. Simulated token
counts use an approximate character count and cost zero. Live cost is unavailable without reported usage and
operator-configured USD per million input and output tokens. Use `CAIMEX_SMALL_INPUT_USD_PER_MILLION`,
`CAIMEX_SMALL_OUTPUT_USD_PER_MILLION`, the same fields with `STRONG`, or
`GEMINI_INPUT_USD_PER_MILLION` and `GEMINI_OUTPUT_USD_PER_MILLION`.

External providers only receive synthetic dataset context. Organisation datasets use local templates or
  the offline simulator. See [prompt design](PROMPT_DESIGN.md) and [safety](SAFETY.md).

## Features

| Feature | Where | Roles | What the provider gets | Automated check |
|---|---|---|---|---|
| Case note | Customer drawer → AI explanation | viewer, rm, supervisor | the decision facts (below) | grounding check |
| Outreach draft | Drawer → Record a decision (Help, Service first, Sell) | rm, supervisor | the action's purpose and, for Sell, the suggested product | content filter |
| Ask SIGNAL | Tab 3 → Worklist | viewer, rm, supervisor | the masked question, plus the dataset's filter vocabulary (segment and branch names) | schema validation of the tool call |
| Portfolio briefing | Tab 4 Management | viewer, supervisor | management.json and drift.json aggregates; suppressed cells are passed as "<10" | grounding check |
| Segment names | Tab 4 → Behavioural segments | viewer, rm, supervisor | centroid statistics only (medians, sizes, action mix) | grounding check |
| AI quality panel | IT Administrator → Settings | admin | — (it reads `outputs/engine/ai_eval.json`) | — |
| "Unusual for them" explanation | Customer profile → Risk now | rm, supervisor (own portfolio) | days silent, usual gap, overdue ratio, segment, evidence | grounding check + no jargon (model, score, probability, calibration) |
| Ask SIGNAL for managers | Marketing Head overview, Branch overview | viewer, supervisor, admin | the masked question and the dataset's segment, branch, currency and month lists | the function call must name one report and only listed values; figures come from the report |

- **Case note:** 3-5 sentences on why the customer is listed, what the evidence says, what the gates mean, and
  what to check before acting.
  - The prompt rules: use only the supplied facts; no speculation about the customer's life or reasons; no
    promises; say so when the evidence is limited; say so when a component is experimental.
- **Outreach draft:**
  - Languages: English, Shona, Ndebele. Non-English drafts carry "Machine translation: have a fluent speaker
    check before use".
  - Channels: SMS or WhatsApp (at most 320 characters), or a short email (at most 1,200 characters).
  - Staff review and edit drafts. A customer send in SIGNAL logs a simulation. Edited text stays in the
    scoped contact log or the decision record. The audit entry stores operational metadata.
- **Ask SIGNAL:**
  - Structured function calling. The model can call only one tool, `query_worklist(filters)`, whose schema mirrors
    the worklist API: action, risk_band, segment, tier, early_warning, branch, province, recency_min/max,
    overdue_min/max, behaviour_segment, order, size ≤ 50.
  - SIGNAL validates the call. Unknown keys, values or tools, and a page over 50, are rejected; it then retries
    once with a stricter prompt, and after that uses the keyword fallback.
  - SIGNAL runs the filters through the existing worklist API: same validation, the selected dataset and date,
    the role check, and pilot holdout hiding.
  - The result shows "Interpreted as: …" with the exact filters, which the user can edit or remove and re-run
    (without AI).
  - There is no SQL and no answer from model knowledge. A question that cannot be mapped gets a message with
    suggested filters.
  - Province is not in the current datasets' worklist rows, so a province filter is refused with a message.
- **Briefing:** 150-250 words. It can be exported as text.
- **Ask SIGNAL for managers (Run 3):** The provider chooses one of the allowlisted report functions and its filters. SIGNAL runs the report itself and writes the
  answer from the report's figures, so the answer always equals the Reports screen. The Marketing Head and the
  IT Administrator get totals only: a question about individual customers is refused and audited. A Branch
  Manager's revenue and worklist answers cover their branch.
- **Case notes, outreach drafts and the unusual-silence explanation** refuse a customer outside the user's
  portfolio or branch (403), the same rule as the customer endpoint.

## Exactly what can reach a provider

Two allowlist serializers (`src/server/ai/facts.ts`) build every request. Anything not listed is dropped, every
field is type-checked, and the result is refused if a value looks like an email, a phone number or an account
number, or if an identifier is not a pseudonym.

- **Decision facts (case note):**
  - as_of, action, rule_id, reason. The customer reference stays in the server audit and cache.
  - gates (name, passed, detail)
  - risk_band, early_warning, recency_days, usual_gap_days, overdue_ratio, evidence
  - segment, tier, products_held, usd_activity_90d (90-day USD activity total), suggested_product
  - behaviour_segment, experimental, activity_window_days
- **Outreach:** only the purpose of the action and, for Sell, the product name. No scores, no pid.
- **Aggregates (briefing, segment names):**
  - Rounded, suppressed management cells, with suppressed cells passed as the string "<10".
  - Lists of pseudonyms are removed.
- **Never sent:** raw transaction rows, names, phone numbers, emails, addresses, raw customer ids, balances, or
  the 90-day outcome.

Tests: `src/test/ai.test.ts` ("allowlist serializer").

## Guardrails and checks

- **Grounding check** (`src/server/ai/grounding.ts`). It runs after every case note, briefing and segment
  description:
  - Every number in the text must appear in the input facts. Formatting differences are allowed: 67 vs 67.0,
    $1,234 vs 1234, 45% vs 0.45, and a fact rounded to the precision written.
  - Every pseudonym and date mentioned must be in the facts.
  - An action or rule name other than the decision's own fails, when it is used as a label (quoted, or
    capitalised mid-sentence).
  - If the check fails, the request is retried once with a stricter prompt. If it fails again, the template is
    shown. A pass shows **"Facts verified ✓"**.
- **Outreach filter.** A draft is rejected if it contains:
  - any pseudonym-shaped text;
  - digits equal to an internal score (recency, usual gap, overdue ratio, USD activity, segment);
  - internal rule names or the labels "Service first" / "Investigate";
  - a banned word: churn, risk score, risk band, algorithm, flagged/flag, AI, artificial intelligence,
    machine learning, model, score, monitoring, overdue ratio, early warning, worklist, SIGNAL.
- **Audit:** every AI request writes an `ai_call` event (Audit log, supervisor) with:
  - the user, feature and pid (if any);
  - the model id, latency, prompt and response token counts and number of attempts;
  - whether it was cached, whether it fell back, why, and whether the check passed.

  The prompt and the customer facts are never logged.
- **Rate limit:** 30 AI requests per minute per user (HTTP 429 after that).
- **Cache:** results are cached in memory by (feature, pid, dataset, as_of, engine_version, model), plus the
  language and channel for drafts. Only results that passed their check are cached.

## Behavioural segments (k-means, engine)

`engine/segments.py`, written to `outputs/engine/<dataset>/segments.json` by `python -m engine build` (or
`python -m engine segments`).

- **Features:** recency, median gap, IQR of gaps, events in 90 days, log(1 + USD value over 90 days), and
  products held, all at the scoring date and standardised. A channel-mix share would be used if a dataset had
  one; none does.
- **Choosing k:** k is chosen in 3..7 by silhouette score on the train date. The sample and the seed are fixed
  (seed 20261120).
- **Fitting:** the scaler and model are fitted on the train date and applied unchanged to the other dates, so
  segment numbers mean the same thing everywhere.
- **Stability:** the adjusted Rand index between models fitted separately on the validation and test dates.
- **Results:**

  | Dataset | Chosen k | Silhouette | ARI | Label |
  |---|---|---|---|---|
  | synthetic_alt | 3 | 0.279 | 0.858 | engineering test |
  | synthetic_rich | 6 | 0.241 | 0.627 | engineering test |

- **Display:** these are descriptive segments, not a prediction. Sizes and medians of groups under 10 customers
  are suppressed.
- **Names:** Gemini names segments from the train-date centroid statistics only. Without AI they are
  "Segment 1..k" with their statistics.

## Evaluation (`tests/ai_eval`, `npm run ai:eval`)

- **Case set:** 40 fixed, pseudonymised evaluation cases, stored as allowlisted fact JSON only. They are chosen
  deterministically from strata of date × action × evidence level × early warning, so they cover all five
  actions, Adequate, Limited and Insufficient evidence, early-warning cases and failed gates.
- **Questions:** 20 Ask SIGNAL questions with the expected filters.
- **What the optional Gemini run measures** (with `SIGNAL_AI_PROVIDER=gemini`, AI enabled and a key):
  - case-note grounding pass rate (and first-attempt pass rate);
  - outreach drafts that broke a rule before retry;
  - fallback rate;
  - average latency;
  - Ask SIGNAL exact-match rate.

  It writes `outputs/engine/ai_eval.json`, which the AI quality panel reads after the next build.
- **Without a key** the Gemini metrics are recorded as **"not run"**, never estimated.
- **Measured without AI:** the deterministic keyword fallback matched 14 of the 20 expected filter sets (70%).
- **Optional live smoke test:** `src/test/ai-live.test.ts` runs one grounded case note against the real API,
  with `SIGNAL_AI_PROVIDER=gemini`, `SIGNAL_AI_ENABLED=true` and `GEMINI_API_KEY` set.

## Running the AI features

Use the gitignored `.env.local` for local development or Render's service environment for deployment.
With the master switch off the standard summaries, fixed guide and report keyword routing remain
available. Named AI routes return 503 and segments have numbered names. The simulator is the offline
option for demonstrating all requested AI tasks. Existing staff WhatsApp remains its own integration.

Real organisation data needs the organisation's data-protection review before any use with an
external provider. Raw account records and unrestricted identifiers are outside the provider inputs.
The audit records provider, model, usage, latency and outcome. Credentials and prompts are excluded.

## General questions (Ask SIGNAL and the WhatsApp staff bot)

When no report fits a question (and it is not a greeting or thanks), the selected provider may answer it in plain words, so staff can
ask anything (`src/server/ai/ask-general.ts`). Guardrails: it is given a short description of SIGNAL and its definitions
(no customer data, no figures from the bank's data); an answer that states a money amount or percentage not in that
description, or a customer identifier, fails the check, is retried once more strictly, and then falls back to the help
text. Questions for individual customers are still refused for Marketing Head, Head Office and IT before any AI call.
General answers carry the AI draft label and say that they are outside SIGNAL’s figures and audited like every AI call
(feature `ask_general`). With AI off, the help text with the role's example questions is shown.

Example questions are different for every role and screen (`src/lib/signal/ask-examples.ts`); the WhatsApp bot uses
the same lists.
