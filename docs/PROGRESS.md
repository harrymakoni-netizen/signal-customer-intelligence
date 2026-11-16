# SIGNAL engine build: progress log

Run: unattended, Stages 1 → 7 of `SIGNAL_engine_prompts.md` (the prompt pack), on branch
`feat/engine`. Gate per stage = all tests and regression targets pass. Never push to main.

If context resets: re-read this file and the prompt pack, then resume after the last
stage marked **done**. Data lives in `data/raw/` (gitignored); if it is missing, stop.

## Stage 0: setup — done (6ea297e)
- 1,048,575 rows, 50,000 customers, columns match, max USD diff 0.0063588.
- Finding: fee code is `SERVICE FEE` (space). All rows `Completed`.

## Stage 0.5: dataset adapter — done (1488e99)
- Canonical schema, bancabc_2026.yaml, ingest + validation + capabilities + dates.
- Validation: passed, 0 unknown codes; activity 873,812, bank-initiated 174,763.
- synthetic_alt (engineering test only): ingests with no code changes; ADJ reported unknown; Sell off.
- Approved: dataset codes in yaml value_maps; config.yaml holds portable thresholds only.

## Stage 1: feature store — done (f0ba8fa)
| Target | Expected | Actual |
|---|---|---|
| dq max USD diff | ≤0.01 (~0.0064) | 0.0063588 |
| audit customers / top-500 / top-20 | 6,513 / 105 / 5 | 6,513 / 105 / 5 |
| 2026-08-01 eligible, all Adequate, prevalence | 19,596, yes, 0.5054±0.0005 | 19,596, yes, 0.50536 |
| 2026-08-01 reactivation; eligible+reactivation | 30,404; 50,000 | 30,404; 50,000 |
| 2026-05-02 eligible = evaluated, prevalence | 29,645, 0.3354 | 29,645, 0.3354 |
| 2026-01-31 eligible / evaluated, prevalence | 39,668 / 39,660, 0.2502 | 39,668 / 39,660, 0.2502 |
| gap stats iqr=0 / iqr<¼med | ~23% / ~45% | 23.276% / 45.184% |
| 2025-11-15 eligible / Insufficient | 40,950 / 29,580 (72.2%) | 40,950 / 29,580 (72.2%) |
- Extra: every feature matches outputs/snapshot_*.csv per customer on all 4 dates; audit ranks match outputs/audit_rankings.csv; truncation leakage test passes.
- Tests: pytest 47 passed.
- Decisions: added value_maps.audit_types (codes not in engine code); cache path data/cache/<dataset>/; end of day = 23:59:59.999999; tier_segment is current-only (ranks within segment).
- Not verifiable against published data: consistency, top_share (no published reference).

## Stage 2: decision engine — done (afc707b)
| Target (as_of 2026-08-01) | Expected | Actual |
|---|---|---|
| Help | 5,963 | 5,963 |
| Service first | 1,503 | 1,503 |
| Sell (Credit Card / Digital Banking) | 477 (310 / 167) | 477 (310 / 167) |
| Investigate | 0 | 0 (no rule defined) |
| Wait | 11,653 | 11,653 |
| Total | 19,596 | 19,596 |
- Known-answer fixture (T-0001…): all paths, gate trace complete, early-warning boundaries. Decision leakage test: byte-identical with rows after D deleted.
- Early warning flags 513 customers (flag only; does not change the action).
- Tests: pytest 67 passed.
- Decisions: risk-band names and which bands trigger Help/Sell moved to config.yaml (help_risk_bands, sell_risk_bands) so engine code holds no band literals; KYC/status data missing → no offer (Wait, reason says why); risk rating missing → credit products skipped; Service first labelled experimental (product_gap_rule) since it comes from the Sell-candidate path; a gate with missing input is recorded as passed=None ("not assessable").

## Stage 3: evaluation — done (COMMIT_S3)
| Target (test date 2026-08-01) | Expected | Actual |
|---|---|---|
| Full cohort recency PR-AUC | 0.916 | 0.916 |
| 30-day window n / recency / overdue | 13,012 / 0.449 / 0.609 | 13,012 / 0.449 / 0.609 |
| 14-day window recency / overdue | 0.167 / 0.305 | 0.167 / 0.305 |
| Overdue beats recency, all date × window cells | 15 of 15 | 15 of 15 |
- Bootstrap (500, seed 42, test date): overdue − recency at ≤30 days mean +0.159, 95% CI [+0.151, +0.168]; positive in every window.
- `python -m engine evaluate --dataset X` built (open item #10 closed); writes data/out/<dataset>/eval.json and prints whether the early-warning result holds.
- Tests: pytest 74 passed.
- Decisions: cohort = eligible and evidence not Insufficient (matches the published evaluated cohort); bootstrap run for every window (the pack names no window); "holds" = overdue beats recency in all cells AND the ≤30-day bootstrap CI is above 0; seed via numpy default_rng(42); eval.json under data/out/<dataset>/ (per dataset).

## Open items
- #10 `engine evaluate --dataset X`: DONE in Stage 3.
- #11 synthetic_alt end-to-end: features (Stage 1), decide (Stage 2) and evaluate (Stage 3) done; build (Stage 4) remains.
