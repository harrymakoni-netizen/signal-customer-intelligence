"""Build the dashboard's src/data JSON from the pipeline outputs in outputs/.

Usage:  python3 scripts/build_data.py [outputs_dir]

Every customer row written here comes from a pipeline output file:
  audit_rankings.csv       -> src/data/audit_rankings.json  (Tab 1 tables, Top-K, rank shift)
  engine/worklist.json     -> src/data/worklist.json        (Tab 3: decision engine output)
  snapshot_*.csv           -> src/data/snapshots.json       (Tab 2 customer rhythm, selected customers)
  transactions_selected.csv-> src/data/transactions.json    (timeline dots, evidence drawer)
  summary.json, metrics_table.csv, calibration_bins.csv -> src/data/audit.json, evaluation.json
Nothing is generated or interpolated. Values are only rounded to display precision.
The script stops with an error if the files disagree with each other or with summary.json.
"""

import csv
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "outputs"
DATA = ROOT / "src" / "data"
DAY0 = date(2026, 1, 1)  # day numbers in the app count from this date (meta.day0)
PERIODS = [  # (key, label, snapshot file, summary key)
    ("train", "Training", "snapshot_train.csv", "train"),
    ("validation", "Validation", "snapshot_validation.csv", "validation"),
    ("test", "Test", "snapshot_test.csv", "test"),
    ("demo", "Evidence demo", "snapshot_demo.csv", None),
]
EVIDENCE = ["Adequate", "Limited", "Insufficient"]


def read(name):
    with open(OUT / name, newline="") as f:
        return list(csv.DictReader(f))


def day(s):
    return (date.fromisoformat(s[:10]) - DAY0).days


def num(s, dp=None):
    if s in ("", None):
        return None
    v = float(s)
    if dp is None:
        return int(v) if v.is_integer() else v
    v = round(v, dp)
    return int(v) if v.is_integer() else v


def check(cond, msg):
    if not cond:
        sys.exit(f"build_data: check failed: {msg}")


def write(name, obj):
    path = DATA / name
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"wrote {path.relative_to(ROOT)} ({path.stat().st_size / 1024:,.0f} KB)")


summary = json.loads((OUT / "summary.json").read_text())
manifest = json.loads((OUT / "MANIFEST.json").read_text())
for fname, n in manifest["files"].items():
    if fname.endswith(".csv"):
        check(len(read(fname)) == n, f"{fname} has {n} rows per MANIFEST.json")

# ---------- Tab 1: currency audit ----------
ranks = read("audit_rankings.csv")
ca = summary["currency_audit"]
check(len(ranks) == ca["customers"] == 6513, "audit_rankings.csv has every audited customer")
check(len({r["pid"] for r in ranks}) == len(ranks), "one row per pseudonym")
for col in ("raw_rank", "usd_rank"):
    check(sorted(int(r[col]) for r in ranks) == list(range(1, len(ranks) + 1)), f"{col} is 1..N")
audit_rows = sorted(
    (
        {
            "pid": r["pid"],
            "currency": r["currency"],
            "native_total": num(r["native_total"], 2),
            "raw_rank": int(r["raw_rank"]),
            "usd_total": num(r["usd_total"], 2),
            "usd_rank": int(r["usd_rank"]),
        }
        for r in ranks
    ),
    key=lambda r: r["raw_rank"],
)
for t in ca["topk"]:  # the Top-K figures the app derives must equal the pipeline's
    k = t["K"]
    raw = [r for r in audit_rows if r["raw_rank"] <= k]
    usd = [r for r in audit_rows if r["usd_rank"] <= k]
    both = {r["pid"] for r in raw} & {r["pid"] for r in usd}
    check(len(both) == t["in_both"], f"in_both at K={k}")
    for side, rows in (("raw_ccy_mix", raw), ("usd_ccy_mix", usd)):
        mix = {}
        for r in rows:
            mix[r["currency"]] = mix.get(r["currency"], 0) + 1
        check(mix == t[side], f"{side} at K={k}")
