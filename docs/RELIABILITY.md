# Reliability and offline demo

Run `npm test`, `npx tsc --noEmit`, `npm run build` and `.venv/bin/python -m pytest -q`. Engine tests exercise customer-initiated activity, dormancy and fee estimates, including missing data and currencies. API tests exercise role boundaries, upload validation, demo entry, contact limits and returned-customer reporting. Simulator tests exercise the AI prompt contracts, refusal and template fallback.

**Operator view.** `GET /api/v1/health` returns readiness. IT → System status shows the database, configured AI and staff messaging modes, last data load and the latest observed failure if available. Provider status describes configuration. A live provider may still be unavailable. Connection failures display plain messages.

**Retry behaviour.** AI requests have a timeout and at most one retry before SIGNAL shows the normal template. Staff WhatsApp has a 12-second timeout per attempt and retries once after HTTP 429. A timeout or ambiguous response can mean a staff message was accepted, so SIGNAL stops and reports an error in those cases to avoid a duplicate. Customer simulator sends write to the contact log and have no external recipient.

**Demo from a fresh clone.** Install with `bun install --frozen-lockfile` and `make venv`. Run `DEMO_MODE=1 npm run demo`. The first offline start seeds the demo. To prepare another rehearsal, run `npm run demo:reset`. The reset writes the synthetic wallet fixture and replaces the isolated `data/demo/signal.db`. Measured in the workspace, the reset seeded 40 simulated contacts in 16.2 seconds. The committed synthetic engine output supplies the dashboards. Select **Enter demo** on the sign-in page. Installed dependencies and bundled data suffice to run the demo. If a font is unavailable, the browser uses its local fallback.

**Verification limits.** Live CAIMEX schemas and access are pending. Live staff WhatsApp delivery and a Render deployment require service-owner access. The Postgres storage contract checks require a test database URL. See [deployment checks](DEPLOY.md).

**Local verification.** The built Nitro server returned HTTP 200 on `/api/v1/health`. Passwordless entry opened the synthetic wallet and the scoped win-back endpoint returned HTTP 200 using SQLite. The Cloud container build reached dependency installation using the existing CA mount, then exhausted the Docker storage allocation. The container and live Render deployment remain unverified.
