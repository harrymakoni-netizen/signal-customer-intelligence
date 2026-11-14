"""SIGNAL reproducible pipeline (Team OutlierX).

Usage:  python signal_pipeline.py path/to/BancABC_2026.csv [output_dir]

Regenerates every table used in the proposal and dashboard:
  1. Currency normalisation audit (Jul-Sep 2026, POS purchases + bill payments)
  2. Personal-rhythm gap statistics
  3. Historical 90-day inactivity evaluation with train / validation / test cutoffs
All customer identifiers are replaced by stable pseudonyms (C-00001 ...). No raw
identifiers are written to the output folder.
"""
import json, sys, hashlib
from pathlib import Path
import numpy as np
import pandas as pd
import duckdb
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import brier_score_loss, average_precision_score
from xgboost import XGBClassifier

CSV = sys.argv[1]
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else 'signal_outputs'); OUT.mkdir(parents=True, exist_ok=True)
QUALIFYING = ('POS_PURCHASE', 'BILL_PAYMENT', 'ATM_WITHDRAWAL', 'CASH_DEPOSIT', 'FOREX_PURCHASE')  # service fees excluded
AUDIT_TYPES = ('POS_PURCHASE', 'BILL_PAYMENT')
AUDIT_START, AUDIT_END = '2026-07-01', '2026-09-30'            # inclusive
HORIZON = 90
CUTOFFS = {'train': '2026-01-31', 'validation': '2026-05-02', 'test': '2026-08-01'}
KS = [5000, 7500, 10000]
SEED = 20261120

con = duckdb.connect()
con.execute(f"CREATE TABLE raw AS SELECT * FROM read_csv_auto('{CSV}')")
con.execute("""CREATE TABLE pseud AS SELECT "Customer ID" AS cid,
               'C-' || lpad(CAST(dense_rank() OVER (ORDER BY "Customer ID") AS VARCHAR), 5, '0') AS pid
               FROM (SELECT DISTINCT "Customer ID" FROM raw)""")
con.execute("""CREATE TABLE tx AS SELECT p.pid, r."Transaction ID" AS txid, r.Date AS d, r.Type AS type,
               r.Status AS status, r.currency, r.amount, r.exchange_rate_per_usd AS rate, r.rate_date,
               r."Amount (USD)" AS usd_supplied, r.channel, r.customer_status, r.customer_segment
               FROM raw r JOIN pseud p ON r."Customer ID" = p.cid""")
Q = lambda s: con.execute(s).df()
summary = {}

# ---------------- 0. data-quality checks ----------------
dq = Q("""SELECT count(*) AS rows, count(DISTINCT pid) AS customers, count(*) - count(DISTINCT txid) AS duplicate_tx_ids,
          sum(CASE WHEN rate IS NULL OR rate <= 0 THEN 1 ELSE 0 END) AS bad_rates,
          sum(CASE WHEN CAST(rate_date AS DATE) <> d THEN 1 ELSE 0 END) AS rate_date_mismatch,
          sum(CASE WHEN abs(amount / rate - usd_supplied) > 0.01 THEN 1 ELSE 0 END) AS usd_diff_over_1c,
          max(abs(amount / rate - usd_supplied)) AS max_usd_diff,
          sum(CASE WHEN status <> 'Completed' THEN 1 ELSE 0 END) AS non_completed,
          min(d) AS first_date, max(d) AS last_date FROM tx""").iloc[0]
rows_per_cust = Q("SELECT n, count(*) AS customers FROM (SELECT pid, count(*) n FROM tx GROUP BY 1) GROUP BY 1 ORDER BY 1")
coverage = Q("""SELECT customer_status, year(d) || '-Q' || quarter(d) AS quarter, count(*) AS rows
                FROM tx GROUP BY ALL ORDER BY 1, 2""")
coverage.to_csv(OUT / 'coverage_by_status_quarter.csv', index=False)
first_tx = Q("SELECT customer_status, min(d) AS first_tx, max(d) AS last_tx FROM tx GROUP BY 1 ORDER BY 1")
summary['data_quality'] = {k: (v.item() if hasattr(v, 'item') else str(v)) for k, v in dq.items()}
summary['rows_per_customer'] = dict(zip(rows_per_cust.n.astype(str), rows_per_cust.customers.astype(int)))
summary['status_date_ranges'] = {r.customer_status: [str(r.first_tx), str(r.last_tx)] for r in first_tx.itertuples()}

