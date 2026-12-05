# SIGNAL

SIGNAL helps wallet and bank retention teams see who has gone quiet, understand their estimated fee revenue at risk, and record a follow-up or send a simulated message. Relationship and Branch Managers see customers within their scope. Marketing and Head Office see protected aggregates. IT runs the platform without access to customer profiles.

SIGNAL opens the **Synthetic wallet** by default. The demo includes fictional personal, agent and merchant accounts, urban and rural areas, USD and ZWG, and simulated airtime, bill payment, person-to-person transfers, cash deposits, withdrawals and merchant purchases. Its figures describe the simulation.

## How SIGNAL uses AI (CAIMEX)

A Python engine decides who is at risk and what to do next. The AI only explains and drafts, and a person always presses Send. One adapter (`SIGNAL_AI_PROVIDER`) selects **CAIMEX** (default), Gemini or an offline simulator. The CAIMEX provider calls its chat-completions API and routes short jobs (risk explanation, message draft) to `mistral-small-2603` and longer ones (customer summary, report narrative) to `mistral-large-4-0`. IT sees the routing table and tokens and estimated cost by task. Every output is labelled, checked against the supplied figures, and falls back to plain template text if the provider is unavailable. Prompts are versioned in [`prompts/`](prompts) and explained in [Prompt design](docs/PROMPT_DESIGN.md).

To turn it on, set `SIGNAL_AI_ENABLED=true` and `CAIMEX_API_KEY` in the environment (never in the repository). With AI off, or in the offline demo, the simulator and template text are used and the screens say so.

## Run locally

```sh
bun install --frozen-lockfile
make venv
DEMO_MODE=1 npm run demo
```

Select **Enter demo** to open the fictional wallet as a Relationship Manager. The first offline start seeds the synthetic contact scenario. Run `npm run demo:reset` to restore it for another rehearsal. The **Impact** page shows the engine's estimated fee revenue at risk and the estimated fees associated with customers who returned. The staff view also shows the scoped merchant purchase list. See [Win-back](docs/WIN_BACK.md) for the simulated contact seed.

SIGNAL shows which features the selected data supports today. Relationship and Branch Managers see active features beside their lists and data requirements on customer profiles. Marketing and Head Office see the capability summary. IT can inspect the source mapping and download the fields and fixes needed to enable more features.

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
- [Prompt design](docs/PROMPT_DESIGN.md)
- [Safety and responsible use](docs/SAFETY.md)
- [Reliability](docs/RELIABILITY.md)
- [Deployment](docs/DEPLOY.md)
- [Econet walkthrough and checks](docs/DEMO_SCRIPT.md)
