# SIGNAL pre-registration: early-warning model test and calibration

This is an archived record of earlier work. Its historical bank figures describe a removed dataset. Current wallet demonstration figures come from the generated synthetic preset.

Committed on its own, **before** any E1–E4 code is written or run on the data. Nothing below may be changed
after results are seen; any later deviation must be reported as a deviation next to the result, with the
original specification kept. The results are reported whatever they are.

Dataset of record: `the historical bank extract` (competition extract, pseudonymised). Scoring dates: train 2026-01-31,
validation 2026-05-02, test 2026-08-01. `synthetic_alt` is run with the same code and labelled
**engineering test only**; it is never performance evidence.

## Common definitions

- **Features** come from `engine/features.py` (leak-free: history up to and including the scoring date only).
- **Outcome**: `inactive_90` = 90-day inactivity (no customer-initiated transaction in the 90 days after the
  scoring date), not account closure. Customers whose outcome is not available are excluded.
- **Evaluation cohort** (E2, E3): eligible customers (recency < 90 days) whose evidence is not Insufficient,
  with a known outcome — the cohort used for every published evaluation figure.
- **PR-AUC** = average precision (`sklearn.metrics.average_precision_score`), positive class = inactive.
- **Bootstrap**: resample customers with replacement from the evaluated rows; model scores are held fixed
  (models are not re-fit); percentile 95% interval (2.5th, 97.5th percentiles). Generator:
  `numpy.random.default_rng(seed)`.
- **Ratios** are `overdue_ratio` and `gap_excess` (both ≥ 0 by construction). **Counts** are `n_30`, `n_90`,
  `n_180`. Any non-finite feature value is replaced by the train-subgroup median of that feature
  (imputation fitted on train only).
- **Artifact features** `n_total` and `span` are never model inputs (asserted in code). `tier`, value and
  product attributes are not used either.
- Software: scikit-learn `LogisticRegression(C=1.0, solver="liblinear", class_weight=None,
  random_state=20261120)`, `StandardScaler` fitted on train.

## E1. Early-warning model test (pass/fail)

- **Subgroup**: eligible customers with recency ≤ 30 days at each scoring date (with a known outcome).
- **Model A**: logistic regression on `recency` only.
- **Model B**: logistic regression on `recency`, `overdue_ratio`, `gap_excess`.
- **Preprocessing (both models identically)**: log1p on the ratios (`overdue_ratio`, `gap_excess`); recency
  untransformed; then standardise every input with a scaler fitted on the train subgroup.
- **Fit** on the train-date subgroup (2026-01-31). **Report** PR-AUC of A and B on validation (2026-05-02)
  and test (2026-08-01), and on train for reference.
- **Primary metric**: PR-AUC on the test subgroup. 95% CI of (B − A) from a 1,000-sample customer bootstrap
  of the test subgroup, seed 42 (one draw of indices per replicate, both models scored on the same draw).
- **PASS if and only if**: PR-AUC(B) > PR-AUC(A) on validation **and** the lower bound of the test 95% CI of
  (B − A) is > 0. Otherwise **NOT PASSED**.

## E2. Probability calibration (display gate)

- **Model**: logistic regression on `recency`, `n_30`, `n_90`, `n_180`, `overdue_ratio`, `gap_excess`
  (never `n_total` or `span`), fitted on the train-date evaluation cohort. Preprocessing: log1p on counts and
  ratios, recency untransformed, then a scaler fitted on train.
- **Calibrators**, both fitted on the validation-date predictions (the uncalibrated model's probability as
  the single input, validation outcome as target):
  - Platt: `LogisticRegression(C=1e6, solver="lbfgs")` on the logit of the uncalibrated probability
    (probabilities clipped to [1e-6, 1 − 1e-6]);
  - isotonic: `IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1)`.
- **Evaluated on the test date**: Brier score (uncalibrated, Platt, isotonic); expected calibration error
  with 10 equal-frequency bins (rows sorted by predicted probability, split into 10 groups of as-equal size
  as possible; ECE = Σ_b (n_b / N) · |mean predicted_b − observed rate_b|); reliability table (per bin:
  n, mean predicted, observed rate).
- **Choice of calibrator**: the one with the lower **validation** ECE (ties → Platt). Test results never
  influence the choice.
- **DISPLAY GATE**: calibrated probabilities may be shown in the UI only if the chosen calibrator's **test**
  ECE ≤ 0.05 **and** its test Brier score is strictly lower than the uncalibrated model's test Brier score.
  Otherwise the UI keeps showing risk bands only.

## E3. Robustness and sensitivity (descriptive; no pass/fail)

All on the evaluation cohort; PR-AUCs per scoring date unless stated.

1. **IQR floor**: floor = max(1, f × median gap) with f ∈ {0.10, 0.25 (current), 0.50}. Report the
   gap_excess PR-AUC (full cohort and ≤ 30-day subgroup, all 3 dates) and the Help count at the test date
   (Help rule unchanged otherwise).
2. **Help threshold**: gap_excess ≥ 1.5 / 2 (current) / 3. Help count and the observed inactivity rate among
   Help customers, at the test date.
3. **Early-warning threshold**: overdue_ratio ≥ 1.5 / 2 (current) / 3 (recency ≤ 30). Flagged count and
   precision (observed inactivity rate among flagged) in the ≤ 30-day subgroup, all 3 dates.
4. **Channel-shuffle placebo**: digital_share = share of a customer's activity events in the 180 days before
   the scoring date whose channel is in the dataset yaml's `digital_channels` list (the historical bank extract: Mobile App,
   Internet Banking, USSD, API). Placebo: permute each customer's channel labels across their own events
   (seed 20261120) and recompute. Report the PR-AUC of digital_share (higher share = lower risk, so the score
   is 1 − share) and of the shuffled version, and the change. A feature that keeps its PR-AUC after shuffling
   within a customer cannot be using channel order and would signal an artifact. If `channel` or
   `digital_channels` is missing: "not assessable".
5. **Peer baseline**: peer_overdue = recency / max(1, segment median of personal median gaps), segment
   medians computed on the train date and reused on all dates. Compare PR-AUC of peer_overdue vs personal
   `overdue_ratio` in the ≤ 30-day subgroup on all 3 dates (bootstrap 1,000, seed 42, CI of the difference).

## E4. Extract-artifact test: is inactivity permanent? (descriptive)

- At each scoring date, customers whose last customer-initiated activity is 90+ days before the scoring date
  (not eligible): the share with any customer-initiated activity in the 90 days after the scoring date, by
  silence bucket 90–179, 180–364 and 365+ days. Expected on the historical bank extract: 0% in every bucket at 2026-05-02
  and 2026-08-01 (0 of 30,404 at the test date). This is a check, not a target: the observed value is
  reported as is.
- The consequence is explained in validation_v2.json and the UI: when going quiet is permanent, recency
  alone nearly determines the 90-day outcome (test PR-AUC 0.916), leaving little room for any added feature.
- Further extract regularities reported in the artifact list: the onboarding-date range (from the raw
  customers file if it has an onboarding column; otherwise "not available"), the split of bill payments
  across merchant categories (if a merchant-category column exists; otherwise "not available"), and the
  channel split of activity events.

## Outputs

`python -m engine evaluate --dataset X --suite all` writes `outputs/engine/<dataset>/validation_v2.json`
(deterministic: the same seeds give byte-identical JSON). The UI's Tab 2 shows a validation summary and a
validation panel from this file only; no number is hardcoded. Calibrated probabilities appear in the UI if
and only if the E2 display gate passes.
