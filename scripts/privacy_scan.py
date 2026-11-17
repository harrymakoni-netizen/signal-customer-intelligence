"""Privacy scan: tracked files and build outputs must contain no personal data.

Checks every git-tracked file plus build outputs (.output/, .vercel/output/, data/out/) for:
  - email addresses
  - Zimbabwe phone numbers (+263 / 00263 / 07x xxx xxxx)
  - Zimbabwe national ID patterns (two digits, a dash, six or seven digits, a letter, two digits)
  - customer-style identifiers that are not pseudonyms (only C-\\d{5}, and T-\\d{4} in synthetic
    test fixtures, may appear)
Exits non-zero on any hit. Usage: python scripts/privacy_scan.py
       python scripts/privacy_scan.py --root /app   (every file under a folder, e.g. inside the container
                                                       image, where there is no git; also fails on any
                                                       .parquet, .db or .env file)
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUILD_DIRS = [".output", ".vercel/output", "data/out"]
SKIP_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".svg", ".woff", ".woff2", ".parquet", ".db", ".zip", ".map"}
SKIP_FILES = {"bun.lock", "package-lock.json"}  # dependency integrity hashes, no customer content

EMAIL = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
# (?<![\d.]) stops decimal fractions such as 3867.0713111534 from matching
PHONE = re.compile(r"(?<![\d.])(?:\+263|00263)[\s-]?\d{2}[\s-]?\d{3}[\s-]?\d{3,4}\b|(?<![\d.])07[1378][\s-]?\d{3}[\s-]?\d{4}\b")
NATIONAL_ID = re.compile(r"\b\d{2}-\d{6,7}[\s-]?[A-Z][\s-]?\d{2}\b")
# Customer-style IDs: a short capital-letter prefix, a dash, then three or more digits
CUSTOMER_LIKE = re.compile(r"\b([A-Z]{1,4})-(\d{3,})\b")
ALLOWED_ID = re.compile(r"^(C-\d{5}|T-\d{4})$")

# Known non-customer tokens of the same shape, with the reason they are allowed.
ALLOW_TOKENS = {
    "ISO-8601": "date standard", "UTF-8": "encoding", "SHA-256": "hash name", "SHA-512": "hash name",
    "ES-2022": "language target", "RFC-3339": "date standard",
    "AIP-193": "Google API Improvement Proposal number in the vendored @google/genai SDK",
}
# Emails allowed: placeholders and tooling addresses, never customer data.
ALLOW_EMAILS = {"noreply@anthropic.com"}
ALLOW_EMAIL_DOMAINS = ("example.com", "example.org", "users.noreply.github.com")
# Third-party library bundles carry their authors' licence headers (e.g. tailwind-merge's MIT notice).
VENDOR_PATH = re.compile(r"(^|/)(_libs|node_modules)/")


FORBIDDEN = re.compile(r"(\.parquet|\.db|\.db-journal|\.db-wal)$|(^|/)\.env")
TREE_SKIP = re.compile(r"(^|/)(node_modules|__pycache__)/")


def tree(root: Path) -> list[Path]:
    """Every file under root (no git): the image check."""
    return [f for f in root.rglob("*") if f.is_file() and not TREE_SKIP.search(str(f.relative_to(root)))]


def files() -> list[Path]:
    if ROOT_OVERRIDE is not None:
        return [f for f in tree(ROOT_OVERRIDE) if f.suffix.lower() not in SKIP_SUFFIXES and f.name not in SKIP_FILES]
    tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
    out = [ROOT / f for f in tracked]
    for d in BUILD_DIRS:
        p = ROOT / d
        if p.exists():
            out += [f for f in p.rglob("*") if f.is_file()]
    return [f for f in out if f.suffix.lower() not in SKIP_SUFFIXES and f.name not in SKIP_FILES]


def scan() -> list[str]:
    hits: list[str] = []
    if ROOT_OVERRIDE is not None:
        for f in tree(ROOT_OVERRIDE):
            if FORBIDDEN.search(str(f.relative_to(ROOT_OVERRIDE))):
                hits.append(f"{f}: forbidden file (raw data, database or env file)")
    for f in files():
        try:
            text = f.read_text(errors="ignore")
        except (IsADirectoryError, FileNotFoundError):
            continue
        rel = f.relative_to(ROOT_OVERRIDE or ROOT)
        for m in EMAIL.finditer(text):
            e = m.group(0)
            if e in ALLOW_EMAILS or e.endswith(ALLOW_EMAIL_DOMAINS) or VENDOR_PATH.search(str(rel)):
                continue
            hits.append(f"{rel}: email {e}")
        for m in PHONE.finditer(text):
            hits.append(f"{rel}: phone-like {m.group(0)}")
        for m in NATIONAL_ID.finditer(text):
            hits.append(f"{rel}: national-ID-like {m.group(0)}")
        for m in CUSTOMER_LIKE.finditer(text):
            tok = m.group(0)
            if ALLOWED_ID.match(tok) or tok in ALLOW_TOKENS:
                continue
            hits.append(f"{rel}: non-pseudonym identifier {tok}")
    return hits


ROOT_OVERRIDE: Path | None = None

if __name__ == "__main__":
    if "--root" in sys.argv:
        ROOT_OVERRIDE = Path(sys.argv[sys.argv.index("--root") + 1]).resolve()
    n = len(files())
    hits = scan()
    if hits:
        print(f"PRIVACY SCAN FAILED: {len(hits)} hits in {n} files")
        for h in sorted(set(hits))[:200]:
            print("  " + h)
        sys.exit(1)
    where = f"files under {ROOT_OVERRIDE}" if ROOT_OVERRIDE else "files (tracked files + build outputs)"
    print(f"Privacy scan passed: 0 hits in {n} {where}")