# ---------------- 1. currency normalisation audit ----------------
audit = Q(f"""SELECT pid, any_value(currency) AS currency, count(DISTINCT currency) AS n_ccy,
               sum(amount) AS native_total, sum(amount / rate) AS usd_total, sum(usd_supplied) AS usd_supplied_total
               FROM tx WHERE type IN {AUDIT_TYPES} AND status = 'Completed'
               AND d BETWEEN DATE '{AUDIT_START}' AND DATE '{AUDIT_END}' GROUP BY pid""")
assert (audit.n_ccy == 1).all()
raw_rank = audit.sort_values(['native_total', 'pid'], ascending=[False, True]).reset_index(drop=True)
usd_rank = audit.sort_values(['usd_total', 'pid'], ascending=[False, True]).reset_index(drop=True)
raw_rank['raw_rank'] = raw_rank.index + 1; usd_rank['usd_rank'] = usd_rank.index + 1
ranks = raw_rank[['pid', 'currency', 'native_total', 'raw_rank']].merge(usd_rank[['pid', 'usd_total', 'usd_rank']], on='pid')
topk = []
for k in [20, 50, 100, 500]:
    a, b = set(raw_rank.pid[:k]), set(usd_rank.pid[:k])
    topk.append({'K': k, 'in_both': len(a & b), 'replaced': k - len(a & b), 'replaced_share': (k - len(a & b)) / k,
                 'raw_ccy_mix': raw_rank.currency[:k].value_counts().to_dict(),
                 'usd_ccy_mix': usd_rank.currency[:k].value_counts().to_dict()})
ranks.to_csv(OUT / 'audit_rankings.csv', index=False)
pd.DataFrame(topk).to_csv(OUT / 'audit_topk.csv', index=False)
summary['currency_audit'] = {'customers': int(len(audit)), 'window': [AUDIT_START, AUDIT_END], 'types': AUDIT_TYPES,
                             'aggregation': 'sum of native amounts (all positive in extract); USD = amount / exchange_rate_per_usd',
                             'tie_break': 'value descending, then pseudonym ascending',
                             'max_abs_diff_calc_vs_supplied_usd': float((audit.usd_total - audit.usd_supplied_total).abs().max()),
                             'topk': topk}
top20 = pd.DataFrame({'rank': range(1, 21), 'raw_pid': raw_rank.pid[:20], 'raw_ccy': raw_rank.currency[:20],
                      'raw_native': raw_rank.native_total[:20].round(2), 'usd_pid': usd_rank.pid[:20],
                      'usd_ccy': usd_rank.currency[:20], 'usd_value': usd_rank.usd_total[:20].round(2)})
top20.to_csv(OUT / 'audit_top20.csv', index=False)

# ---------------- 2. personal-rhythm gap statistics ----------------
gaps = Q(f"""SELECT pid, date_diff('day', lag(d) OVER (PARTITION BY pid ORDER BY d, txid), d) AS gap
             FROM tx WHERE type IN {QUALIFYING}""").dropna()
gstat = gaps.groupby('pid').gap.agg(n='count', med='median', q1=lambda s: s.quantile(.25), q3=lambda s: s.quantile(.75))
gstat['iqr'] = gstat.q3 - gstat.q1
summary['gap_stats'] = {'customers': int(len(gstat)), 'qualifying_types': QUALIFYING, 'resolution': 'calendar day; same-day gaps count as 0',
                        'period': 'full extract', 'median_gap_days_overall': float(gaps.gap.median()),
                        'median_of_customer_median_gaps': float(gstat.med.median()),
                        'share_iqr_zero': float((gstat.iqr == 0).mean()),
                        'share_iqr_below_quarter_median': float((gstat.iqr < 0.25 * gstat.med).mean()),
                        'share_same_day_gaps': float((gaps.gap == 0).mean())}

