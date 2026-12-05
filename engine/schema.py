"""Canonical schema and dataset-mapping model.

The engine only ever uses the canonical field names below. A dataset yaml
(datasets/<name>.yaml) maps a bank's own columns and codes onto them, so a new
bank runs SIGNAL by writing a mapping file, with no code changes.
"""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

FieldKind = Literal["id", "text", "date", "timestamp", "number"]


class CanonicalField(BaseModel):
    name: str
    kind: FieldKind
    required: bool
    level: Literal["transaction", "customer"]
    doc: str
    current_only: bool = False  # end-of-file snapshot: current decisions only, never history


CANONICAL_FIELDS: list[CanonicalField] = [
    CanonicalField(name="customer_id", kind="id", required=True, level="transaction", doc="Customer key; pseudonymised to C-00001… at ingest"),
    CanonicalField(name="txn_id", kind="id", required=True, level="transaction", doc="Transaction key; its source order breaks same-day ties"),
    CanonicalField(name="txn_date", kind="date", required=True, level="transaction", doc="Posting date (day resolution)"),
    CanonicalField(name="txn_ts", kind="timestamp", required=False, level="transaction", doc="Timestamp, if supplied"),
    CanonicalField(name="txn_type", kind="text", required=True, level="transaction", doc="Bank's type code; classified by value_maps"),
    CanonicalField(name="txn_status", kind="text", required=True, level="transaction", doc="Bank's status code; classified by value_maps"),
    CanonicalField(name="currency", kind="text", required=True, level="transaction", doc="ISO currency of amount_native"),
    CanonicalField(name="amount_native", kind="number", required=True, level="transaction", doc="Amount in the transaction currency"),
    CanonicalField(name="fx_rate", kind="number", required=False, level="transaction", doc="Dated rate; stored canonically as native units per USD"),
    CanonicalField(name="fx_rate_date", kind="date", required=False, level="transaction", doc="Date the rate applies to"),
    CanonicalField(name="amount_usd_supplied", kind="number", required=False, level="transaction", doc="Bank-supplied USD amount, for reconciliation"),
    CanonicalField(name="channel", kind="text", required=False, level="transaction", doc="Channel code"),
    CanonicalField(name="segment", kind="text", required=False, level="customer", doc="Customer segment", current_only=True),
    CanonicalField(name="products_held", kind="text", required=False, level="customer", doc="Separator-joined product list", current_only=True),
    CanonicalField(name="kyc_status", kind="text", required=False, level="customer", doc="KYC status code", current_only=True),
    CanonicalField(name="risk_rating", kind="text", required=False, level="customer", doc="Risk rating code", current_only=True),
    CanonicalField(name="customer_status", kind="text", required=False, level="customer", doc="Account status code", current_only=True),
    CanonicalField(name="branch", kind="text", required=False, level="customer", doc="Home branch", current_only=True),
    # Stage I data-ready modules (all optional; a module switches on only when its fields and data are present)
    CanonicalField(name="payee_id", kind="id", required=False, level="transaction", doc="Payee / beneficiary of a payment (recurring-payment monitor)"),
    CanonicalField(name="fee_for_txn_id", kind="id", required=False, level="transaction", doc="For a fee row: the transaction it was charged for (fee burden)"),
    CanonicalField(name="tax_amount", kind="number", required=False, level="transaction", doc="Tax charged on the transaction, native units (fee and tax burden)"),
    CanonicalField(name="balance_after", kind="number", required=False, level="transaction", doc="Account balance after the transaction, native units (balance trend)"),
    CanonicalField(name="account_id", kind="id", required=False, level="transaction", doc="Account the transaction is posted to; pseudonymised A-xxxxxx (per-account balance reconciliation)"),
    CanonicalField(name="dr_cr", kind="text", required=False, level="transaction", doc="Debit/credit indicator; classified by value_maps.credit_codes / debit_codes (balance reconciliation)"),
    CanonicalField(name="onboarding_date", kind="date", required=False, level="customer", doc="Date the customer joined the bank (onboarding module)"),
    CanonicalField(name="province", kind="text", required=False, level="customer", doc="Province of the home branch (management view)", current_only=True),
    # Final round: dormancy threshold per account type, portfolio scoping, synthetic display names (demo data only)
    CanonicalField(name="account_type", kind="text", required=False, level="customer", doc="Main account type (sets the dormancy threshold, e.g. current 90 days, savings 180)", current_only=True),
    CanonicalField(name="relationship_officer", kind="text", required=False, level="customer", doc="Relationship officer the customer is assigned to (portfolio scoping)", current_only=True),
    CanonicalField(name="display_name", kind="text", required=False, level="customer", doc="Display name; allowed only for synthetic datasets (engineering_test_only)", current_only=True),
]
SERVICE_EVENT_FIELDS = ("customer_id", "event_date", "event_type", "channel", "resolved")  # issue types: config/definitions.json
FIELDS = {f.name: f for f in CANONICAL_FIELDS}
TXN_FIELDS = [f.name for f in CANONICAL_FIELDS if f.level == "transaction"]
CUSTOMER_FIELDS = [f.name for f in CANONICAL_FIELDS if f.level == "customer"]
REQUIRED_FIELDS = [f.name for f in CANONICAL_FIELDS if f.required]
CURRENT_ONLY_FIELDS = [f.name for f in CANONICAL_FIELDS if f.current_only]

