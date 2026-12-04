# SIGNAL

SIGNAL helps wallet and bank retention teams see who has gone quiet, understand their estimated fee revenue at risk, and record a follow-up or send a simulated message. Relationship and Branch Managers see customers within their scope. Marketing and Head Office see protected aggregates. IT runs the platform without access to customer profiles.

This branch opens the **Synthetic wallet** by default. The demo includes fictional personal, agent and merchant accounts, urban and rural areas, USD and ZWG, and simulated airtime, bill payment, person-to-person transfers, cash deposits, withdrawals and merchant purchases. Its figures describe the simulation.

## Run locally

```sh
bun install --frozen-lockfile
make venv
DEMO_MODE=1 npm run demo
```

Select **Enter demo** to open the fictional wallet as a Relationship Manager. The first offline start seeds the synthetic contact scenario. Run `npm run demo:reset` to restore it for another rehearsal. The **Impact** page shows the engine's estimated fee revenue at risk and the estimated fees associated with customers who returned. The staff view also shows the scoped merchant purchase list. See [Win-back](docs/WIN_BACK.md) for the simulated contact seed.

## Checks

```sh
npm test
npx tsc --noEmit
npm run build
.venv/bin/python -m pytest -q
```

- [Engine and data layer](docs/ENGINE.md)
- [API v1 and roles](docs/API.md)
- [AI providers and setup](docs/AI.md)
- [Deployment](docs/DEPLOY.md)
- [Econet walkthrough and checks](docs/DEMO_SCRIPT.md)
