# SIGNAL: build for the Econet E-Novate Hackathon marking scheme

Paste this into Claude Code on the `neutral-wallet` branch, AFTER the wallet, logo-revert and any-organisation prompts (or merge its parts into them). It does not replace them. It adds what the judges score.

## Context (read first)

Econet E-Novate Hackathon 2026, Devpost. Deadline: Tue 8 Dec 2026, 2:00 pm CAT. Expo 8-9 Dec at HICC, Harare. Team is 2-5 Zimbabwean citizens. We enter the Tertiary category.

Tertiary marking (100 marks):
1. CAIMEX Integration and Prompt Design: 25
2. Real-World Usefulness: 20
3. Technical Execution and Reliability: 20
4. Frontend Application (how easily the user completes the main task): 15
5. Safety and Responsible Behaviour: 10
6. Presentation and Demo: 10

CAIMEX is Econet/Cassava's multi-model AI platform (access to many open-weight and commercial models through one interface, paid in tokens). The page says "Build on CAIMEX". It is the largest single item, and today SIGNAL uses Gemini. Fixing that is the first job.

Do not invent facts about CAIMEX. If you cannot find its API details in the repo or docs/, STOP that part, build the adapter below against a clearly labelled interface, and list in "Tasks for the human" exactly what you need (base URL, auth method, model names, request format).

## Part 1. CAIMEX integration (25 marks)

1. Create one AI adapter module with a single interface (`generate(task, input, options)`). Providers: `caimex` (default for this build), `gemini`, `simulator` (fixed, offline, for tests). Selected by `SIGNAL_AI_PROVIDER`. Keys only from environment variables, never in the repo.
2. CAIMEX adapter reads `CAIMEX_BASE_URL`, `CAIMEX_API_KEY`, `CAIMEX_MODEL_*`. Use a configurable request builder so it can match their real format once we have the docs.
3. Task-to-model routing: use a small, cheap model for short jobs (reason-for-alert, message drafts) and a stronger model for longer jobs (customer summary, weekly report narrative). Make the routing a visible config table (task, model, why). CAIMEX's selling point is choosing the cheapest model that does the job, so show that choice and a per-task token count and cost estimate in an "AI usage" panel for IT.
4. Prompt design, written down and versioned in `prompts/` (one file per task) with: role, the exact data fields passed in, rules (use only the supplied numbers, no invented figures, no promises of approval or rates, plain English, under N words), output format (JSON for anything the UI parses), and one good and one bad example. Add `docs/PROMPT_DESIGN.md` explaining each prompt and why.
5. Prompt tests: for each prompt, a test with fixed input and checks that the output has required fields, contains only supplied numbers, and refuses blocked offers. Run against the simulator in CI and against CAIMEX on demand.
6. AI always has a fallback: if CAIMEX is slow or down, show the plain template text and a small "AI unavailable, showing standard text" note. Nothing breaks.
7. AI tasks to ship (keep to these, each visibly useful): (a) "why this customer is at risk" in two sentences; (b) draft WhatsApp or SMS message for the RM to edit; (c) weekly/monthly report narrative; (d) ask-a-question box over the organisation's own aggregate numbers (read-only, answers cite the figures shown).
8. Label every AI output "AI draft, check before use". The AI never sends anything and never changes data.

## Part 2. Real-world usefulness (20 marks)

The devpost write-up must say: WHO faces the problem, HOW they handle it today, WHAT SIGNAL helps them do. Build the product so each is demonstrable.

1. Primary user for the demo: a mobile-wallet or bank retention officer at a provider like Econet's EcoCash-type business. Their main task: open the app, see who has gone quiet and how much monthly revenue that puts at risk, pick the top customers, send a message. Make that path as short as possible (see Part 4).
2. Zimbabwe context in the sample wallet preset: USD and ZWG, agents and merchants as customer types, airtime, bill payment, P2P, cash in/out, and a rural/urban split. All synthetic, all labelled synthetic.
3. SME angle (also helps if judges look at the SME category): a merchant view showing a merchant's customers who stopped buying. Keep it small.
4. A "Impact" slide/page with the headline numbers from the demo scenarios (revenue at risk, recovered in the scenario), clearly marked as simulation.