# ---------------- 3. historical 90-day inactivity evaluation ----------------
def snapshot(cutoff):
    c = pd.Timestamp(cutoff); end = c + pd.Timedelta(days=HORIZON)
    hist = Q(f"""SELECT pid, d, amount, amount / rate AS usd, channel FROM tx
                 WHERE type IN {QUALIFYING} AND d <= DATE '{cutoff}' ORDER BY pid, d, txid""")
    fut = Q(f"""SELECT DISTINCT pid FROM tx WHERE type IN {QUALIFYING}
                AND d > DATE '{cutoff}' AND d <= DATE '{end.date()}'""")
    hist['d'] = pd.to_datetime(hist.d)
    g = hist.groupby('pid')
    f = pd.DataFrame({'last': g.d.max(), 'first': g.d.min(), 'n_total': g.d.size()})
    f['recency'] = (c - f['last']).dt.days
    f['span'] = (c - f['first']).dt.days
    for w in (30, 90, 180):
        f[f'n_{w}'] = hist[hist.d > c - pd.Timedelta(days=w)].groupby('pid').d.size().reindex(f.index).fillna(0)
    hist['gap'] = g.d.diff().dt.days
    gs = hist.dropna(subset=['gap']).groupby('pid').gap
    f['med_gap'] = gs.median(); f['iqr_gap'] = gs.quantile(.75) - gs.quantile(.25)
    f['floor'] = np.maximum(1.0, 0.25 * f.med_gap.fillna(0))
    f['overdue_ratio'] = f.recency / np.maximum(f.med_gap.fillna(f.recency), f['floor'])
    f['gap_excess'] = np.maximum(f.recency - f.med_gap.fillna(f.recency), 0) / np.maximum(f.iqr_gap.fillna(0), f['floor'])
    recent = hist[hist.d > c - pd.Timedelta(days=90)].groupby('pid')
    f['raw_value_90'] = recent.amount.sum().reindex(f.index).fillna(0)
    f['usd_value_90'] = recent.usd.sum().reindex(f.index).fillna(0)
    f['digital_share'] = hist.assign(dig=hist.channel.isin(['Mobile App', 'Internet Banking', 'USSD'])).groupby('pid').dig.mean()
    f['eligible'] = f.recency < HORIZON                      # active within the 90 days before cutoff
    f['evidence'] = np.select([(f.n_total >= 8) & (f.span >= 90), f.n_total >= 4], ['Adequate', 'Limited'], 'Insufficient')
    f['inactive_90'] = (~f.index.isin(fut.pid)).astype(int)
    f['cutoff'] = cutoff; f['window_end'] = str(end.date())
    return f

snaps = {k: snapshot(v) for k, v in CUTOFFS.items()}
# n_total and span are excluded: every customer has a fixed 20-21 rows in this extract, so the cumulative
# count reveals how many transactions remain (an extract artifact, demonstrated separately below).
ARTIFACT = ['n_total', 'span']
BASIC = ['recency', 'n_30', 'n_90', 'n_180']
RHYTHM = BASIC + ['med_gap', 'iqr_gap', 'overdue_ratio', 'gap_excess', 'digital_share']
def prep(df): return df[df.eligible & (df.evidence != 'Insufficient')].copy()
tr, va, te = (prep(snaps[k]) for k in ('train', 'validation', 'test'))

def fit(feats, kind):
    X = tr[feats].fillna(tr[feats].median()); med = tr[feats].median()
    if kind == 'lr':
        sc = StandardScaler().fit(X); m = LogisticRegression(max_iter=2000).fit(sc.transform(X), tr.inactive_90)
        return lambda d: m.predict_proba(sc.transform(d[feats].fillna(med)))[:, 1]
    m = XGBClassifier(n_estimators=300, max_depth=3, learning_rate=0.05, subsample=0.8, colsample_bytree=0.8,
                      random_state=SEED, eval_metric='logloss').fit(X, tr.inactive_90)
    return lambda d: m.predict_proba(d[feats].fillna(med))[:, 1]

def prec_at(df, score, k):
    top = df.assign(s=score).sort_values(['s', 'recency'], ascending=[False, False]).head(k)
    return top.inactive_90.mean()

# model selection on validation only
cands = {'Logistic regression (rhythm)': fit(RHYTHM, 'lr'), 'XGBoost (rhythm)': fit(RHYTHM, 'xgb')}
artifact_model = fit(RHYTHM + ARTIFACT, 'xgb')
TIMING = ['recency', 'med_gap', 'iqr_gap', 'overdue_ratio', 'gap_excess']
gate1_timing = fit(TIMING, 'xgb'); gate1_recency = fit(['recency'], 'xgb')
val_ap = {n: average_precision_score(va.inactive_90, f(va)) for n, f in cands.items()}
chosen = max(val_ap, key=val_ap.get)
ablation = fit(BASIC, 'lr')
summary['model_selection'] = {'validation_pr_auc': val_ap, 'chosen': chosen}

rng = np.random.default_rng(SEED)
def boot_ci(df, score, k, reps=500):
    vals = []
    idx = np.arange(len(df))
    for _ in range(reps):
        s = rng.choice(idx, len(idx), replace=True)
        d = df.iloc[s]; vals.append(prec_at(d, np.asarray(score)[s], k))
    return np.percentile(vals, [2.5, 97.5])

