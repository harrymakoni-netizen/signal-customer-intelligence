# Reproduce the synthetic wallet

Use Python 3.11 or newer, Node 22 or newer, Bun and Make. The committed outputs are sufficient to start the demo. To regenerate the wallet fixture and outputs from this checkout, run:

```sh
bun install --frozen-lockfile
make venv
.venv/bin/python scripts/gen_synthetic_wallet.py
.venv/bin/python -m engine ingest --dataset datasets/synthetic_wallet.yaml
.venv/bin/python -m engine build --dataset datasets/synthetic_wallet.yaml
```

The generator writes synthetic inputs under `data/raw/synthetic_wallet`. Ingest builds the local cache and the engine writes `outputs/engine/synthetic_wallet/` and updates `index.json`. The index records the build time. Use `SOURCE_DATE_EPOCH` to control that timestamp.

To start the presentation locally, run `DEMO_MODE=1 npm run demo` and select **Enter demo**. The first offline start seeds a dedicated SQLite database. `npm run demo:reset` restores that database for another rehearsal. See [demo run of show](DEMO_SCRIPT.md) for the path and [deployment](DEPLOY.md) for Render.

```sh
.venv/bin/python -m pytest -q
npm test
npx tsc --noEmit
npm run build
.venv/bin/python scripts/privacy_scan.py
```