top20 = read("audit_top20.csv")
by_raw = {r["raw_rank"]: r for r in audit_rows}
by_usd = {r["usd_rank"]: r for r in audit_rows}
for r in top20:
    i = int(r["rank"])
    check(by_raw[i]["pid"] == r["raw_pid"] and by_usd[i]["pid"] == r["usd_pid"], f"top-20 row {i}")
write("audit_rankings.json", audit_rows)

dq = summary["data_quality"]
write(
    "audit.json",
    {
        "customersCompared": ca["customers"],
        "window": ca["window"],
        "exceptions": int(dq["bad_rates"]),
        "checks": [
            {"check": "Rows checked", "result": f"{dq['rows']:,}", "rows": dq["rows"], "status": "pass"},
            {"check": "Non-completed transactions", "result": f"{int(dq['non_completed']):,}", "rows": int(dq["non_completed"]), "status": "pass" if not dq["non_completed"] else "warn"},
            {"check": "Duplicate transaction IDs", "result": f"{dq['duplicate_tx_ids']:,}", "rows": dq["duplicate_tx_ids"], "status": "pass" if not dq["duplicate_tx_ids"] else "warn"},
            {"check": "Missing, zero or negative rates", "result": f"{int(dq['bad_rates']):,}", "rows": int(dq["bad_rates"]), "status": "pass" if not dq["bad_rates"] else "warn"},
            {"check": "Rate date differs from transaction date", "result": f"{int(dq['rate_date_mismatch']):,}", "rows": int(dq["rate_date_mismatch"]), "status": "pass" if not dq["rate_date_mismatch"] else "warn"},
            {"check": "Calculated vs supplied USD differs by more than US$0.01", "result": f"{int(dq['usd_diff_over_1c']):,} (largest difference US${dq['max_usd_diff']:.4f})", "rows": int(dq["usd_diff_over_1c"]), "status": "pass" if not dq["usd_diff_over_1c"] else "warn"},
            {"check": "One currency per customer in window", "result": f"{ca['customers']:,} of {ca['customers']:,}", "rows": ca["customers"], "status": "pass"},
        ],
        "membershipNote": f"{round(ca['topk'][-1]['replaced_share'] * 100)}% is the share of top-{ca['topk'][-1]['K']} list membership replaced, not an accuracy figure.",
        "qualityNote": f"Recomputed USD (native ÷ dated rate) matches the extract's supplied USD column on every row (largest difference US${dq['max_usd_diff']:.4f}). This shows internal consistency; it does not independently verify the rates.",
        "tieBreak": "Ties broken by value, then pseudonym, for stable ordering.",
    },
)

# ---------- Tab 3: worklist from the decision engine (outputs/engine, `python -m engine build`) ----------
ENG = OUT / "engine"
wl = json.loads((ENG / "worklist.json").read_text())
eng_summary = json.loads((ENG / "summary.json").read_text())
st = summary["test"]
check(eng_summary["as_of"] == st["cutoff"], "engine worklist is scored at the test date")
check(len(wl) == st["eligible"] == eng_summary["eligible"] == 19596, "worklist has every eligible test customer")
check([r["rank_usd"] for r in wl] == list(range(1, len(wl) + 1)), "worklist sorted by rank_usd")
check(sorted(r["rank_raw"] for r in wl) == list(range(1, len(wl) + 1)), "rank_raw is 1..N")
# event count, span, province and outcome are not in the engine contract; take them from the
# published test snapshot (Stage 1 tests show the engine's features equal it per customer)
snap_test = {r["pid"]: r for r in read("snapshot_test.csv")}
check(all(r["pid"] in snap_test for r in wl), "every worklist pid is in snapshot_test.csv")
tables = {k: [] for k in ("action", "reason", "risk_band", "evidence", "usd_tier", "segment", "branch", "province",
                          "rule_id", "suggested_product", "consistency")}