full_test = snaps['test']; elig = full_test[full_test.eligible]
prev = te.inactive_90.mean()
rankings = {
    'Recency baseline': te.recency.values,
    'Raw native value (high first)': te.raw_value_90.values,
    'USD value (high first)': te.usd_value_90.values,
    'Personal rhythm rule (gap excess)': te.gap_excess.values,
    f'{chosen} [chosen on validation]': cands[chosen](te),
    'Ablation: LR without rhythm features': ablation(te),
}
rankings_artifact = {'Artifact check: XGBoost + cumulative count': artifact_model(te)}
rows = []
for name, s in rankings.items():
    for k in KS:
        p = prec_at(te, s, k); lo, hi = boot_ci(te, s, k)
        rows.append({'ranking': name, 'pr_auc': average_precision_score(te.inactive_90, s), 'scoring_date': CUTOFFS['test'], 'window_end': te.window_end.iloc[0],
                     'eligible': int(len(elig)), 'evaluated': int(len(te)), 'K': k, 'precision_at_k': p,
                     'ci95_low': lo, 'ci95_high': hi, 'lift_at_k': p / prev,
                     'coverage': len(te) / len(elig), 'abstention_rate': 1 - len(te) / len(elig)})
metrics = pd.DataFrame(rows); metrics.to_csv(OUT / 'metrics_table.csv', index=False)
summary['gate1_clean'] = {'recency_only_xgb': float(average_precision_score(te.inactive_90, gate1_recency(te))), 'recency_plus_personal_timing_xgb': float(average_precision_score(te.inactive_90, gate1_timing(te))), 'validation': {'recency_only_xgb': float(average_precision_score(va.inactive_90, gate1_recency(va))), 'recency_plus_personal_timing_xgb': float(average_precision_score(va.inactive_90, gate1_timing(va)))}}
summary['gap_ceiling_days'] = {'p99': float(gaps.gap.quantile(.99)), 'max': float(gaps.gap.max())}
summary['artifact_check'] = {n: float(average_precision_score(te.inactive_90, s)) for n, s in rankings_artifact.items()}
demo = snapshot('2025-11-15'); de = demo[demo.eligible]
summary['evidence_demo'] = {'cutoff': '2025-11-15', 'eligible': int(len(de)), 'mix': de.evidence.value_counts().to_dict()}
summary['evidence_by_split'] = {k: snaps[k][snaps[k].eligible].evidence.value_counts().to_dict() for k in snaps}
demo.reset_index().to_parquet(OUT / 'snapshot_demo_2025-11-15.parquet', index=False)
pm = cands[chosen](te)
calib = pd.DataFrame({'p': pm, 'y': te.inactive_90.values}); calib['bin'] = pd.qcut(calib.p, 10, labels=False, duplicates='drop')
calib.groupby('bin').agg(mean_pred=('p', 'mean'), observed=('y', 'mean'), n=('y', 'size')).to_csv(OUT / 'calibration_bins.csv')
summary['test'] = {'cutoff': CUTOFFS['test'], 'window_end': te.window_end.iloc[0], 'customers_with_history': int(len(full_test)),
                   'already_inactive_90plus_reactivation_group': int((~full_test.eligible).sum()),
                   'eligible': int(len(elig)), 'evaluated': int(len(te)),
                   'abstained_insufficient': int((elig.evidence == 'Insufficient').sum()),
                   'evidence_mix': elig.evidence.value_counts().to_dict(), 'prevalence': float(prev),
                   'brier': float(brier_score_loss(te.inactive_90, pm)),
                   'test_pr_auc': {n: float(average_precision_score(te.inactive_90, f(te))) for n, f in cands.items()}}
summary['splits'] = {k: {'cutoff': v, 'window_end': str((pd.Timestamp(v) + pd.Timedelta(days=HORIZON)).date()),
                         'eligible_evaluated': int(len(prep(snaps[k]))), 'prevalence': float(prep(snaps[k]).inactive_90.mean())}
                     for k, v in CUTOFFS.items()}
for k in ('train', 'validation', 'test'):
    snaps[k].reset_index().to_parquet(OUT / f'snapshot_{k}.parquet', index=False)
json.dump(summary, open(OUT / 'summary.json', 'w'), indent=2, default=str)
print(json.dumps(summary, indent=2, default=str)[:6000])
print(metrics.round(3).to_string())
