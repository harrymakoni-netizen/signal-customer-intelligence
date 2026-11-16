"""CLI: python -m engine <command>. Later stages add ingest, features, decide, evaluate and build."""

import argparse
import json
import sys

from . import __version__
from .check import run_check
from .ingest import IngestError, ingest


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m engine", description="SIGNAL decision engine")
    p.add_argument("--version", action="version", version=__version__)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check", help="verify the two input parquet files in SIGNAL_DATA")
    pi = sub.add_parser("ingest", help="map a dataset to the canonical schema, validate and cache it")
    pi.add_argument("--dataset", required=True, help="path to datasets/<name>.yaml")
    args = p.parse_args(argv)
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
    return 2


if __name__ == "__main__":
    sys.exit(main())