def code(col, v):
    t = tables[col]
    if v not in t:
        t.append(v)
    return t.index(v)


# positions 0-20 unchanged from the previous contract; engine fields appended
WCOLS = ["pid", "rank_usd", "rank_raw", "action", "reason", "risk_band", "recency", "med_gap", "iqr_gap",
         "gap_excess", "overdue_ratio", "n_total", "span", "evidence", "tier_segment", "usd_value_90",
         "raw_value_90", "segment", "branch", "province", "inactive_90",
         "rule_id", "suggested_product", "early_warning", "consistency", "n_products", "experimental"]
wrows = []
for r in wl:
    sn = snap_test[r["pid"]]
    wrows.append([
        r["pid"], r["rank_usd"], r["rank_raw"], code("action", r["action"]), code("reason", r["reason"]),
        code("risk_band", r["risk_band"]), r["recency"], num(r["med_gap"], 1), num(r["iqr_gap"], 1),
        num(r["gap_excess"], 3), num(r["overdue_ratio"], 3), int(sn["n_total"]), int(sn["span"]),
        code("evidence", r["evidence"]), code("usd_tier", r["tier_segment"]), num(r["usd_value_90"], 2),
        num(r["raw_value_90"], 2), code("segment", r["segment"]), code("branch", r["branch"]),
        code("province", sn["province"]), int(sn["inactive_90"]),
        code("rule_id", r["rule_id"]), code("suggested_product", r["suggested_product"]), 1 if r["early_warning"] else 0,
        code("consistency", r["consistency"]), r["n_products"], 1 if r["experimental"] else 0,
    ])
ACTIONS = ["Help", "Service first", "Sell", "Investigate", "Wait"]
counts = {k: sum(1 for r in wl if r["action"] == k) for k in ACTIONS}
check(sum(counts.values()) == len(wl), "every worklist action is a known action")
check(counts == eng_summary["actions"], "action counts match the engine summary")
write(
    "worklist.json",
    {
        "scoringDate": st["cutoff"],
        "windowEnd": st["window_end"],
        "columns": WCOLS,
        "tables": tables,
        "rows": wrows,
        "counts": counts,
        "sellProducts": eng_summary["sell_products"],
        "earlyWarning": eng_summary["early_warning"],
        "investigateTip": "Investigate: no rule defined yet. The engine reserves it for data issues or patterns shared by many customers and assigns none.",
        "rules": {
            "Help": "HELP_GAP · Recency priority Elevated or High (31–89 days silent) and gap excess ≥ 2 → Help (human-reviewed heuristic)",
            "Service first": "SVC_KYC · Sell candidate whose KYC is not Verified or account is not Active → Service first (resolve before any offer)",
            "Sell": "SELL_GAP · Normal risk, High or Top value within segment, two or fewer products → first product in the segment's preference list not held (credit skipped for High risk; SME Working Capital for SME only)",
            "Wait": "WAIT_EVIDENCE / WAIT_DEFAULT · Insufficient evidence, or no justified intervention → Wait",
            "Investigate": "No rule defined yet (count 0)",
        },
        "order": "ordered by action (Help, Service first, Sell, Investigate, Wait), then recency priority, then 90-day {value}, then pseudonym",
    },
)

# ---------- transactions for timelines and the drawer ----------
tx = read("transactions_selected.csv")
check(len({r["pid"] for r in tx}) == manifest["customers_in_transactions"], "transaction customer count")
tt = {"type": [], "currency": [], "channel": []}


def tcode(col, v):
    if v not in tt[col]:
        tt[col].append(v)
    return tt[col].index(v)


