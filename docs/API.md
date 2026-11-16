# SIGNAL API v1

One versioned API over the engine's single data layer (`outputs/engine/`, written by
`python -m engine build`). Every tab of the dashboard reads through it. Implemented as TanStack Start
server routes (`src/routes/api/v1/`, logic in `src/server/api-v1.ts`); all inputs are validated with zod.

## Conventions

- **Scope.** Data routes are `/api/v1/{dataset}/{as_of}/…`. `dataset` must match `^[a-z0-9_]{1,64}$` and
  `as_of` must be `YYYY-MM-DD`; both must exist in `outputs/engine/index.json`, otherwise **404**.
  Malformed values return **400**. User input never reaches a file path except through this check.
- **meta.** Every data response includes:
  ```json
  "meta": {
    "engine_version": "0.2.0",
    "dataset": "bancabc_2026",
    "as_of": "2026-08-01",
    "generated_at": "2026-11-16T18:44:17+00:00",
    "capabilities": { "currency_audit": { "enabled": true, "detail": "…" }, "…": {} },
    "engineering_test_only": false
  }
  ```
- **Identifiers.** Customers appear only as pseudonyms (`C-00001`…). No personal fields exist in any response.
- **Errors.** `{"error": "…", "issues": [...]}` with status 400 (invalid input) or 404 (unknown scope/customer).
  Unknown query parameters are rejected (400).

## Endpoints

| Method | Path | Returns |
|---|---|---|
| GET | `/api/v1/health` | `{"status":"ok"}`. No data, no auth. |
| GET | `/api/v1/datasets` | Every dataset: name, `engineering_test_only`, capabilities, `default_as_of`, its dates and their roles (train / validation / test / evidence_demo). `default_dataset`. |
| GET | `/api/v1/{dataset}/{as_of}/summary` | Action counts, eligible, reactivation group, evidence mix, Sell products, early-warning count, capabilities, derived dates, display customers, named examples, segments and tiers present. |
| GET | `/api/v1/{dataset}/{as_of}/audit?k=` | Currency audit for review capacity `k` (1–500, default 20): window, customers, data-quality checks and note, `topk` (common, replaced, replaced_pct, currency mixes), the top-`k` lists by raw and USD rank, the 12 rank-shift movers (largest \|raw − USD rank\| in the union of both lists), and the published top-K table (`topk_all`). `{"enabled": false, "reason": …}` when the dataset has no FX rates. |
| GET | `/api/v1/{dataset}/{as_of}/evaluation` | Periods (eligible, evaluated, prevalence, evidence mix, abstention, reactivation per scoring date), Precision@K with bootstrap CIs and PR-AUC for the rule-based rankings (recomputed by the engine), published model results with provenance (`published_models`, `null` for datasets without them), PR-AUC by activity window with bootstrap, gap statistics. |
| GET | `/api/v1/{dataset}/{as_of}/worklist?action=&risk_band=&segment=&tier=&early_warning=&q=&order=usd\|raw&page=&size=` | One page (`size` ≤ 200) of the worklist: every row has the action, reason, `rule_id`, suggested product, risk band, early-warning flag, rhythm figures, value profile and the full gate trace. `q` searches pseudonyms. |
| GET | `/api/v1/{dataset}/{as_of}/customer/{pid}` | One customer: `info` (segment, branch, currency), `decision` (the worklist row with gates, or `null` if not eligible), `rhythm` at `as_of` (display customers), `timeline` (display customers), `audit` row (audited customers). 404 if the pid is not in the dataset's outputs. |
| GET | `/api/v1/{dataset}/{as_of}/management` | Planned (Stage F). |

Decisions (`/api/decisions`, `/api/decisions/export.csv`) remain unversioned until login and roles land
(Stage B); they apply to the default dataset and scoring date.

## Unversioned aliases (one release)

`/api/summary`, `/api/worklist` and `/api/customer/{pid}` serve the v1 response for the default dataset and
scoring date (`bancabc_2026`, `2026-08-01`). `/api/summary` also reports `decision_store` (`sqlite` or `memory`).

## Data layer behind the API

```
outputs/engine/index.json                      datasets, dates, capabilities, engine version, generated_at
outputs/engine/<dataset>/audit.json            currency audit (ranks, top-K, data-quality checks)
outputs/engine/<dataset>/evaluation.json       periods, Precision@K, PR-AUC windows, published models
outputs/engine/<dataset>/timelines.json        transactions of the display customers
outputs/engine/<dataset>/<as_of>/worklist.json decisions (column-wise encoding; see its `encoding` field)
outputs/engine/<dataset>/<as_of>/summary.json  counts and capabilities at that date
outputs/engine/<dataset>/<as_of>/rhythm.json   rhythm features of the display customers at that date
```

Built for `bancabc_2026` at 2026-08-01 (test, default), 2026-05-02 (validation), 2026-01-31 (train) and
2025-11-15 (evidence demo), and for `synthetic_alt` (engineering test only) at its derived dates.
