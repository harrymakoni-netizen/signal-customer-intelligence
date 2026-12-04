# Reproduce SIGNAL from scratch

Every number in the engine and dashboard is rebuilt by one command from the two compact,
pseudonymised parquet files. The files are never committed.

## Requirements

- Python 3.11+ (with `venv`), Node 22+, [bun](https://bun.sh) (the repo's lockfile is `bun.lock`; plain `npm install` can crash on this repo's `overrides` field without an npm lockfile), `make`, git
- `signal_transactions.parquet` and `signal_customers.parquet`

## Steps

```sh
git clone -b feat/platform-v2 https://github.com/harrymakoni-netizen/signal-customer-intelligence.git
cd signal-customer-intelligence
mkdir -p data/raw
cp /path/to/signal_transactions.parquet /path/to/signal_customers.parquet data/raw/
make all
```

To keep the data elsewhere: `make all SIGNAL_DATA=/abs/path/to/folder/`.

`make all` runs, in order:

| Step | Command | Produces |
|---|---|---|
| check | `python -m engine check` | input row/customer/column/USD checks |
| ingest | `python -m engine ingest --dataset datasets/synthetic_wallet.yaml` | `data/cache/…/canonical.parquet`, `data/out/…/validation.json` |
| evaluate | `python -m engine evaluate` | `data/out/…/eval.json` |
| engine | `python -m engine build --dataset …` (synthetic_wallet, then synthetic_alt), then `python -m engine evaluate --dataset … --suite all` | `outputs/engine/<dataset>/<as_of>/` (worklist, summary, rhythm, management), dataset files (audit, evaluation, timelines, intake, validation_v2), `index.json` |
| node | `bun install --frozen-lockfile` (npm fallback) | JavaScript dependencies |
| test | `pytest`, `npm test`, `npx tsc --noEmit` | all checks |
| build | `npm run build` | production build |
| privacy | `python scripts/privacy_scan.py` | 0 hits or the run fails |

After `make all`, the only change `git status` shows is `outputs/engine/index.json`, whose `generated_at`
timestamp records the build time; every other engine output is byte-identical to the committed one
(set `SOURCE_DATE_EPOCH` to fix the timestamp too).

## Run the demo locally

```sh
npm run demo        # works the same on Windows, macOS and Linux
# open http://localhost:3000
```

On first run it writes a random `SIGNAL_SESSION_SECRET` to `.env.local` (gitignored), creates the demo
accounts `rm.demo`, `supervisor.demo` and `viewer.demo`, and prints their generated passwords **once** in the
terminal (they are stored only as salted scrypt hashes). Then it builds a Node server and starts it with the
SQLite store at `data/signal.db` (gitignored): users, decisions and the audit trail survive restarts. Set
`PORT=…` to change the port, or `SIGNAL_DECISION_STORE=memory` to run without saving (the UI then shows
"Demo mode: decisions are not saved"). More users: `npm run user:add -- --username X --role rm` (see
docs/SECURITY.md).

## Individual commands

```sh
.venv/bin/python -m engine features --as-of 2026-08-01   # eligible, reactivation, evidence mix
.venv/bin/python -m engine decide --as-of 2026-08-01     # action counts
.venv/bin/python -m engine evaluate                      # recency vs rhythm, bootstrap, verdict
.venv/bin/python -m engine ingest --dataset datasets/synthetic_alt.yaml   # portability test data
```
