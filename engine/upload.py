"""D2 upload wizard, engine side: profile uploaded files and turn the wizard's answers into a dataset yaml.

Called by the server as a subprocess with fixed arguments:
  python -m engine profile --file <path> [--file <path>]       -> JSON on stdout
  python -m engine wizard-yaml --spec <spec.json> --out <yaml>  -> writes a validated dataset yaml
Nothing here sends data anywhere; samples of identifier-like columns are masked.
"""

from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path

import duckdb
import yaml

from .db import connect
from .schema import FIELDS, DatasetConfig

LOW_CARD = 50
SAMPLES = 20
# Name heuristics: canonical field -> normalised source names (lower case, letters and digits only).
SYNONYMS: dict[str, list[str]] = {
    "customer_id": ["customerid", "custid", "customer", "clientid", "acctref", "accountid", "account", "cif"],
    "txn_id": ["txnid", "transactionid", "ref", "reference", "txnref", "id", "txnseq"],
    "txn_date": ["txndate", "date", "transactiondate", "postedon", "postingdate", "valuedate", "bookingdate"],
    "txn_ts": ["txnts", "timestamp", "datetime", "txntime"],
    "txn_type": ["txntype", "type", "kind", "transactiontype", "category"],
    "txn_status": ["txnstatus", "status", "state"],
    "currency": ["currency", "ccy", "cur"],
    "amount_native": ["amountnative", "amount", "amt", "value"],
    "fx_rate": ["fxrate", "rate", "usdperunit", "exchangerate"],
    "fx_rate_date": ["fxratedate", "ratedate"],
    "amount_usd_supplied": ["amountusdsupplied", "amountusd", "usdamt", "usdamount"],
    "channel": ["channel", "via", "medium"],
    "segment": ["segment", "tier", "customersegment"],
    "products_held": ["productsheld", "products", "productlist"],
    "kyc_status": ["kycstatus", "kyc", "kycflag"],
    "risk_rating": ["riskrating", "risk", "riskgrade"],
    "customer_status": ["customerstatus", "acctstate", "accountstatus", "status"],
    "branch": ["branch", "branchname", "homebranch"],
    "province": ["province", "branchprovince", "region"],
}
ID_LIKE = re.compile(r"(id|ref|name|phone|mobile|email|national|passport|address|dob|birth)", re.I)
DATE_FORMATS = ["%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%d-%m-%Y", "%Y/%m/%d", "%d.%m.%Y", "%Y%m%d"]


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.lower())


def _relation(path: Path) -> str:
    p = str(path).replace("'", "''")
    # CSV read exactly as ingest reads it: header row, every column as text (types are the yaml's job)
    return f"read_parquet('{p}')" if path.suffix.lower() == ".parquet" else f"read_csv('{p}', header=true, all_varchar=true)"


def _mask(v: str) -> str:
    return v[:1] + "***" if v else v


def profile_file(path: Path, level: str) -> dict:
    con = connect()
    rel = _relation(path)
    rows = con.execute(f"SELECT count(*) FROM {rel}").fetchone()[0]
    cols = []
    for name, typ, *_ in con.execute(f"DESCRIBE SELECT * FROM {rel}").fetchall():
        q = f'"{name}"'.replace("'", "''")
        distinct = con.execute(f"SELECT count(DISTINCT {q}) FROM {rel}").fetchone()[0]
        samples = [r[0] for r in con.execute(f"SELECT DISTINCT CAST({q} AS VARCHAR) FROM {rel} WHERE {q} IS NOT NULL LIMIT {SAMPLES}").fetchall()]
        id_like = bool(ID_LIKE.search(name)) or (rows and distinct > 0.9 * rows and "VARCHAR" in typ.upper())
        col = {"name": name, "type": typ, "distinct": int(distinct), "id_like": bool(id_like),
               "samples": [_mask(s) for s in samples] if id_like else samples}
        if distinct <= LOW_CARD and not id_like:
            col["values"] = {str(v): int(n) for v, n in con.execute(
                f"SELECT CAST({q} AS VARCHAR), count(*) FROM {rel} GROUP BY 1 ORDER BY 2 DESC").fetchall()}
        cols.append(col)
    return {"file": path.name, "level": level, "rows": int(rows), "columns": cols,
            "suggested": suggest(cols, level)}


# Uploaded data is real bank data: it never carries names, so the wizard neither suggests nor accepts a display name.
NEVER_UPLOADED = {"display_name"}


def suggest(cols: list[dict], level: str) -> dict[str, str]:
    """canonical field -> source column, by name; each column used once, each field once."""
    used, out = set(), {}
    fields = [f for f, d in FIELDS.items() if (d.level == level or f == "customer_id") and f not in NEVER_UPLOADED]
    for f in fields:
        for c in cols:
            if c["name"] not in used and _norm(c["name"]) in SYNONYMS.get(f, [_norm(f)]):
                out[f] = c["name"]
                used.add(c["name"])
                break
    return out


def detect_date_format(samples: list[str]) -> dict:
    for fmt in DATE_FORMATS:
        try:
            parsed = [datetime.strptime(s, fmt).date().isoformat() for s in samples if s]
        except ValueError:
            continue
        if parsed:
            return {"format": fmt, "preview": [{"raw": a, "parsed": b} for a, b in zip(samples[:3], parsed[:3])]}
    return {"format": None, "preview": []}


TS_FORMATS = ["%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%d/%m/%Y %H:%M:%S", "%m/%d/%Y %H:%M:%S", "%Y-%m-%d %H:%M",
              "%d/%m/%Y %H:%M"]
