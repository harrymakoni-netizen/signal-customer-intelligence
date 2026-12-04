# SIGNAL project rules

SIGNAL is a TanStack Start app (Vite + Nitro) with a Python decision engine. Render
hosts production using `render.yaml` and redeploys when changes merge to `main`.
Work and commit on `neutral-wallet` only. Open a pull request only on the owner's request.

- SIGNAL has one data layer. The engine writes `outputs/engine/` using `python -m engine build`.
  The app reads it only through API v1 (`src/server/api-v1.ts`). Keep static UI files to text
  and configuration. Never hand-edit engine outputs or add generated or placeholder rows for
  real data. Bundle only clearly labelled synthetic datasets on this branch. Use neutral wallet
  and bank naming in the UI, documentation, prompts and new data. Keep bank-derived data and
  competition data out of Git additions and out of the deployable bundle.
- SIGNAL has five roles: Relationship Manager (`rm`), Branch Manager (`supervisor`),
  Marketing Head (`viewer`), Head Office (`executive`) and IT Administrator (`admin`).
  Only Relationship and Branch Managers can see customers, within their portfolio or branch.
  Staff decisions are stored under the signed-in identity through the API, in Postgres when
  `DATABASE_URL` is set, otherwise SQLite at `data/signal.db` locally, otherwise in memory
  with the sandbox banner. The browser stores no identity or data.
- `SIGNAL_AI_PROVIDER` selects `caimex` (default), `gemini` or the offline `simulator`.
  CAIMEX and Google Gemini are allowed external AI services. Keep the existing
  `SIGNAL_AI_ENABLED` opt-in, allowlisted facts, labels, audit, grounding checks and template
  fallback. AI explains and drafts. It never decides, approves, promises rates or credit,
  sends a message or changes data. CAIMEX requires the owner's actual connection details.
- A Relationship Manager may draft and edit a customer message. A person presses Send, which
  only logs a simulated contact on the server. For simulated sends, enforce opt-outs, quiet
  hours from 21:00 to 07:00 CAT and at least seven days between contacts. Log contacts staff
  already made even when they fall outside the limits, and flag the reason. An RM records opt-outs.
  IT can read the limits without seeing customer profiles. Keep the existing
  WhatsApp paths for staff and management, simulated by default and live only with
  `WHATSAPP_MODE=live` and Kapso keys on synthetic data. Staff always press Send. The
  staff bot answers staff who message first after role choice and a management-issued code.
- Check session and role in `src/server/routes.ts`. The existing public exceptions are
  `/api/v1/health`, `/api/v1/auth/login`, the live HMAC-signed Kapso webhook and
  the presentation routes `/api/v1/auth/demo-status` and `/api/v1/auth/demo-enter`.
  Presentation entry requires `SIGNAL_DEMO_OPEN=true`, issues demo sessions only and
  disables user management and uploads for those sessions. Switch it off after a presentation.
  Keep four-eyes Sell approval. Never commit, log or hardcode passwords, password hashes,
  session secrets or API keys. Keep credentials in the environment or `.env.local`.
- Decision rules live only in `engine/decide.py`. API and UI display those decisions.
  Show missing values as unavailable. Use the Python venv for engine work and run
  `.venv/bin/python -m pytest -q` when touching `engine/`.
- Before each commit pass `npm test`, `npx tsc --noEmit` and `npm run build`.
  Keep Bun's lockfile and install with `bun install --frozen-lockfile`.
  Do not set `ssr.external` or `resolve.external`, or add response compression.
