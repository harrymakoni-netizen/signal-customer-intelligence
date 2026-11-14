"""Export pseudonymised dashboard inputs from signal_pipeline.py outputs.
Usage: python export_for_dashboard.py BancABC_2026.csv outputs dashboard_export
No names, national IDs, phones, emails or raw customer IDs are written."""
import sys, json, shutil
from pathlib import Path
import numpy as np, pandas as pd, duckdb

CSV, OUT, EXP = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]); EXP.mkdir(parents=True, exist_ok=True)
QUAL = ('POS_PURCHASE', 'BILL_PAYMENT', 'ATM_WITHDRAWAL', 'CASH_DEPOSIT', 'FOREX_PURCHASE')
con = duckdb.connect()
con.execute(f"CREATE TABLE raw AS SELECT * FROM read_csv_auto('{CSV}')")
con.execute("""CREATE TABLE pseud AS SELECT "Customer ID" AS cid,
               'C-' || lpad(CAST(dense_rank() OVER (ORDER BY "Customer ID") AS VARCHAR), 5, '0') AS pid
               FROM (SELECT DISTINCT "Customer ID" FROM raw)""")
cust = con.execute("""SELECT p.pid, any_value(r.customer_segment) AS segment,
                      mode(r.branch_name) AS branch, any_value(r.province) AS province
                      FROM raw r JOIN pseud p ON r."Customer ID" = p.cid GROUP BY p.pid""").df()

# 1-3: copy audit + metrics + summary
for f in ['audit_rankings.csv', 'audit_topk.csv', 'audit_top20.csv', 'metrics_table.csv', 'calibration_bins.csv',
          'coverage_by_status_quarter.csv', 'summary.json']:
    shutil.copy(OUT / f, EXP / f)

# 4: snapshots as CSV with segment / branch
for name, f in [('test', 'snapshot_test.parquet'), ('demo', 'snapshot_demo_2025-11-15.parquet'),
                ('validation', 'snapshot_validation.parquet'), ('train', 'snapshot_train.parquet')]:
    s = pd.read_parquet(OUT / f).merge(cust, on='pid', how='left')
    s.to_csv(EXP / f'snapshot_{name}.csv', index=False)

# 5: worklist with the same action rules as app.py (single source of truth)
w = pd.read_parquet(OUT / 'snapshot_test.parquet').merge(cust, on='pid', how='left')
w = w[w.eligible].copy()
w['usd_tier'] = pd.qcut(w.usd_value_90.rank(method='first'), [0, .8, .95, 1], labels=['Core', 'High value', 'Top value']).astype(str)
w['risk_band'] = pd.cut(w.recency, [-1, 14, 30, 60, 90], labels=['Normal', 'Watch', 'Elevated', 'High']).astype(str)
def action(r):
    if r.evidence == 'Insufficient': return 'Wait', 'Insufficient evidence'
    if r.risk_band in ('High', 'Elevated') and r.gap_excess >= 2: return 'Help', f"Silent {int(r.recency)} days vs usual {r.med_gap:.0f} days"
    if r.risk_band == 'Normal' and r.usd_tier != 'Core': return 'Sell', 'Active, high USD activity: review product fit, subject to eligibility'
    return 'Wait', 'Normal activity or no justified intervention'
w[['action', 'reason']] = w.apply(lambda r: pd.Series(action(r)), axis=1)
o = {'Help': 0, 'Sell': 1, 'Investigate': 2, 'Wait': 3}; b = {'High': 0, 'Elevated': 1, 'Watch': 2, 'Normal': 3}
w['_o'], w['_b'] = w.action.map(o), w.risk_band.map(b)
w_usd = w.sort_values(['_o', '_b', 'usd_value_90', 'pid'], ascending=[True, True, False, True])
w_raw = w.sort_values(['_o', '_b', 'raw_value_90', 'pid'], ascending=[True, True, False, True])
w['rank_usd'] = w.pid.map({p: i + 1 for i, p in enumerate(w_usd.pid)})
w['rank_raw'] = w.pid.map({p: i + 1 for i, p in enumerate(w_raw.pid)})
cols = ['pid', 'rank_usd', 'rank_raw', 'action', 'reason', 'risk_band', 'recency', 'med_gap', 'iqr_gap', 'gap_excess',
        'overdue_ratio', 'n_total', 'span', 'evidence', 'usd_tier', 'usd_value_90', 'raw_value_90', 'segment', 'branch',
        'province', 'cutoff', 'window_end', 'inactive_90']
w.sort_values('rank_usd')[cols].to_csv(EXP / 'worklist_test.csv', index=False)

# 6: transaction-level rows for timelines and the evidence drawer (selected customers only)
audit = pd.read_csv(OUT / 'audit_rankings.csv')
sel = set(w.nsmallest(300, 'rank_usd').pid) | set(w.nsmallest(300, 'rank_raw').pid)
sel |= set(audit.nsmallest(500, 'raw_rank').pid) | set(audit.nsmallest(500, 'usd_rank').pid)
demo = pd.read_parquet(OUT / 'snapshot_demo_2025-11-15.parquet')
sel |= set(demo[demo.eligible & (demo.evidence == 'Insufficient')].sort_values('pid').pid.head(50))
sel |= {'C-06389', 'C-47902', 'C-09811', 'C-00001'}
con.register('sel', pd.DataFrame({'pid': sorted(sel)}))
tx = con.execute(f"""SELECT p.pid, r.Date AS date, r.Type AS type, r.currency, r.amount,
                     r.amount / r.exchange_rate_per_usd AS usd, r.exchange_rate_per_usd AS rate, r.channel,
                     r.Type IN {QUAL} AS qualifying
                     FROM raw r JOIN pseud p ON r."Customer ID" = p.cid JOIN sel s ON s.pid = p.pid
                     ORDER BY p.pid, r.Date, r."Transaction ID" """).df()
tx['after_test_cutoff'] = pd.to_datetime(tx.date) > pd.Timestamp('2026-08-01')
tx.to_csv(EXP / 'transactions_selected.csv', index=False)

manifest = {f.name: (sum(1 for _ in open(f)) - 1 if f.suffix == '.csv' else 'json') for f in sorted(EXP.iterdir())}
json.dump({'files': manifest, 'pseudonymised': True, 'customers_in_transactions': len(sel),
           'notes': {'worklist_test.csv': 'rank_usd / rank_raw = prototype ordering under USD vs raw value; actions from app.py rules',
                     'transactions_selected.csv': 'worklist top 300 (both orderings), audit top 500 (both), 50 insufficient-evidence demo customers, 4 named examples'}},
          open(EXP / 'MANIFEST.json', 'w'), indent=2)
print(json.dumps(manifest, indent=2))
