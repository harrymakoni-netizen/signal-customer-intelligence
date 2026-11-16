"""CLI: python -m engine <command>. Later stages add ingest, features, decide, evaluate and build."""

import argparse
import json
import sys

from . import __version__
from .check import run_check


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m engine", description="SIGNAL decision engine")
    p.add_argument("--version", action="version", version=__version__)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check", help="verify the two input parquet files in SIGNAL_DATA")
    args = p.parse_args(argv)
    if args.cmd == "check":
        r = run_check()
        print(json.dumps(r, indent=2, default=str))
        return 0 if r["passed"] else 1
    return 2


if __name__ == "__main__":
    sys.exit(main())
