# SIGNAL – project rules

SIGNAL is a TanStack Start app (Vite + Nitro) deployed on Vercel. Pushing to
`main` deploys production at https://signal-customer-intelligence.vercel.app;
other branches get preview deployments. Vercel Authentication (team login) protects
every deployment; do not change Vercel protection, domains or project settings. BancABC-derived
records must not be put on any publicly accessible service without the bank's written authorisation.
The competition data (data/raw, *.parquet) never enters git.

- SIGNAL has ONE data layer: `outputs/engine/` (index.json, `<dataset>/` and `<dataset>/<as_of>/`), written by `python -m engine build` from the canonical data; the app reads it only through API v1 (src/server/api-v1.ts). Never add static data files for the UI, never hand-edit engine outputs, and never add generated or placeholder rows. outputs/*.csv and outputs/summary.json are the published pipeline outputs the engine is checked against (tests/test_engine_outputs.py, src/test/data-numbers.test.ts). src/data/meta.json holds UI text and configuration only. Why: every displayed figure must be real engine output, reproducible by one command.
- SIGNAL has four tabs on `/` (Tab 4 Management for viewers and supervisors) plus the Data intake, Audit log (supervisor) and Users (admin) screens, with in-memory view state. Staff decisions are stored through the API (src/server) under the signed-in identity: Postgres when DATABASE_URL is set (application data only, migrations in db/migrations), else SQLite at data/signal.db locally, else in-memory with a visible "Demo mode: decisions are not saved" banner; no other cloud database or external service except the optional Google Gemini API (docs/AI.md), which is switched OFF by default (SIGNAL_AI_ENABLED=true and GEMINI_API_KEY both required). Gemini explains, drafts and answers from allowlisted pseudonymised facts (src/server/ai/facts.ts); it never decides, and every AI output is labelled and audited. The browser stores no identity or data. Why: one deployable app, real decision logging for the demo, no external services.
- Every route except /api/v1/health and /api/v1/auth/login requires a session and is role-checked on the server in src/server/routes.ts (viewer, rm, supervisor, admin; Sell needs four-eyes approval). Never add a route that bypasses it, and never commit, log or hardcode a password, password hash or session secret (SIGNAL_SESSION_SECRET, SIGNAL_USERS live only in env / .env.local). Why: real staff access control on top of Vercel Authentication.
- Decision rules live only in engine/decide.py; the UI and API display engine output and never re-derive actions. Why: one source of truth.
- Missing evaluation values stay unavailable rather than being interpolated or invented. Why: supplied results do not cover every period or K.
- Keep `main` deployable: run `npm test`, `npx tsc --noEmit` and `npm run build` before pushing to it.
- Do not set `ssr.external` / `resolve.external` or add response compression in vite.config.ts or src/server.ts; Vercel compresses at the edge.