by_pid = {}
test_cut = day(summary["test"]["cutoff"])
for r in tx:
    d = day(r["date"])
    after = r["after_test_cutoff"] == "True"
    check(after == (d > test_cut), "after_test_cutoff flag matches the test scoring date")
    by_pid.setdefault(r["pid"], []).append([
        d, tcode("type", r["type"]), tcode("currency", r["currency"]), num(r["amount"], 2), num(r["usd"], 2),
        num(r["rate"], 5), tcode("channel", r["channel"]), 1 if r["qualifying"] == "True" else 0, 1 if after else 0,
    ])
# Engine-exported timelines (customer/{pid}.json) fill customers missing from transactions_selected.csv,
# e.g. new top-300 entries under the engine's ordering. Same extract; activity types from the engine summary.
activity_types = set(eng_summary["activity_types"])
from_engine = 0
for f in sorted((ENG / "customer").glob("C-*.json")):
    pid = f.stem
    if pid in by_pid:
        continue
    cf = json.loads(f.read_text())
    for t in cf["timeline"]:
        d = day(t["date"])
        by_pid.setdefault(pid, []).append([
            d, tcode("type", t["type"]), tcode("currency", t["currency"]), num(str(t["amount_native"]), 2),
            num(str(t["usd"]), 2), num(str(t["rate"]), 5), tcode("channel", t["channel"]),
            1 if t["type"] in activity_types else 0, 1 if d > test_cut else 0,
        ])
    from_engine += 1
print(f"timelines: {len(by_pid) - from_engine} from transactions_selected.csv, {from_engine} from engine customer files")
write("transactions.json", {"columns": ["day", "type", "currency", "amount", "usd", "rate", "channel", "qualifying", "after_test_cutoff"], "tables": tt, "byPid": by_pid})

# ---------- Tab 2: customer snapshots for the exported customers ----------
SCOLS = ["last", "first", "n_total", "recency", "span", "med_gap", "iqr_gap", "gap_excess", "overdue_ratio",
         "eligible", "evidence", "inactive_90", "segment", "branch"]
wanted = set(by_pid)
snapshots, periods = {}, []
test_pids = None
for key, label, fname, skey in PERIODS:
    rows = read(fname)
    if key == "test":
        test_pids = {r["pid"] for r in rows}
    elig = [r for r in rows if r["eligible"] == "True"]
    mix = {e: sum(1 for r in elig if r["evidence"] == e) for e in EVIDENCE}
    cutoff, window_end = rows[0]["cutoff"], rows[0]["window_end"]
    if skey:
        sp = summary["splits"][skey]
        check(sp["cutoff"] == cutoff and sp["window_end"] == window_end, f"{key} dates")
        check({k: v for k, v in mix.items() if v} == summary["evidence_by_split"][skey], f"{key} evidence mix")
        evaluated = [r for r in elig if r["evidence"] != "Insufficient"]
        check(len(evaluated) == sp["eligible_evaluated"], f"{key} evaluated count")
        prevalence = sp["prevalence"]
    else:
        ed = summary["evidence_demo"]
        check(ed["cutoff"] == cutoff and ed["eligible"] == len(elig) and ed["mix"] == {k: v for k, v in mix.items() if v}, "demo evidence mix")
        prevalence = None  # no outcome metrics supplied for the evidence demo
    periods.append({
        "key": key, "label": label, "score": day(cutoff), "end": day(window_end), "cutoff": cutoff,
        "windowEnd": window_end, "evaluated": key != "demo", "eligible": len(elig),
        "prevalence": prevalence, "evidence": mix,
        "abstention": mix["Insufficient"] / len(elig),
    })
    snapshots[key] = {
        r["pid"]: [
            day(r["last"]), day(r["first"]), int(r["n_total"]), int(r["recency"]), int(r["span"]),
            num(r["med_gap"], 1), num(r["iqr_gap"], 1), num(r["gap_excess"], 3), num(r["overdue_ratio"], 3),
            r["eligible"] == "True", r["evidence"], int(r["inactive_90"]), r["segment"], r["branch"],
        ]
        for r in rows
        if r["pid"] in wanted
    }
