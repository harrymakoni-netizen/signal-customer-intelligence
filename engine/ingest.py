"""python -m engine ingest --dataset datasets/<name>.yaml

Loads a bank's files through its dataset yaml, maps them to the canonical schema,
pseudonymises customer IDs, classifies every code through value_maps, validates,
records which capabilities the data supports, and caches the result:

  data/cache/<dataset>/canonical.parquet   transactions, canonical columns
  data/cache/<dataset>/customers.parquet   one row per customer, current attributes
  data/out/<dataset>/validation.json|.txt  validation report
  data/out/<dataset>/summary.json          capabilities, dates, thresholds

Nothing about a specific bank is written here: names and codes come from the yaml.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import duckdb

from .db import connect
from . import __version__
from .config import load_dataset, thresholds
from .dates import resolve_dates
from .paths import CACHE_DIR, OUT_DIR, data_dir
from .schema import CURRENT_ONLY_FIELDS, FIELDS, REQUIRED_FIELDS, DatasetConfig

MAX_PSEUDONYMS = 99_999  # C-00001 … C-99999

# ISO currency codes accepted in import files, including legacy codes in historical data.
CURRENCIES = """AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD
CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD
HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL
LYD MAD MDL MGA MKD MMK MNT MOP MRO MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP
PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STD STN SVC SYP SZL THB TJS
TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VEF VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG ZWL""".split()


class IngestError(Exception):
    """Hard stop: the dataset cannot be mapped to the canonical schema."""


def _q(v: str) -> str:
    return "'" + v.replace("'", "''") + "'"


def _ident(v: str) -> str:
    return '"' + v.replace('"', '""') + '"'


def _in(col: str, values: list[str]) -> str:
    return f"({col} IN ({', '.join(_q(v) for v in values)}))" if values else "FALSE"


def _source(con, view: str, src, root: Path) -> list[tuple[str, str]]:
    p = Path(src.path)
    p = p if p.is_absolute() else root / p
    if not p.exists():
        raise IngestError(f"source file not found: {p}")
    if src.resolved_format() == "parquet":
        con.execute(f"CREATE VIEW {view} AS SELECT * FROM read_parquet({_q(str(p))})")
    else:  # read text as-is; types and formats come from the yaml, never guessed
        con.execute(
            f"CREATE VIEW {view} AS SELECT * FROM read_csv({_q(str(p))}, header=true, all_varchar=true,"
            f" delim={_q(src.csv_delimiter)})"
        )
    return [(r[0], r[1]) for r in con.execute(f"DESCRIBE SELECT * FROM {view}").fetchall()]


def _expr(field: str, col: str, src_type: str, ds: DatasetConfig) -> str:
    """SQL that turns a source column into the canonical type. Unparseable values become NULL."""
    c = _ident(col)
    kind = FIELDS[field].kind
    text = src_type.upper().startswith("VARCHAR")
    if kind in ("date", "timestamp"):
        target = "DATE" if kind == "date" else "TIMESTAMP"
        if text:
            fmt = ds.date_formats.get(field)
            if not fmt:
                raise IngestError(f"{field} is text in the source; add date_formats.{field} to the yaml")
            return f"TRY_CAST(try_strptime({c}, {_q(fmt)}) AS {target})"
        return f"TRY_CAST({c} AS {target})"
    if kind == "number":
        return f"TRY_CAST({c} AS DOUBLE)"
    return f"NULLIF(TRIM(CAST({c} AS VARCHAR)), '')"


def ingest(dataset: str | Path, data_root: Path | None = None, cache_root: Path | None = None,
           out_root: Path | None = None) -> dict:
    ds = load_dataset(dataset)
    cfg = thresholds(ds)
    root = data_root or data_dir()
    cache = (cache_root or CACHE_DIR) / ds.name
    out = (out_root or OUT_DIR) / ds.name
    cache.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    vm = ds.value_maps
    con = connect()
    report: dict = {"dataset": ds.name, "engine_version": __version__, "errors": [], "warnings": []}

    # ---- required fields: hard stop if missing ----
    try:
        t_cols = dict(_source(con, "src_t", ds.transactions, root))
        c_cols = dict(_source(con, "src_c", ds.customers, root)) if ds.customers else {}
    except (duckdb.Error, IngestError) as exc:
        reason = "A data file could not be read. It may be empty, truncated or formatted incorrectly."
        report.update(status="failed", errors=[reason])
        _write_report(out, report)
        raise IngestError(reason) from exc
    missing_map = [f for f in REQUIRED_FIELDS if f not in ds.transaction_columns]
    missing_src = [f"{f} -> {c}" for f, c in ds.transaction_columns.items() if c not in t_cols]
    missing_src += [f"{f} -> {c}" for f, c in ds.customer_columns.items() if c not in c_cols]
    if ds.customers and ds.customer_join_column not in c_cols:
        missing_src.append(f"customer_join_column -> {ds.customer_join_column}")
    report["required_fields"] = {f: f in ds.transaction_columns for f in REQUIRED_FIELDS}
    if missing_map or missing_src:
        if missing_map:
            report["errors"].append(f"Map the required fields: {', '.join(missing_map)}.")
        if missing_src:
            report["errors"].append(f"The file is missing mapped columns: {', '.join(missing_src)}.")
        report["status"] = "failed"
        _write_report(out, report)
        raise IngestError("; ".join(report["errors"]))

    # ---- map transactions ----
    tsel = [f"{_expr(f, c, t_cols[c], ds)} AS {f}" for f, c in ds.transaction_columns.items() if f != "customer_id"]
    raw_id = f"CAST({_ident(ds.transaction_columns['customer_id'])} AS VARCHAR)"
    txn_order = _ident(ds.transaction_columns["txn_id"])  # source order (numeric if numeric)
    try:
        con.execute(
            f"CREATE TABLE t AS SELECT {raw_id} AS raw_customer_id, {', '.join(tsel)},"
            f" row_number() OVER (ORDER BY {txn_order}) AS txn_seq FROM src_t"
        )
        if ds.customers:
            csel = [f"{_expr(f, c, c_cols[c], ds)} AS {f}" for f, c in ds.customer_columns.items()]
            con.execute(
                f"CREATE TABLE c AS SELECT CAST({_ident(ds.customer_join_column)} AS VARCHAR) AS raw_customer_id"
                + (", " + ", ".join(csel) if csel else "") + " FROM src_c"
            )
        else:
            con.execute("CREATE TABLE c AS SELECT DISTINCT raw_customer_id FROM t")

    except duckdb.Error as exc:
        reason = "The data file has an incomplete row or an invalid value. Check the file for truncated rows and consistent columns."
        report.update(status="failed", errors=[reason])
        _write_report(out, report)
        raise IngestError(reason) from exc

    checks = [
        ("SELECT count(*) = 0 FROM t", "The transactions file is empty. Add at least one transaction."),
        ("SELECT count(*) FROM t WHERE txn_date IS NULL", "Some transaction dates are blank or invalid. Check the selected date format."),
        ("SELECT count(*) FROM t WHERE raw_customer_id IS NULL OR trim(raw_customer_id) = ''",
         "Some transactions have no customer identifier."),
        (f"SELECT count(*) FROM t WHERE currency IS NULL OR upper(currency) NOT IN ({', '.join(map(_q, CURRENCIES))})",
         "Some transactions have missing or unknown currency codes. Use documented three-letter codes."),
    ]
    if ds.customers:
        checks += [
            ("SELECT count(*) = 0 FROM c", "The customers file is empty."),
            ("SELECT count(*) FROM c WHERE raw_customer_id IS NULL OR trim(raw_customer_id) = ''",
             "Some customer rows have no customer identifier."),
            ("SELECT count(*) FROM (SELECT raw_customer_id FROM c GROUP BY 1 HAVING count(*) > 1)",
             "The customers file has duplicate customer identifiers. Keep one row per customer."),
            ("SELECT count(*) FROM t ANTI JOIN c USING (raw_customer_id)",
             "Some transactions refer to customers missing from the customers file."),
        ]
    for sql, message in checks:
        if con.execute(sql).fetchone()[0]:
            report["errors"].append(message)
    if report["errors"]:
        report["status"] = "failed"
        _write_report(out, report)
        raise IngestError("; ".join(report["errors"]))

    # ---- pseudonymise: 'C-' + 5-digit dense rank of the raw ID (ascending) ----
    con.execute("CREATE TABLE ids AS SELECT raw_customer_id FROM t UNION SELECT raw_customer_id FROM c")
    n_ids = con.execute("SELECT count(*) FROM ids WHERE raw_customer_id IS NOT NULL").fetchone()[0]
    if n_ids > MAX_PSEUDONYMS:
        raise IngestError(f"{n_ids:,} customers exceed the C-00001…C-99999 pseudonym range")
    if ds.pseudonymise:
        con.execute(
            "CREATE TABLE pmap AS SELECT raw_customer_id, 'C-' || lpad(CAST(dense_rank() OVER"
            " (ORDER BY raw_customer_id) AS VARCHAR), 5, '0') AS customer_id FROM ids WHERE raw_customer_id IS NOT NULL"
        )
    else:
        con.execute("CREATE TABLE pmap AS SELECT raw_customer_id, raw_customer_id AS customer_id FROM ids")
    changed = con.execute("SELECT count(*) FROM pmap WHERE raw_customer_id <> customer_id").fetchone()[0]

    # ---- accounts: pseudonymised the same way ('A-' + 6-digit dense rank); already-pseudonymised ids are kept
    if ds.mapped("account_id"):
        n_acc = con.execute("SELECT count(DISTINCT account_id) FROM t WHERE account_id IS NOT NULL").fetchone()[0]
        if n_acc > 999_999:
            raise IngestError(f"{n_acc:,} accounts exceed the 6-digit account pseudonym range")
        if ds.pseudonymise:
            con.execute(
                "CREATE TABLE amap AS SELECT account_id AS raw_account_id, 'A-' || lpad(CAST(dense_rank() OVER"
                " (ORDER BY account_id) AS VARCHAR), 6, '0') AS acc FROM (SELECT DISTINCT account_id FROM t"
                " WHERE account_id IS NOT NULL)"
            )
            con.execute("UPDATE t SET account_id = amap.acc FROM amap WHERE t.account_id = amap.raw_account_id")

    # ---- classify codes through value_maps (explicit lists only) ----
    fx = ""
    if ds.mapped("fx_rate"):
        rate = "fx_rate" if ds.fx_direction == "native_per_usd" else "(1.0 / NULLIF(fx_rate, 0))"
        fx = f", CASE WHEN fx_rate > 0 THEN {rate} END AS fx_rate_canonical"
    con.execute(
        f"""CREATE TABLE canon AS SELECT p.customer_id, t.* EXCLUDE (raw_customer_id){fx},
            {_in('t.txn_type', vm.activity_types)} AS is_activity,
            {_in('t.txn_type', vm.bank_initiated_types)} AS is_bank_initiated,
            {_in('t.txn_status', vm.completed_statuses)} AS is_completed
            FROM t JOIN pmap p USING (raw_customer_id)"""
    )
    if fx:  # canonical fx_rate is native per USD
        con.execute("ALTER TABLE canon DROP COLUMN fx_rate")
        con.execute("ALTER TABLE canon RENAME COLUMN fx_rate_canonical TO fx_rate")

    # ---- customers: current attributes (current_only), one row each ----
    sep = ds.products_separator
    cust_cols = ["p.customer_id"]
    for f in ds.customer_columns:
        if f == "products_held":
            cust_cols.append(
                f"list_filter(list_transform(string_split(c.products_held, {_q(sep)}), lambda x: TRIM(x)), lambda x: x <> '')"
                " AS products_held"
            )
        else:
            cust_cols.append(f"c.{f}")
    con.execute(
        f"CREATE TABLE cust AS SELECT {', '.join(cust_cols)} FROM pmap p LEFT JOIN c USING (raw_customer_id)"
    )
    flags = []
    if ds.mapped("products_held"):
        flags.append("len(products_held) AS n_products")
    if ds.mapped("kyc_status"):
        flags.append(f"CASE WHEN kyc_status IS NOT NULL THEN {_in('kyc_status', vm.kyc_pass)} END AS kyc_pass")
    if ds.mapped("customer_status"):
        flags.append(f"CASE WHEN customer_status IS NOT NULL THEN {_in('customer_status', vm.customer_status_pass)} END AS status_pass")
    if ds.mapped("risk_rating"):
        flags.append(f"CASE WHEN risk_rating IS NOT NULL THEN {_in('risk_rating', vm.credit_block_risk)} END AS credit_blocked")
    if flags:
        con.execute(f"CREATE TABLE cust2 AS SELECT *, {', '.join(flags)} FROM cust")
        con.execute("DROP TABLE cust")
        con.execute("ALTER TABLE cust2 RENAME TO cust")

    # ---- validation ----
    q1 = lambda s: con.execute(s).fetchone()
    rows, customers, first, last = q1("SELECT count(*), count(DISTINCT customer_id), min(txn_date), max(txn_date) FROM canon")
    report.update({
        "rows": rows, "customers": customers, "customers_in_customer_file": q1("SELECT count(*) FROM c")[0] if ds.customers else None,
        "date_range": [str(first), str(last)],
        "pseudonymised": ds.pseudonymise, "pseudonyms_differing_from_source_ids": changed,
    })
    nulls = {f: q1(f"SELECT count(*) FROM canon WHERE {f} IS NULL")[0] for f in REQUIRED_FIELDS if f != "customer_id"}
    report["null_or_unparseable_required"] = nulls
    for f, n in nulls.items():
        if n:
            report["warnings"].append(f"{n:,} rows have missing or unparseable {f}")
    dup = q1("SELECT count(*) - count(DISTINCT txn_id) FROM canon")[0]
    report["duplicate_txn_ids"] = dup
    if dup:
        report["warnings"].append(f"{dup:,} duplicate txn_ids")
    if ds.mapped("fx_rate"):
        bad = q1("SELECT count(*) FROM canon WHERE fx_rate IS NULL")[0]
        report["missing_or_nonpositive_fx_rates"] = bad
        if bad:
            report["warnings"].append(f"{bad:,} rows have missing or non-positive fx rates")
    if ds.mapped("fx_rate_date"):
        mm = q1("SELECT count(*) FROM canon WHERE fx_rate_date <> txn_date")[0]
        report["rate_date_mismatches"] = mm
        if mm:
            report["warnings"].append(f"{mm:,} rows use a rate dated differently from the transaction")
    if ds.mapped("amount_usd_supplied") and ds.mapped("fx_rate"):
        mx, over = q1(
            "SELECT max(abs(amount_native / fx_rate - amount_usd_supplied)),"
            " sum((abs(amount_native / fx_rate - amount_usd_supplied) > 0.01)::INT) FROM canon"
        )
        report["usd_reconciliation"] = {"max_abs_diff": mx, "rows_over_0_01": over}
        if over:
            report["warnings"].append(f"{over:,} rows differ from supplied USD by more than 0.01")
    else:
        report["usd_reconciliation"] = "not assessable (supplied USD or fx rate not mapped)"

    def counts(table: str, col: str, known: list[str]) -> dict:
        rows_ = con.execute(f"SELECT {col}, count(*) FROM {table} WHERE {col} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1").fetchall()
        return {"values": {k: n for k, n in rows_}, "unknown": {k: n for k, n in rows_ if k not in known}}

    unknown = {
        "txn_type": counts("canon", "txn_type", vm.activity_types + vm.bank_initiated_types),
        "txn_status": counts("canon", "txn_status", vm.completed_statuses + vm.other_statuses),
    }
    if ds.mapped("dr_cr"):
        unknown["dr_cr"] = counts("canon", "dr_cr", vm.credit_codes + vm.debit_codes)
    for f, known in (("kyc_status", vm.kyc_pass + vm.kyc_other),
                     ("customer_status", vm.customer_status_pass + vm.customer_status_other),
                     ("risk_rating", vm.credit_block_risk + vm.risk_other)):
        if ds.mapped(f):
            unknown[f] = counts("cust", f, known)
    if ds.mapped("products_held") and vm.known_products:
        con.execute("CREATE TABLE prod AS SELECT unnest(products_held) AS product FROM cust")
        unknown["products_held"] = counts("prod", "product", vm.known_products)
    report["codes"] = unknown
    for f, v in unknown.items():
        if v["unknown"]:
            note = " (excluded from activity until mapped)" if f == "txn_type" else ""
            report["warnings"].append(f"unknown {f} codes not in value_maps{note}: {v['unknown']}")
    report["activity_rows"] = q1("SELECT count(*) FROM canon WHERE is_activity")[0]
    report["bank_initiated_rows"] = q1("SELECT count(*) FROM canon WHERE is_bank_initiated")[0]
    report["unknown_type_rows"] = q1("SELECT count(*) FROM canon WHERE NOT is_activity AND NOT is_bank_initiated")[0]
    # ---- optional service events (context only): pseudonymised with the same map; unknown customers dropped ----
    has_service = False
    if ds.service_events:
        s_cols = dict(_source(con, "src_s", ds.service_events, root))
        sc = ds.service_event_columns
        miss = [c for c in sc.values() if c not in s_cols]
        if miss:
            report["errors"].append(f"service event columns not found: {miss}")
        else:
            dcol, fmt = _ident(sc["event_date"]), ds.date_formats.get("event_date")
            dexpr = (f"TRY_CAST(try_strptime({dcol}, {_q(fmt)}) AS DATE)" if fmt and s_cols[sc["event_date"]].upper().startswith("VARCHAR")
                     else f"TRY_CAST({dcol} AS DATE)")
            txt = lambda f: f"NULLIF(TRIM(CAST({_ident(sc[f])} AS VARCHAR)), '')" if f in sc else "NULL"
            res = (f"lower(TRIM(CAST({_ident(sc['resolved'])} AS VARCHAR))) IN ('true', 'yes', 'y', '1', 'resolved', 'closed')"
                   if "resolved" in sc else "NULL::BOOLEAN")
            con.execute(f"""CREATE TABLE svc AS SELECT p.customer_id, {dexpr} AS event_date, {txt('event_type')} AS event_type,
                                {txt('channel')} AS channel, {res} AS resolved
                            FROM src_s s JOIN pmap p ON p.raw_customer_id = CAST(s.{_ident(sc['customer_id'])} AS VARCHAR)""")
            n_src = con.execute("SELECT count(*) FROM src_s").fetchone()[0]
            n_ok = con.execute("SELECT count(*) FROM svc WHERE event_date IS NOT NULL").fetchone()[0]
            report["service_events"] = {"rows": int(n_src), "kept": int(n_ok)}
            if n_ok < n_src:
                report["warnings"].append(f"{n_src - n_ok:,} service events dropped (unknown customer or unparseable date)")
            has_service = True

    if report["errors"]:
        report["status"] = "failed"
        _write_report(out, report)
        raise IngestError("; ".join(report["errors"]))
    report["status"] = "passed_with_warnings" if report["warnings"] else "passed"

    # ---- capabilities, dates, cache ----
    caps = capabilities(ds)
    dates = resolve_dates(ds, last, cfg)
    con.execute(f"COPY (SELECT * FROM canon ORDER BY customer_id, txn_date, txn_seq) TO {_q(str(cache / 'canonical.parquet'))} (FORMAT parquet)")
    con.execute(f"COPY (SELECT * FROM cust ORDER BY customer_id) TO {_q(str(cache / 'customers.parquet'))} (FORMAT parquet)")
    svc_path = cache / "service_events.parquet"
    if has_service:
        con.execute(f"COPY (SELECT * FROM svc WHERE event_date IS NOT NULL ORDER BY customer_id, event_date) TO {_q(str(svc_path))} (FORMAT parquet)")
    elif svc_path.exists():
        svc_path.unlink()
    summary = {
        "dataset": ds.name,
        "description": ds.description,
        "engineering_test_only": ds.engineering_test_only,
        "engine_version": __version__,
        "capabilities": caps,
        "dates": {k: (str(v) if isinstance(v, date) else v) for k, v in dates.items()},
        "thresholds": cfg,
        "fx": {"source_direction": ds.fx_direction, "canonical": "native_per_usd (USD = amount_native / fx_rate)"} if ds.mapped("fx_rate") else None,
        "current_only_fields": [f for f in CURRENT_ONLY_FIELDS if ds.mapped(f)],
        "validation_status": report["status"],
    }
    _write_report(out, report)
    (out / "summary.json").write_text(json.dumps(summary, indent=2, default=str) + "\n")
    return {"report": report, "summary": summary, "cache": str(cache), "out": str(out)}


def capabilities(ds: DatasetConfig) -> dict:
    """Each optional field switches on dependent features; a missing one turns them off, with a reason."""
    m = ds.mapped

    def cap(on: bool, yes: str, no: str) -> dict:
        return {"enabled": on, "detail": yes if on else no}

    kyc, status = m("kyc_status"), m("customer_status")
    gate_detail = (
        "KYC and account status both checked" if kyc and status
        else f"partial: only {'KYC' if kyc else 'account status'} available; the other check is not assessable"
    )
    return {
        "currency_audit": cap(m("fx_rate"), "dated fx rates present: USD-equivalent value and currency audit",
                              "no fx_rate: currency audit off, value shown in native units only (flagged)"),
        "product_gap_rule": cap(m("products_held"), "products_held present: product-gap Sell rule available",
                                "no products_held: Sell disabled (product gaps cannot be assessed)"),
        "service_first_gate": cap(kyc or status, gate_detail,
                                  "no kyc_status / customer_status: Service-first gate not assessable"),
        "segment_tiers": cap(m("segment"), "value tiers computed within each segment",
                             "no segment: value tiers computed across the whole book"),
        "credit_block": cap(m("risk_rating"), "risk_rating present: credit offers blocked for listed ratings",
                            "no risk_rating: credit-block check not assessable"),
        "investigate_rule": cap(bool(status and ds.value_maps.restricted),
                                "customer_status present: Investigate flags restricted accounts with recent customer activity (experimental)",
                                "no customer_status (or no restricted codes in the dataset yaml): Investigate rule off"),
        "timestamps": cap(m("txn_ts"), "txn_ts present: value-profile periods use timestamps",
                          "no txn_ts: value-profile periods use txn_date"),
    }


def _write_report(out: Path, report: dict) -> None:
    (out / "validation.json").write_text(json.dumps(report, indent=2, default=str) + "\n")
    lines = [f"SIGNAL validation report: {report['dataset']}", f"Status: {report.get('status')}", ""]
    for e in report["errors"]:
        lines.append(f"ERROR   {e}")
    for w in report["warnings"]:
        lines.append(f"WARNING {w}")
    if "rows" in report:
        lines += [
            "", f"Rows: {report['rows']:,}   Customers: {report['customers']:,}   Dates: {report['date_range'][0]} to {report['date_range'][1]}",
            f"Activity rows: {report['activity_rows']:,}   Bank-initiated: {report['bank_initiated_rows']:,}   Unknown type: {report['unknown_type_rows']:,}",
            f"Duplicate txn_ids: {report['duplicate_txn_ids']:,}",
            f"USD reconciliation: {report['usd_reconciliation']}",
        ]
        for k in ("missing_or_nonpositive_fx_rates", "rate_date_mismatches"):
            if k in report:
                lines.append(f"{k.replace('_', ' ').capitalize()}: {report[k]:,}")
        for f, v in report["codes"].items():
            lines.append(f"{f}: {len(v['values'])} values, unknown: {v['unknown'] or 'none'}")
    if not report["errors"] and not report["warnings"]:
        lines.insert(3, "No errors or warnings.")
    (out / "validation.txt").write_text("\n".join(lines) + "\n")
