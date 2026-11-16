# SIGNAL one-command rebuild. Needs Python 3.11+, Node 22+ (npm or bun), and the two
# compact parquet files in $(SIGNAL_DATA) (default data/raw/). The data never enters git.
SIGNAL_DATA ?= data/raw/
export SIGNAL_DATA
DATASET ?= datasets/bancabc_2026.yaml
AS_OF ?= 2026-08-01
PY := .venv/bin/python

.PHONY: all venv check ingest evaluate engine data node test build demo privacy clean

all: check ingest evaluate engine data node test build privacy  ## everything, from the raw parquet to the built app

venv: .venv/.installed
.venv/.installed: pyproject.toml
	python3 -m venv .venv
	$(PY) -m pip install -q -e '.[dev]'
	touch $@

check: venv           ## verify the input files
	$(PY) -m engine check

ingest: venv          ## canonical cache + validation report
	$(PY) -m engine ingest --dataset $(DATASET)

evaluate: venv        ## recency vs rhythm validation -> data/out/<dataset>/eval.json
	$(PY) -m engine evaluate --dataset $(DATASET)

engine: venv          ## features + decisions -> outputs/engine (dashboard data contract)
	$(PY) -m engine build --dataset $(DATASET) --as-of $(AS_OF) --out outputs/engine

data: venv            ## outputs/ -> src/data JSON for the dashboard
	$(PY) scripts/build_data.py

node:                 ## JavaScript dependencies (bun.lock is the lockfile; npm is a fallback)
	@if command -v bun >/dev/null 2>&1; then bun install --frozen-lockfile; \
	else npm install --no-audit --no-fund; fi

test: venv            ## all engine and app tests
	$(PY) -m pytest -q
	npm test
	npx tsc --noEmit

build:                ## production build of the app
	npm run build

privacy: venv         ## scan tracked files and build outputs for personal data
	$(PY) scripts/privacy_scan.py

demo:                 ## build and start locally with the SQLite decision store
	npm run demo

clean:
	rm -rf data/cache data/out .output .vercel