## Part 3. Technical execution and reliability (20 marks)

1. A health endpoint and a status page for IT showing: database, AI provider, messaging gateway, last data load, and last error.
2. Every external call (AI, messaging) has a timeout, one retry, and a clear user-facing error. No stack traces on screen.
3. Input validation on the upload wizard; clear plain-English errors (wrong columns, truncated file, empty file, unknown currency).
4. Seed data loads in under a minute and the app starts reliably from a clean database. Add `npm run demo:reset`.
5. Tests: unit tests for the dormancy and revenue logic, API tests for the role rules, and the prompt tests. A short `docs/RELIABILITY.md` listing what we tested and what we did not.
6. Deployment: confirm Render (or Vercel plus Postgres) deploys cleanly, with a cold-start note and a keep-warm check before the demo. Record the exact steps in `docs/DEPLOY.md`.
7. Offline-safe demo mode: `DEMO_MODE=1` forces simulators for AI and messaging so the demo works with no internet.

## Part 4. Frontend: easy main task (15 marks)

1. Landing screen for the retention officer shows three things only: customers gone quiet this month, revenue at risk, and the top 10 to call today.
2. From the top-10 list: one click opens the customer, one click drafts the message, one click sends (simulator) or logs the call. Count the clicks and keep it to three.
3. Works on a phone-sized screen (agents and officers use phones). Check at 390 px wide.
4. Plain words, no jargon, no unexplained abbreviations. A first-time user should finish the main task without help; add a 3-step first-run hint.
5. Accessibility basics: contrast, labels on inputs, keyboard focus.

## Part 5. Safety and responsible behaviour (10 marks)

Add `docs/SAFETY.md` and make the product match it:
1. Data: all demo data synthetic; real organisation data would stay inside the organisation's environment; role-based access (who sees profiles); audit log of who viewed or messaged a customer.
2. Zimbabwe context: refer to the Cyber and Data Protection Act as the law to comply with, without claiming we are certified or legal advice. Say real use needs the organisation's data-protection review.
3. Customer contact: respect opt-out, quiet hours, and a daily contact limit per customer; show these in the message flow.
4. AI risks: AI drafts only, human approval, no invented numbers, no credit or approval promises, blocked-offer reasons enforced in code not by the model, prompts reviewed for leakage of personal data (send only the fields needed; mask phone numbers and national IDs in prompts).
5. Fairness note: the model does not use protected attributes; list the fields used.
6. Limits stated plainly: fitted model did not pass calibration so no per-customer probabilities; "works for any organisation" means configurable and tested on synthetic data only.

## Part 6. Presentation and demo (10 marks)

1. Add `docs/DEMO_SCRIPT.md`: a 3-minute and a 5-minute walkthrough (the video is 2-5 minutes in last year's rules; check this year's). Order: who has the problem, how they cope today, SIGNAL's one main task, the AI step (CAIMEX shown), safety, impact.
2. Add `docs/QA.md` with 15 likely judge questions and short honest answers (why CAIMEX, why this model, data privacy, what is real vs simulated, how it scales, what you would do next).
3. Add `docs/DEVPOST.md`: the full write-up text (problem, who, today's workaround, solution, how we use CAIMEX and why, safety, what's simulated, what's next) and a screenshot list to capture.
4. Seed a one-click demo path that works every time.

## Rules

- Branch `neutral-wallet` only. Commit after each part. No push to main.
- Do not claim real EcoCash, Econet or CAIMEX integration unless it genuinely works with real credentials. Where it is simulated, say "simulated" in the UI and docs.
- Use neutral wallet and bank naming throughout.
- At the end write `docs/run-reports/econet-marks.md`: for each of the six criteria, what changed, what evidence a judge can see, and what is still weak. Be honest about gaps.

## Tasks for the human (Harry)

- Get CAIMEX access: sign-up, API key or tokens, base URL, docs, model list. This is the most important item.
- Read the full rules page (the "View full rules" link) for: the work-created-during-the-hackathon wording, video length, repo requirements, whether one person can be on two teams.
- Confirm Tertiary vs SMEs for this team.
- Capture screenshots and record the demo video.
- Submit on Devpost before Tue 8 Dec, 2:00 pm CAT. Aim to submit by Mon night.
