# SIGNAL – Adaptive Customer Intelligence

Team OutlierX's dashboard for BancABC relationship managers, built on pseudonymised
outputs of `signal_pipeline.py` run on the BancABC competition extract.

**Live:** https://signal-customer-intelligence.vercel.app

## Views

1. **Currency audit** – how converting native amounts to USD changes the top-K value list
   (6,513 customers, 1 Jul – 30 Sep 2026).
2. **Rhythm & 90-day risk** – each customer's activity rhythm and evidence level, plus
   recency-rule vs model evaluation on the 1 Aug 2026 test date.
3. **Next actions** – the pipeline's 19,596-row worklist (Help / Sell / Wait) with a local,
   browser-only decision log.

## Data

Pipeline outputs live in `outputs/` (see `outputs/MANIFEST.json`). The app reads JSON in
`src/data/`, generated from them:

```sh
python3 scripts/build_data.py   # rebuild src/data from outputs/, with cross-file checks
npm test                         # includes the number check against summary.json and metrics_table.csv
```

Never hand-edit the generated JSON or add rows that are not in the outputs.

## Development

```sh
npm install      # or: bun install
npm run dev
npm run build    # on Vercel, Nitro auto-targets the Vercel output format
```

## Deployment

Vercel project `signal-customer-intelligence` (team HJM Technologies), connected to this
repository. Pushes to `main` deploy production; other branches get preview URLs.
