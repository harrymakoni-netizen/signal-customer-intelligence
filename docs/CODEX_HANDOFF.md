# SIGNAL handoff

Read [AGENTS.md](../AGENTS.md) for the project rules and [ECONET_PROMPT.md](ECONET_PROMPT.md) for the marking brief. The original integration branch preserves the earlier implementation and historical regression suite.

The neutral branch uses Render for production and Bun for frozen dependency installation. Build and test with the npm scripts, and use the repository Python venv. The app reads the engine layer through API v1. For local setup, see the [README](../README.md).

The [AI guide](AI.md) describes provider selection and the missing CAIMEX contract. [Win-back](WIN_BACK.md) describes the contact limits and how to generate and seed the simulated contact scenario. The role checks live in `src/server/routes.ts`. The engine makes decisions in `engine/decide.py`.

The branch's bundled data is synthetic. Exact historical tests remain on the source branch. Here the fixtures are generated from seeded scripts, and regression checks compare the generated inputs, engine outputs and API responses. Keep raw files and temporary engine caches out of Git.
