"""CLI: python -m engine <command>. Later stages add ingest, features, decide, evaluate and build."""

import argparse
import json
import sys

from . import __version__
from .check import run_check
from .ingest import IngestError, ingest


def _limit_memory() -> None:
    """SIGNAL_MEM_LIMIT_MB caps this process's address space (set by the server for upload jobs)."""
    import os

    mb = os.environ.get("SIGNAL_MEM_LIMIT_MB")
    if mb:
        import resource

        lim = int(mb) * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (lim, lim))


def main(argv: list[str] | None = None) -> int:
    _limit_memory()
    p = argparse.ArgumentParser(prog="python -m engine", description="SIGNAL decision engine")
    p.add_argument("--version", action="version", version=__version__)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check", help="verify the two input parquet files in SIGNAL_DATA")
    pi = sub.add_parser("ingest", help="map a dataset to the canonical schema, validate and cache it")
    pi.add_argument("--dataset", required=True, help="path to datasets/<name>.yaml")
    pf = sub.add_parser("features", help="build the feature store as of a scoring date (needs ingest)")
    pf.add_argument("--dataset", default="datasets/synthetic_wallet.yaml")
    pf.add_argument("--as-of", required=True, help="scoring date, YYYY-MM-DD")
    pd_ = sub.add_parser("decide", help="run the decision engine for every eligible customer")
    pd_.add_argument("--dataset", default="datasets/synthetic_wallet.yaml")
    pd_.add_argument("--as-of", required=True)
    pe = sub.add_parser("evaluate", help="recency vs rhythm validation on a dataset (writes eval.json)")
    pe.add_argument("--dataset", default="datasets/synthetic_wallet.yaml")
    pe.add_argument("--suite", choices=["basic", "all"], default="basic",
                    help="all: also run the pre-registered validation programme (E1-E4) -> validation_v2.json")
    pe.add_argument("--out", default=None, help="output root for validation_v2.json (default outputs/engine)")
    pp = sub.add_parser("profile", help="upload wizard: profile 1-2 files (columns, types, samples, suggestions)")
    pp.add_argument("--file", action="append", required=True)
    pw = sub.add_parser("wizard-yaml", help="upload wizard: write a dataset yaml from the wizard's JSON answers")
    pw.add_argument("--spec", required=True)
    pw.add_argument("--out", required=True)
    ps = sub.add_parser("sandbox", help="J4: re-run the rules at one date with changed thresholds (writes nothing)")
    ps.add_argument("--dataset", required=True)
    ps.add_argument("--as-of", required=True)
    ps.add_argument("--overrides", required=True, help='JSON object of flat keys, e.g. {"help_gap_excess_min": 3}')
    pc = sub.add_parser("contact-outcomes", help="measure 30-day returns from engine activity outputs")
    pc.add_argument("--activity", required=True, help="path to the engine's contact_activity.json")
    pc.add_argument("--as-of", required=True, help="last day to observe, YYYY-MM-DD")
    pr = sub.add_parser("reindex", help="rewrite <out>/index.json from the datasets present (after a delete)")
    pr.add_argument("--out", required=True)
    pb = sub.add_parser("build", help="write the dashboard data layer to outputs/engine/<dataset>/<as_of>/")
    pb.add_argument("--dataset", default="datasets/synthetic_wallet.yaml")
    pb.add_argument("--as-of", help="one scoring date; omit to build every scoring date of the dataset")
    pb.add_argument("--out", default="outputs/engine")
    pg = sub.add_parser("segments", help="rewrite <out>/<dataset>/segments.json (behavioural k-means; needs build)")
    pg.add_argument("--dataset", default="datasets/synthetic_wallet.yaml")
    pg.add_argument("--out", default="outputs/engine")
    pt = sub.add_parser("trends", help="rewrite <out>/<dataset>/trends.json (monthly dormancy trend; needs ingest)")
    pt.add_argument("--dataset", default="datasets/synthetic_wallet.yaml")
    pt.add_argument("--out", default="outputs/engine")
    pr2 = sub.add_parser("revenue", help="rewrite revenue.json and alerts.json for every scoring date (needs ingest)")
    pr2.add_argument("--dataset", default="datasets/synthetic_wallet.yaml")
    pr2.add_argument("--out", default="outputs/engine")
    pp2 = sub.add_parser("profiles", help="rewrite profiles.json for every scoring date (channels, products, reasons)")
    pp2.add_argument("--dataset", default="datasets/synthetic_wallet.yaml")
    pp2.add_argument("--out", default="outputs/engine")
    args = p.parse_args(argv)
    if args.cmd == "profiles":
        from pathlib import Path

        from .build import build_profiles_only

        print(json.dumps(build_profiles_only(args.dataset, Path(args.out)), indent=2))
        return 0
    if args.cmd == "revenue":
        from pathlib import Path

        from .build import build_revenue_only

        print(json.dumps(build_revenue_only(args.dataset, Path(args.out)), indent=2))
        return 0
    if args.cmd == "trends":
        from pathlib import Path

        from .build import build_trends_only

        print(json.dumps(build_trends_only(args.dataset, Path(args.out)), indent=2))
        return 0
    if args.cmd == "segments":
        from pathlib import Path

        from .build import build_segments_only

        print(json.dumps(build_segments_only(args.dataset, Path(args.out)), indent=2))
        return 0
    if args.cmd == "check":
        r = run_check()
        print(json.dumps(r, indent=2, default=str))
        return 0 if r["passed"] else 1
    if args.cmd == "ingest":
        try:
            r = ingest(args.dataset)
        except IngestError as e:
            print(f"ingest stopped: {e}", file=sys.stderr)
            return 1
        print(open(f"{r['out']}/validation.txt").read())
        caps = r["summary"]["capabilities"]
        print("Capabilities:")
        for k, v in caps.items():
            print(f"  {'ON ' if v['enabled'] else 'OFF'} {k}: {v['detail']}")
        print("Dates:", {k: v for k, v in r["summary"]["dates"].items() if k != "source"})
        print(f"Cache: {r['cache']}   Reports: {r['out']}")
        return 0
    if args.cmd == "features":
        from .features import Store, build_features, dq_report

        store = Store(args.dataset)
        f = build_features(args.as_of, store=store)
        e = f[f.eligible]
        ev = e[e.evidence != "Insufficient"]
        prev = ev.inactive_90.astype(float).mean() if len(ev) and ev.inactive_90.notna().all() else None
        print(json.dumps({
            "as_of": args.as_of, "customers_with_history": len(f), "eligible": len(e),
            "reactivation_group": int((~f.eligible).sum()), "evaluated": len(ev),
            "prevalence_evaluated": prev, "evidence_mix": e.evidence.value_counts().to_dict(),
            "dq": dq_report(store), "cache": str(store.dir / f"features_{args.as_of}.parquet"),
        }, indent=2, default=str))
        return 0
    if args.cmd == "decide":
        from collections import Counter

        from .decide import counts, decide_all

        d, _, ctx = decide_all(args.as_of, args.dataset)
        print(json.dumps({
            "as_of": args.as_of, "eligible": len(d), "actions": counts(d),
            "sell_products": dict(Counter(x.suggested_product for x in d if x.action == "Sell")),
            "rules": dict(Counter(x.rule_id for x in d)),
            "early_warning": sum(x.early_warning for x in d),
            "investigate": "no rule defined",
        }, indent=2))
        return 0
    if args.cmd == "sandbox":
        from .sandbox import main as sandbox_main

        sandbox_main(args.dataset, args.as_of, args.overrides)
        return 0
    if args.cmd == "contact-outcomes":
        from datetime import date
        from pathlib import Path

        from .contact_outcomes import measure

        index = json.loads(Path(args.activity).read_text())
        windows = json.load(sys.stdin)
        print(json.dumps(measure(index, date.fromisoformat(args.as_of), windows)))
        return 0
    if args.cmd == "reindex":
        from pathlib import Path

        from .build import write_index

        print(json.dumps({"datasets": [d["name"] for d in write_index(Path(args.out))["datasets"]]}))
        return 0
    if args.cmd == "profile":
        from .upload import main_profile

        main_profile(args.file)
        return 0
    if args.cmd == "wizard-yaml":
        from .upload import main_wizard

        main_wizard(args.spec, args.out)
        return 0
    if args.cmd == "evaluate" and args.suite == "all":
        from .validation import run_suite

        from pathlib import Path as _P

        v = run_suite(args.dataset, _P(args.out) if args.out else None)
        if v["engineering_test_only"]:
            print("NOTE: engineering-test dataset; these numbers are not evidence of model performance.")
        e1, e2 = v["e1_early_warning"], v["e2_calibration"]
        print(f"E1 early-warning model test: {e1['label']}  validation A/B "
              f"{e1['by_date']['validation']['pr_auc_a']} / {e1['by_date']['validation']['pr_auc_b']}; "
              f"test B-A 95% CI {e1['test_bootstrap_b_minus_a']['ci95']}")
        print(f"E2 display gate: {e2['display_gate']['label']} (calibrator {e2['chosen_calibrator']}, "
              f"test ECE {e2['results'][e2['chosen_calibrator']]['test_ece']})")
        print(f"E4 inactivity absorbing: {v['e4_artifacts']['absorbing']}")
        print(f"wrote outputs/engine/{v['dataset']}/validation_v2.json")
        return 0
    if args.cmd == "evaluate":
        from .evaluate import evaluate

        r = evaluate(args.dataset)
        if r["engineering_test_only"]:
            print("NOTE: engineering-test dataset; these numbers are not evidence of model performance.")
        print(f"{'split':<11}{'win':>4}{'n':>8}  recency  overdue  gap_excess  overdue>recency")
        for c in r["cells"]:
            a = c["pr_auc"]
            fmt = lambda v: f"{v:7.3f}" if v is not None else "    n/a"
            print(f"{c['split']:<11}{c['window']:>4}{c['n']:>8}  {fmt(a['recency'])}  {fmt(a['overdue_ratio'])}"
                  f"  {fmt(a['gap_excess'])}     {c['overdue_beats_recency']}")
        for b in r["bootstrap"]:
            print(f"bootstrap test w<={b['window']}: mean diff {b['mean_diff']:+.3f}, 95% CI "
                  f"[{b['ci95'][0]:+.3f}, {b['ci95'][1]:+.3f}]")
        v = r["early_warning_result"]
        print(f"Early-warning result {'HOLDS' if v['holds'] else 'DOES NOT HOLD'} on {r['dataset']}: {v}")
        return 0
    if args.cmd == "build":
        from pathlib import Path

        from .build import build_dataset, build_one_date

        out = Path(args.out)
        r = build_one_date(args.dataset, args.as_of, out) if args.as_of else build_dataset(args.dataset, out)
        print(json.dumps(r, indent=2))
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
