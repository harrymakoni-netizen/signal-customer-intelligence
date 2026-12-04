# Econet E-Novate marks evidence

The table follows the 2026 Tertiary rubric. The demonstration uses only synthetic data and simulated customer contact. [Official Devpost rubric](https://econet-e-novate-hackathon-2026.devpost.com/rules)

| Criterion | What changed | Evidence a judge can see | Honest gap |
|---|---|---|---|
| 1. CAIMEX integration and prompt design · 25 | One adapter interface, CAIMEX selected by default, Gemini and simulator options, small and strong routing tiers, checked drafts and fallback. | IT **AI usage**, **Draft message**, [prompt specifications](../PROMPT_DESIGN.md), simulator and request-builder contract tests. | Live CAIMEX access and wire contract are pending. Token and price reporting for live CAIMEX is unverified. |
| 2. Real-world usefulness · 20 | The default Zimbabwe wallet covers USD, ZWG, agents, merchants, urban and rural settings and common transaction types. Impact shows risk, contact, returns and a merchant purchase gap. | [Wallet preset](../WALLET.md), **Impact**, and the engine-to-API parity checks. After a fresh seed the demo RM’s portfolio reported 12 contacted, 7 returned and US$63 estimated yearly fees from returned customers. All three figures are simulated. | The fixture measures an observed return after a simulated contact. It cannot establish how often real customers would return or the causal effect of contact. A control-group comparison appears when a campaign has one. |
| 3. Technical execution and reliability · 20 | Health, IT system status, safer upload validation, bounded provider calls, a synthetic reset and offline providers. | [Reliability checks](../RELIABILITY.md), [deploy procedure](../DEPLOY.md), engine and app tests, local health and passwordless entry. The reset seeded 40 simulated contacts in 16.2 seconds. | Render remains unverified. Local Docker ran out of Cloud storage after the dependency stage started. Live staff WhatsApp is untested and retries only an explicit HTTP 429 to avoid a duplicate delivery on an uncertain response. |
| 4. Frontend application · 15 | The wallet RM home shows quiet customers this month, monthly fees at risk, and the engine’s top ten. The existing contact log opens near the top of the profile. | Headless Chromium at 390 px exercised keyboard focus, opening one customer, drafting, editing, simulated send and saved history. The sampled wallet text contrast was at least 6.45:1. The scoped API test verifies engine order and totals. | The tested three-action journey is on the wallet preset. The browser check used a fixed daytime clock and no external requests. There has been no usability study with officers. |
| 5. Safety and responsible behaviour · 10 | Server scope, audit of successful profile views and contacts, prompt masking, organisation-data boundary for external AI, opt-out, quiet hours and a rolling seven-day gap. | [Safety note](../SAFETY.md), IT audit view, role, outreach privacy and contact boundary tests, blocked send reasons in the contact log. | A real organisation needs its data-protection review, live fairness evaluation and review of remaining free-text risks. No per-customer probabilities appear. |
| 6. Presentation and demo · 10 | Offline one-click entry to a seeded wallet with three- and five-minute walkthroughs, judge Q&A and submission copy. Verified in a fresh source copy with installed dependencies and no database. A repeated seed added zero duplicate contacts. | [Demo script](../DEMO_SCRIPT.md), [15 judge questions](../QA.md), [Devpost text and screenshot list](../DEVPOST.md). | Screenshots, the recorded video and submission are pending. Public rules did not specify a video limit, repository visibility, multiple-team eligibility, or the treatment of prior work. |

## Checks and baseline history

The fresh source checkout had no npm lockfile, so the initial `npm ci` could not run. The approved install uses the committed `bun.lock`. The original sandbox test failed without a gitignored bank cache. The separate sandbox-test commit re-created a deterministic synthetic dataset and tested the same role, validation, four-eyes, state and audit assertions. The Help counts came from engine outputs. The original bank-specific exact-value baselines remain on the source branch. On this branch synthetic reproducibility and API-to-engine checks replace those baselines.

The original JavaScript run had ten skipped tests.

| Count | Tests | Reason |
|---|---|---|
| 3 | Upload wizard role permissions, rejection of wrong type/path/size, and the CSV wizard-to-CLI worklist comparison. | A local synthetic CSV pair was absent. The suite now generates those files in a temporary directory and all three run. |
| 4 | Postgres audit immutability, pseudonym checks, idempotent SQLite copy, and concurrent and repeatable migrations. | Require a test database via `SIGNAL_TEST_DATABASE_URL`. |
| 2 | AI evaluation fixture regeneration and the live AI evaluation that writes its report. | Opt-in via `AI_EVAL_GENERATE` and `AI_EVAL` respectively. |
| 1 | Live Gemini grounding check. | Requires `SIGNAL_AI_ENABLED=true`, selection of Gemini and a valid provider key. |

The application gate was green with 417 passed and 7 documented skips. TypeScript and the production build passed. The final engine run had 282 passed and one documented skip.

The Python legacy raw-input check remains skipped because the historical competition files are absent. The browser demonstration did not use that dataset.

## Tasks for the human

- Provide the CAIMEX HTTPS base URL and exact generation endpoint and method, authentication scheme, account or project requirements, credential through secure configuration, small and strong model IDs, and request, response, error, structured-output and token usage schemas. Supply input and output token prices and billing currency for the cost panel.
- Confirm Tertiary eligibility and the organisers’ treatment of prior work, video length, repository access, and team membership rules. Disclose the pre-existing SIGNAL work and the branch changes. [Public rules](https://econet-e-novate-hackathon-2026.devpost.com/rules)
- Verify the target Render service if you plan to show it. Run the cold-start and pre-demo checks and retain the local offline fallback. [Deployment procedure](../DEPLOY.md)
- Capture the screenshots and record the demo video. [Capture list](../DEVPOST.md) · [Walkthroughs](../DEMO_SCRIPT.md)
- Submit on Devpost by **Tuesday 8 December 2026, 14:00 CAT**. [Event and submission page](https://econet-e-novate-hackathon-2026.devpost.com/)
