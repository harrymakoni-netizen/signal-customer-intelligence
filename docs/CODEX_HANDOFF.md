# SIGNAL: handoff for Codex

For the person (or agent) continuing SIGNAL in Codex. Read `AGENTS.md` first (Codex reads it from the repo root
automatically), then this file, then `docs/ECONET_PROMPT.md` (the task: rebuild SIGNAL for the Econet E-Novate
Hackathon marking scheme; deadline Tue 8 Dec 2026, 2:00 pm CAT).

## 1. Decisions the owner must make BEFORE Codex starts

The Econet prompt and `AGENTS.md` disagree. Codex will follow `AGENTS.md`, so settle these first and edit
`AGENTS.md` to match (Codex should not edit its own rules).

| # | Conflict | Why it matters |
|---|---|---|
| 1 | `AGENTS.md`: "no other cloud database or external service except the optional Google Gemini API". The prompt makes **CAIMEX** the default AI provider. | Add CAIMEX to the allowed services, or Codex will refuse or work around it. |
| 2 | The prompt says "No BancABC anywhere". `AGENTS.md`, the README, the `bancabc_2026` dataset and many tests are BancABC-specific. | Decide: strip BancABC from the new branch (the prompt's intent), or keep it on `main` and only rebrand on the new branch. The competition data (`data/raw`, `*.parquet`) must still never enter git. |
| 3 | The prompt wants "draft WhatsApp or SMS for the RM to edit" and "one click sends (simulator)". The owner earlier **removed customer WhatsApp messaging** (WhatsApp is staff and management only; the customer routes return 410). | Decide whether the wallet build reinstates customer messaging in simulator mode only. Nothing may contact a customer automatically. |
| 4 | The prompt asks for opt-out, quiet hours and a daily contact limit per customer. None exist yet. | New feature, new rules. Decide who sets the limits (IT settings). |
| 5 | `AGENTS.md` says Vercel hosts production; the live app actually runs on **Render** (`render.yaml`, auto-deploys on merge to `main`). | Fix `AGENTS.md` so Codex deploys the right way. |
| 6 | The prompt says "branch `neutral-wallet` only, no push to main". That branch does not exist yet. | Create it from `main`: `git switch -c neutral-wallet origin/main`. |
| 7 | The prompt assumes "the wallet, logo-revert and any-organisation prompts" were run first. They are not in this repo. | Either paste them to Codex first, or tell it to skip them. |

Also from the prompt's own "Tasks for the human": CAIMEX credentials, base URL, auth method, model names and request
format. Without them Codex can only build the adapter against a labelled interface. Do not let it guess at CAIMEX's API.

## 2. Setup

```sh
git clone <repo> && cd signal-customer-intelligence
git switch -c neutral-wallet origin/main          # see decision 6
npm ci                                            # bun.lock is the lockfile; npm works as a fallback
make venv                                         # Python venv with the engine's dependencies (Python 3.13)
cp .env.example .env                              # then fill it in; never commit .env
```

Minimum `.env` for local work: `SIGNAL_SESSION_SECRET` (32+ random bytes). Optional: `SIGNAL_AI_ENABLED`,
`GEMINI_API_KEY`, `WHATSAPP_MODE` (`simulator` default), `SIGNAL_DEMO_OPEN` and `SIGNAL_DEMO_SWITCH` (presentation only).
Secrets live only in env files or the host's settings: never in git, logs or code.

If Codex runs in a cloud sandbox: it needs Node 22 and Python 3.13, a setup step that runs `npm ci` and `make venv`,
and network access only for package installs. Check the sandbox's network setting; tests and the build need none.

## 3. Commands

| Task | Command |
|---|---|
| App tests | `npm test` (vitest, about 400 tests, 1 to 2 minutes) |
| Type check | `npx tsc --noEmit` |
| Lint | `npx eslint .` |
| Production build | `npm run build` (this also regenerates `src/routeTree.gen.ts`, which is committed) |
| Engine tests | `.venv/bin/python -m pytest -q` (297 tests, about 5 minutes) |
| Rebuild one dataset's engine outputs | `.venv/bin/python -m engine build --dataset datasets/<name>.yaml` (also `engine revenue` and `engine profiles`) |
| Local production server | `NITRO_PRESET=node-server npx vite build`, then `SIGNAL_DEMO_OPEN=true SIGNAL_SESSION_SECRET=<random> PORT=3126 NODE_ENV=production node .output/server/index.mjs` |
| New users | `npm run user:add`, `npm run user:demo` |

`AGENTS.md` requires `npm test`, `npx tsc --noEmit` and `npm run build` to pass before anything goes to `main`.

## 4. Architecture in one page

- **One data layer.** `engine/` (Python) writes `outputs/engine/<dataset>/<as_of>/*.json` plus `index.json`. The app reads
  it only through API v1 (`src/server/api-v1.ts`, documented in `docs/API.md`). Never hand-edit engine outputs and never add
  static data files for the UI. Dataset configs are `datasets/*.yaml`; decision rules live only in `engine/decide.py`.
- **App.** TanStack Start (Vite + Nitro). Screens in `src/components/signal/`, server code in `src/server/`, file routes in
  `src/routes/api/v1/...`. Every route is role-checked in `src/server/routes.ts` (`protect(req, ROLES, handler)`).
- **Roles.** `rm` Relationship Manager, `supervisor` Branch Manager, `viewer` Marketing Head, `executive` Head Office,
  `admin` IT Administrator. Names are in `src/lib/signal/role-names.ts`; each role's menu is `NAV_BY_ROLE` in
  `src/components/signal/Shell.tsx`.
- **State.** Staff decisions and settings go through the store in `src/server/security/store.ts`: Postgres when
  `DATABASE_URL` is set, else SQLite at `data/signal.db`, else in-memory (demo banner). Small JSON features use the settings
  key-value store (`offer_proposals:<dataset>`, `campaigns:<dataset>`, `followups:<dataset>`).
- **AI.** `src/server/ai/`. `client.ts` talks to Gemini; `service.ts` / `features.ts` run each feature through `runFeature`
  (cache, audit, grounding check, template fallback). This is where the **provider adapter** the Econet prompt asks for
  belongs: add `caimex` and `simulator` providers behind one interface and route by `SIGNAL_AI_PROVIDER`. Keep the labels
  and fallbacks (`TEMPLATE_LABEL`, `FAILED_LABEL`, `LIMIT_LABEL`, `SLOW_LABEL`). See `docs/AI.md`.
- **Privacy rules that tests enforce.** Counts rounded to 5, cells under 10 suppressed, totals only for Marketing Head and
  Head Office, IT never sees a customer, no customer IDs in management output, audit log never stores note or question text.

## 5. What already exists that the Econet marking scheme rewards

| Criterion | Already in the repo | Gap |
|---|---|---|
| CAIMEX integration (25) | Gemini behind `runFeature`, grounding checks, labels, template fallback, an AI quality panel for IT | No provider adapter, no CAIMEX, no per-task model routing table, no token and cost panel, no `prompts/` folder or `docs/PROMPT_DESIGN.md`, no prompt tests |
| Real-world usefulness (20) | Ranked "who to contact", revenue at risk, win-back list, product fit, campaigns with a control group, contact log and follow-ups | No wallet and agent/merchant preset, no Zimbabwe wallet synthetic data, no merchant view, no Impact page |
| Technical reliability (20) | About 400 app and 297 engine tests, health endpoint, upload wizard with validation, tolerant fallbacks everywhere | No status page for IT, no `npm run demo:reset`, no `DEMO_MODE=1`, upload validation misses blank or impossible dates, unknown currency, orphan customers and duplicate customer rows, no `docs/RELIABILITY.md` |
| Frontend (15) | Role homes, search, prev/next, Ask SIGNAL widget | Not checked at 390 px wide, no 3-step first-run hint, no 3-click main task |
| Safety (10) | Four-eyes approval, append-only audit, strict role checks, privacy rounding, AI never decides or sends | No `docs/SAFETY.md`, no opt-out, quiet hours or contact limit, no masking of phone numbers or IDs in prompts, no fairness note |
| Presentation (10) | `docs/DEMO.md`, walkthrough and Q&A drafted in chat (not in the repo) | No `DEMO_SCRIPT.md`, `QA.md` or `DEVPOST.md` in the form the prompt asks for |

## 6. Gotchas learned the hard way

- **Never invent figures or data.** No generated or placeholder rows; missing evaluation values stay "unavailable".
- `vite build` rewrites `src/routeTree.gen.ts`. If you add a route file, run a build before `tsc`, then commit the file.
- Role helpers in `src/test/helpers/auth.ts` have no Head Office user; test Head Office through the Marketing Head's routes.
- `src/test/api.test.ts` has an access matrix per route. Changing who may call a route means updating it.
- The "credentials scan" test in `api.test.ts` can fail intermittently in a full run and pass on re-run (not fixed).
- A keyword router (`src/server/ai/ask-reports.ts`) answers Ask SIGNAL when the AI is off or at its limit. Fixed guide answers
  are in `src/server/ai/ask-guide.ts`. A test (`src/test/ask-examples.test.ts`) presses every suggested question.
- Do not set `ssr.external` or `resolve.external`, and do not add response compression (see `AGENTS.md`).
- Render's free plan cold-starts; open the site a few minutes before a demo.
- Turn `SIGNAL_DEMO_OPEN` off after any presentation: it lets anyone with the link in as a demo account.

## 7. Suggested order for the four days left

Each step ends with `npm test`, `npx tsc --noEmit` and `npm run build` passing, then a commit on `neutral-wallet`.

1. **Day 1:** the AI provider adapter with the `simulator` and `gemini` providers (works with no credentials), the routing
   table, the `prompts/` folder and prompt tests. Add `caimex` as soon as the credentials and request format are in hand.
2. **Day 1 to 2:** wallet preset and synthetic data (clearly labelled synthetic), then the three-click landing screen and the 390 px check.
3. **Day 2 to 3:** safety (`docs/SAFETY.md`, opt-out, quiet hours, daily limit, masking), the IT status page, `demo:reset`,
   `DEMO_MODE=1`, and the missing upload checks.
4. **Day 3 to 4:** `DEMO_SCRIPT.md`, `QA.md`, `DEVPOST.md`, the run report `docs/run-reports/econet-marks.md`, screenshots, a
   keep-warm check on the deployed site, and the Devpost submission **before Mon night**.

## 8. Where things stand today

`main` holds everything built so far (the BancABC build): five roles, win-back list under Relationship and Branch Managers,
audit log under IT, campaign results with a 10% control group, contact log and follow-ups, Ask SIGNAL guide, WhatsApp staff bot.
Open issues: see the gaps table above, plus a Kapso document-sending path that was never tested live and a Head Office
Early-warning figure on the demo bank (300) that differs from the alerts total (350).
