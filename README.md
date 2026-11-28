# SIGNAL – Adaptive Customer Intelligence

Team OutlierX's dashboard for BancABC relationship managers, built on pseudonymised
outputs of `signal_pipeline.py` run on the BancABC competition extract.

**Live:** https://signal-customer-intelligence.vercel.app (behind Vercel Authentication and SIGNAL login)

Everything requires signing in (roles: viewer, relationship manager, supervisor, administrator; Sell needs
four-eyes approval; append-only audit trail). See [docs/SECURITY.md](docs/SECURITY.md).

## Views

1. **Currency audit** – how converting native amounts to USD changes the top-K value list
   (6,513 customers, 1 Jul – 30 Sep 2026).
2. **Rhythm & 90-day risk** – each customer's activity rhythm and evidence level, the pre-registered
   validation summary and panel (docs/PREREGISTRATION.md), and the rule vs model evaluation.
3. **Next actions** – the decision engine's 19,596-row worklist (Help 5,963 / Service first 1,503 / Sell 477 /
   Investigate 3,074 / Wait 8,579 at 1 Aug 2026), each with its rule trace, a demo path, and the decision log.
4. **Management** (viewers and supervisors) – portfolio aggregates by branch, segment, currency and province,
   with small-cell suppression.

Tab 3 also holds the **Weekly plan** (capacity per branch), the **Win-back** track (silent 90+ days), the **Pilot**
(randomised holdout with a labelled historical replay) and, for supervisors, the **Threshold sandbox** (four-eyes
config proposals). The drawer explains **what would change each decision**, computed from the rules.

Plus **Data intake** (how each dataset was ingested, its modules and drift monitoring), **Upload dataset**
(supervisors and administrators, local/container only), **Audit log** (supervisors) and **Users** (administrators).
Two synthetic datasets show SIGNAL running on other files: `synthetic_alt` (a differently shaped bank file) and
`synthetic_rich` (every field the data-ready modules need). Both are labelled engineering tests, never performance
evidence.

## Data

Pipeline outputs live in `outputs/` (see `outputs/MANIFEST.json`). The decision engine (`engine/`) builds
the app's single data layer in `outputs/engine/<dataset>/<as_of>/`, and the app reads it only through
API v1 (see [docs/API.md](docs/API.md)):

```sh
make all        # check, ingest, evaluate, build the engine data layer, test, build the app
npm test        # includes the number check against outputs/summary.json and metrics_table.csv
```

Never hand-edit engine outputs or add rows that are not engine output.

## Run it

```sh
npm run demo            # Windows, macOS, Linux: builds and serves http://localhost:3000, prints demo passwords once
docker compose up       # the same app in one container (docs/DEPLOY.md)
```

Demo script: [docs/DEMO.md](docs/DEMO.md). Deployment (Docker, Render, bank network): [docs/DEPLOY.md](docs/DEPLOY.md).

## Run locally for the demo

One command starts SIGNAL with the synthetic demo bank and the WhatsApp simulator (nothing leaves your
machine):

```sh
npm install
npm run demo
```

1. Open http://localhost:3000. The four demo accounts and their passwords are printed once in the terminal
   on the first run (`rm.demo`, `supervisor.demo`, `viewer.demo`, `it.demo`); store them safely.
2. Press **Load demo bank** in the header. The demo bank has synthetic names, relationship managers,
   service complaints and fees.
3. Sign in once with any demo account (or press **Enter demo** when `SIGNAL_DEMO_OPEN=true`) and use **View as** in the header to switch roles (the local demo turns
   this on; on Render set `SIGNAL_DEMO_SWITCH=true`). Each role:
   - **Relationship Manager**: My customers, campaign leads, a customer profile and WhatsApp (send the
     check-in template, tap "Please call me" as the customer, reply, then "Done: record contact note").
   - **Branch Manager**: the branch overview and offers waiting for approval.
   - **Marketing Head**: the overview, reports and campaign lists.
   - **Head Office**: the whole bank at a glance (trend, totals by branch, segment and currency).
   - **IT Administrator**: upload, data health, settings (thresholds, tariffs, currencies and rates) and users.
   - Every business role has the **Ask SIGNAL** button (bottom right): questions answered from the reports.
4. Optional: put `SIGNAL_AI_ENABLED=true` and `GEMINI_API_KEY=...` in `.env.local` for the Gemini
   features (docs/AI.md).

To start again from empty, stop the server and delete `data/signal.db`.

## Development

```sh
npm install      # or: bun install
npm run dev
npm run build    # on Vercel, Nitro auto-targets the Vercel output format
```

## Deployment

Vercel project `signal-customer-intelligence` (team HJM Technologies), connected to this
repository. Pushes to `main` deploy production; other branches get preview URLs. Production needs
`SIGNAL_SESSION_SECRET` and `SIGNAL_USERS` set in the Vercel project (docs/SECURITY.md); without the secret every
request answers 503. On Vercel, decisions are kept in memory (demo mode) unless `DATABASE_URL` points at a Postgres database
(docs/DEPLOY.md (f)); Render and Docker persist them.