DETECT_SAMPLE = 500  # distinct non-empty values read from a column to find its date format


def detect_column_format(path: Path, column: str, kind: str) -> str | None:
    """Date/timestamp format of one source column, found the same way as for txn_date (every sampled value must parse).

    Only text (CSV) sources need a format; a parquet column already carries its type. None when nothing fits.
    """
    if path.suffix.lower() == ".parquet":
        return None
    con = connect()
    q = f'"{column}"'.replace("'", "''")
    rows = con.execute(f"SELECT DISTINCT CAST({q} AS VARCHAR) FROM {_relation(path)} WHERE {q} IS NOT NULL "
                       f"AND TRIM(CAST({q} AS VARCHAR)) <> '' LIMIT {DETECT_SAMPLE}").fetchall()
    vals = [r[0].strip() for r in rows]
    for fmt in (TS_FORMATS if kind == "timestamp" else DATE_FORMATS):
        try:
            parsed = [datetime.strptime(v, fmt) for v in vals]
        except ValueError:
            continue
        if parsed:
            return fmt
    return None


def fill_date_formats(spec: dict) -> dict[str, str]:
    """date_formats for EVERY mapped date/timestamp field of a CSV source, not only txn_date.

    A format the wizard already sent wins; the rest are detected from the file, so a second date column
    (onboarding_date, fx_rate_date, txn_ts) is never left as text with no format.
    """
    out = dict(spec.get("date_formats") or {})
    sources = [(spec.get("transactions_path"), spec.get("transaction_columns") or {}),
               (spec.get("customers_path"), spec.get("customer_columns") or {})]
    for path, cols in sources:
        if not path:
            continue
        for field, column in cols.items():
            fdef = FIELDS.get(field)
            if fdef is None or fdef.kind not in ("date", "timestamp") or field in out:
                continue
            fmt = detect_column_format(Path(path), column, fdef.kind)
            if fmt:
                out[field] = fmt
    return out


def profile(paths: list[Path]) -> dict:
    files = [profile_file(p, "transaction" if i == 0 else "customer") for i, p in enumerate(paths)]
    t = files[0]
    date_col = t["suggested"].get("txn_date")
    date = {"column": date_col, "format": None, "preview": []}
    col = next((c for c in t["columns"] if c["name"] == date_col), None)
    if col and "VARCHAR" in col["type"].upper():
        date |= detect_date_format(col["samples"])
    required = [f for f, d in FIELDS.items() if d.required]
    return {"files": files, "date": date, "required": required,
            "canonical": {f: {"level": d.level, "required": d.required, "doc": d.doc} for f, d in FIELDS.items()
                          if f not in NEVER_UPLOADED}}


def _value_maps(spec: dict) -> dict:
    """The wizard's value maps; known_products is filled from the customer file when products_held is mapped and
    the wizard sent no list, so the product-gap rule and the credit-product block work on uploads too."""
    vm = dict(spec["value_maps"])
    col = (spec.get("customer_columns") or {}).get("products_held")
    if col and spec.get("customers_path") and not vm.get("known_products"):
        vm["known_products"] = product_tokens(Path(spec["customers_path"]), col, spec.get("products_separator", " | "))
    return vm


def product_tokens(path: Path, column: str, sep: str) -> list[str]:
    """Distinct products in a delimited column (one cell may hold several), sorted. CSV or parquet."""
    con = connect()
    q = f'"{column}"'.replace("'", "''")
    s = sep.replace("'", "''")
    rows = con.execute(
        f"SELECT DISTINCT TRIM(t) FROM (SELECT unnest(string_split(CAST({q} AS VARCHAR), '{s}')) AS t FROM {_relation(path)} "
        f"WHERE {q} IS NOT NULL) WHERE TRIM(t) <> '' ORDER BY 1"
    ).fetchall()
    return [r[0] for r in rows]


def write_yaml(spec: dict, out: Path) -> Path:
    """Spec (the wizard's answers, JSON) -> a dataset yaml validated by the same schema as hand-written ones."""
    doc = {
        "name": spec["name"],
        "description": spec.get("description") or f"Uploaded: {spec['name']} · not validated by SIGNAL team",
        "engineering_test_only": False,
        "transactions": {"path": spec["transactions_path"]},
        **({"customers": {"path": spec["customers_path"]}, "customer_join_column": spec["customer_join_column"]}
           if spec.get("customers_path") else {}),
        "transaction_columns": spec["transaction_columns"],
        "customer_columns": spec.get("customer_columns", {}),
        "date_formats": fill_date_formats(spec),
        **({"fx_direction": spec["fx_direction"]} if spec.get("fx_direction") else {}),
        "products_separator": spec.get("products_separator", " | "),
        "pseudonymise": True,
        "value_maps": _value_maps(spec),
        "dates": {}, "thresholds": {},
    }
    DatasetConfig.model_validate(doc)  # same validation as any dataset yaml
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("# Written by the SIGNAL upload wizard. Thresholds are the engine defaults (uncalibrated for this "
                   "dataset until evaluate results are reviewed).\n" + yaml.safe_dump(doc, sort_keys=False))
    return out


def main_profile(files: list[str]) -> None:
    print(json.dumps(profile([Path(f) for f in files]), default=str))


def main_wizard(spec: str, out: str) -> None:
    write_yaml(json.loads(Path(spec).read_text()), Path(out))
    print(json.dumps({"yaml": out}))