# How a dataset quotes its exchange rate. The canonical fx_rate is always native per USD,
# so USD = amount_native / fx_rate everywhere downstream.
FxDirection = Literal["native_per_usd", "usd_per_native"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SourceFile(Strict):
    path: str = Field(description="Relative to SIGNAL_DATA, or absolute")
    format: Literal["parquet", "csv"] | None = None  # inferred from the extension when omitted
    csv_delimiter: str = ","

    def resolved_format(self) -> str:
        if self.format:
            return self.format
        if self.path.endswith(".parquet"):
            return "parquet"
        if self.path.endswith(".csv"):
            return "csv"
        raise ValueError(f"cannot infer format of {self.path}; set format")


class ValueMaps(Strict):
    """Every code the engine reasons about. Nothing in this list is hardcoded in engine code."""

    activity_types: list[str] = Field(min_length=1, description="Customer-initiated activity (explicit list)")
    bank_initiated_types: list[str] = Field(default_factory=list, description="Known, excluded from activity")
    audit_types: list[str] = Field(default_factory=list, description="Types summed in the currency audit (subset of activity_types)")
    completed_statuses: list[str] = Field(min_length=1)
    other_statuses: list[str] = Field(default_factory=list, description="Known non-completed statuses")
    kyc_pass: list[str] = Field(default_factory=list)
    kyc_other: list[str] = Field(default_factory=list, description="Known KYC values that do not pass")
    customer_status_pass: list[str] = Field(default_factory=list)
    customer_status_other: list[str] = Field(default_factory=list)
    digital_channels: list[str] = Field(default_factory=list, description="Channel codes counted as digital (validation placebo E3)")
    restricted: list[str] = Field(default_factory=list, description="Account statuses that mean a restriction (Investigate rule; subset of customer_status_other)")
    credit_block_risk: list[str] = Field(default_factory=list, description="Risk ratings that block credit offers")
    risk_other: list[str] = Field(default_factory=list, description="Known risk ratings that do not block credit")
    known_products: list[str] = Field(default_factory=list)
    credit_products: list[str] = Field(default_factory=list)
    segment_restricted_products: dict[str, str] = Field(default_factory=dict, description="product -> the only segment it may be offered to")
    credit_codes: list[str] = Field(default_factory=list, description="dr_cr codes that add to the balance")
    debit_codes: list[str] = Field(default_factory=list, description="dr_cr codes that subtract from the balance")

    @model_validator(mode="after")
    def _disjoint(self):
        pairs = [
            ("activity_types", "bank_initiated_types"),
            ("completed_statuses", "other_statuses"),
            ("kyc_pass", "kyc_other"),
            ("customer_status_pass", "customer_status_other"),
            ("credit_block_risk", "risk_other"),
            ("credit_codes", "debit_codes"),
        ]
        for a, b in pairs:
            both = set(getattr(self, a)) & set(getattr(self, b))
            if both:
                raise ValueError(f"{sorted(both)} listed in both {a} and {b}")
        extra = set(self.restricted) - set(self.customer_status_other)
        if extra:
            raise ValueError(f"restricted {sorted(extra)} must also be listed in customer_status_other")
        stray = set(self.audit_types) - set(self.activity_types)
        if stray:
            raise ValueError(f"audit_types must be activity types: {sorted(stray)}")
        if self.known_products:
            for name in ("credit_products", "segment_restricted_products"):
                unknown = set(getattr(self, name)) - set(self.known_products)
                if unknown:
                    raise ValueError(f"{name} names products not in known_products: {sorted(unknown)}")
        return self


class DateOverrides(Strict):
    train: date | None = None
    validation: date | None = None
    test: date | None = None
    audit_start: date | None = None
    audit_end: date | None = None
    evidence_demo: date | None = None


class ExtractChecks(Strict):
    """Optional source columns for the extract-regularity report (validation E4); aggregates only."""

    onboarding_column: str | None = None          # in the customers file
    merchant_category_column: str | None = None   # in the transactions file
    bill_payment_types: list[str] = Field(default_factory=list)  # txn_type codes of bill payments


class ChannelShiftConfig(Strict):
    digital_channels: list[str] = Field(min_length=1)
    agent_channels: list[str] = Field(min_length=1)
    cash_out_types: list[str] = Field(min_length=1)

    @model_validator(mode="after")
    def _check_channels(self):
        if set(self.digital_channels) & set(self.agent_channels):
            raise ValueError("channel shift digital and agent codes must be distinct")
        return self


class DatasetConfig(Strict):
    name: str = Field(pattern=r"^[a-z0-9_]+$")
    description: str
    engineering_test_only: bool = False  # True for synthetic data: never evidence of model performance
    transactions: SourceFile
    customers: SourceFile | None = None
    # canonical field -> source column. Keyed by canonical name so each field has one source.
    transaction_columns: dict[str, str]
    customer_columns: dict[str, str] = Field(default_factory=dict)
    customer_join_column: str | None = None  # source column in the customers file matching customer_id
    date_formats: dict[str, str] = Field(default_factory=dict, description="strptime format per date/timestamp field, used when the source is text")
    fx_direction: FxDirection | None = None
    products_separator: str = " | "
    # Optional service-issues file (complaints, failed transactions, ...): context on the customer profile only
    service_events: SourceFile | None = None
    service_event_columns: dict[str, str] = Field(default_factory=dict, description="service-event field -> source column")
    pseudonymise: bool = True
    value_maps: ValueMaps
    dates: DateOverrides = Field(default_factory=DateOverrides)
    thresholds: dict = Field(default_factory=dict, description="Overrides for engine/config.yaml")
    named_examples: list[str] = Field(default_factory=list, description="Pseudonyms always exported for the demo")
    extract_checks: ExtractChecks = Field(default_factory=ExtractChecks)
    merchant_activity_types: list[str] = Field(default_factory=list)
    channel_shift: ChannelShiftConfig | None = None
    published_results: str | None = Field(
        default=None, description="Folder (relative to the repo) of published pipeline outputs carried with provenance"
    )

    @model_validator(mode="after")
    def _check_mapping(self):
        if self.channel_shift and set(self.channel_shift.cash_out_types) - set(self.value_maps.activity_types):
            raise ValueError("channel shift cash-out types must use configured customer activity codes")
        if set(self.merchant_activity_types) - set(self.value_maps.activity_types):
            raise ValueError("merchant_activity_types must use configured customer activity codes")
        bad_t = set(self.transaction_columns) - set(TXN_FIELDS)
        if bad_t:
            raise ValueError(f"transaction_columns has non-transaction or unknown fields: {sorted(bad_t)}")
        bad_c = set(self.customer_columns) - set(CUSTOMER_FIELDS)
        if bad_c:
            raise ValueError(f"customer_columns has non-customer or unknown fields: {sorted(bad_c)}")
        if self.customer_columns and not self.customers:
            raise ValueError("customer_columns given but no customers file")
        if self.customers and not self.customer_join_column:
            raise ValueError("customers file given but no customer_join_column")
        if "fx_rate" in self.transaction_columns and not self.fx_direction:
            raise ValueError("fx_rate is mapped, so fx_direction is required")
        if "display_name" in self.customer_columns and not self.engineering_test_only:
            raise ValueError("display_name may be mapped only for a synthetic dataset (engineering_test_only: true)")
        if self.service_events:
            bad_s = set(self.service_event_columns) - set(SERVICE_EVENT_FIELDS)
            if bad_s:
                raise ValueError(f"service_event_columns has unknown fields: {sorted(bad_s)}")
            need = {"customer_id", "event_date", "event_type"} - set(self.service_event_columns)
            if need:
                raise ValueError(f"service_event_columns must map {sorted(need)}")
        bad_fmt = set(self.date_formats) - {n for n, f in FIELDS.items() if f.kind in ("date", "timestamp")} - {"event_date"}
        if bad_fmt:
            raise ValueError(f"date_formats names non-date fields: {sorted(bad_fmt)}")
        return self

    def mapped(self, field: str) -> bool:
        return field in self.transaction_columns or field in self.customer_columns