check(wanted <= test_pids, "every transaction customer is in snapshot_test")
check({r["pid"] for r in wl} <= test_pids and {r["pid"] for r in ranks} <= test_pids, "worklist and audit pseudonyms exist in snapshot_test")
write("snapshots.json", {"columns": SCOLS, "byPeriod": snapshots})

# ---------- evaluation (metrics_table.csv is the only source of outcome metrics) ----------
mt = read("metrics_table.csv")
method_keys = {
    "Recency baseline": ("recency", "Recency rule (primary)"),
    "Personal rhythm rule (gap excess)": ("rhythm", "Personal rhythm rule (gap excess)"),
    "XGBoost (rhythm) [chosen on validation]": ("model", "XGBoost with rhythm features (chosen on validation)"),
    "Ablation: LR without rhythm features": ("ablation", "Logistic regression without rhythm features (ablation)"),
    "Raw native value (high first)": ("raw", "Raw native value priority"),
    "USD value (high first)": ("usd", "USD value priority"),
}
methods = {}
for r in mt:
    check(r["ranking"] in method_keys, f"known ranking {r['ranking']}")
    check(r["scoring_date"] == summary["test"]["cutoff"] and int(r["evaluated"]) == st["evaluated"], "metrics are on the test cohort")
    key, label = method_keys[r["ranking"]]
    m = methods.setdefault(key, {"key": key, "label": label, "ranking": r["ranking"], "prAuc": float(r["pr_auc"]),
                                 "evaluated": int(r["evaluated"]), "coverage": float(r["coverage"]),
                                 "abstention": float(r["abstention_rate"]), "values": {}})
    m["values"][r["K"]] = {"precision": float(r["precision_at_k"]), "ciLow": float(r["ci95_low"]),
                           "ciHigh": float(r["ci95_high"]), "lift": float(r["lift_at_k"])}
check(abs(methods["model"]["prAuc"] - st["test_pr_auc"]["XGBoost (rhythm)"]) < 1e-12, "XGBoost PR-AUC matches summary")
ks = sorted({int(r["K"]) for r in mt})
g = summary["gate1_clean"]
gain = g["recency_plus_personal_timing_xgb"] - g["recency_only_xgb"]
write(
    "evaluation.json",
    {
        "periods": periods,
        "metricK": ks,
        "methods": list(methods.values()),
        "calibration": [{"bin": int(r["bin"]), "meanPred": float(r["mean_pred"]), "observed": float(r["observed"]), "n": int(r["n"])} for r in read("calibration_bins.csv")],
        "gate": f"Gate 1 not passed. On the untouched test date, personal timing added {gain:+.3f} PR-AUC over recency ({g['recency_only_xgb']:.3f} → {g['recency_plus_personal_timing_xgb']:.3f}). The worklist ranks risk by recency; personal timing is shown as evidence.",
        "reactivation": f"{st['already_inactive_90plus_reactivation_group']:,} customers already silent 90+ days at the test scoring date are reported separately as a reactivation group.",
        "footnote": f"Value rankings optimise transaction value, not inactivity. The XGBoost gain is treated as unproven: recent-count features partly reflect fixed transaction totals in this extract. Probabilities are hidden until recalibrated (Brier {st['brier']:.3f}).",
        "missingNote": "Outcome metrics were supplied for the test scoring date only (metrics_table.csv); other periods show them as unavailable.",
        "abstentionLabel": "Abstention (shown as 'Insufficient evidence', never as zero risk)",
        "legend": ["Qualifying event", "Observed after scoring date (not used by model)", "Usual gap (median ± IQR)", "Elapsed silence"],
        "timeline": {"beforeDays": 274, "afterDays": 90, "ticks": 6},
        "brier": st["brier"],
    },
)
print("all cross-file checks passed")
