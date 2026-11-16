# SIGNAL – Adaptive Customer Intelligence

Team OutlierX's dashboard for BancABC relationship managers, built on pseudonymised
outputs of `signal_pipeline.py` run on the BancABC competition extract.

**Live:** https://signal-customer-intelligence.vercel.app

## Views

1. **Currency audit** – how converting native amounts to USD changes the top-K value list
   (6,513 customers, 1 Jul – 30 Sep 2026).
2. **Rhythm & 90-day risk** – each customer's activity rhythm and evidence level, plus
   recency-rule vs model evaluation on the 1 Aug 2026 test date.
3. **Next actions** – the decision engine's 19,596-row worklist (Help / Service first / Sell /
   Investigate / Wait), each with its rule trace, plus a server-side decision log.

## Data

Pipeline outputs live in `outputs/` (see `outputs/MANIFEST.json`). The decision engine (`engine/`) builds
the app's single data layer in `outputs/engine/<dataset>/<as_of>/`, and the app reads it only through
API v1 (see [docs/API.md](docs/API.md)):

```sh
make all        # check, ingest, evaluate, build the engine data layer, test, build the app
npm test        # includes the number check against outputs/summary.json and metrics_table.csv
```

Never hand-edit engine outputs or add rows that are not engine output.

## Development

```sh
npm install      # or: bun install
npm run dev
npm run build    # on Vercel, Nitro auto-targets the Vercel output format
```

## Deployment

Vercel project `signal-customer-intelligence` (team HJM Technologies), connected to this
repository. Pushes to `main` deploy production; other branches get preview URLs.
