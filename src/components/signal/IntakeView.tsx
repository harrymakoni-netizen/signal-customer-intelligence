// Data intake: how the selected dataset was ingested — validation report, capability switches, derived
// dates and the column mapping. Read from outputs/engine/<dataset>/intake.json through API v1.
import { Check, X } from "lucide-react";

import { useIntake } from "@/lib/signal/api-client";
import { fmt, fmtIso } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { PageHead, Panel } from "./bits";
import { MonitoringPanel } from "./MonitoringPanel";
import { ModulesPanel } from "./ModulesView";
import { useMe } from "@/lib/signal/api-client";

const CAP_LABEL: Record<string, string> = {
  currency_audit: "Currency audit (USD value)",
  product_gap_rule: "Sell (product-gap rule)",
  service_first_gate: "Service-first gate (KYC / status)",
  segment_tiers: "Value tiers within segment",
  credit_block: "Credit block by risk rating",
  investigate_rule: "Investigate (restricted but active)",
  timestamps: "Transaction timestamps",
};
const DATE_LABEL: Record<string, string> = {
  data_end: "Data end",
  train: "Train scoring date",
  validation: "Validation scoring date",
  test: "Test scoring date",
  evidence_demo: "Evidence-demo date",
  audit_start: "Currency audit start",
  audit_end: "Currency audit end",
};
const td = "py-1.5 pr-3";

export function IntakeView() {
  const { s } = useSignal();
  const isAdmin = useMe().data?.user.role === "admin";
  const { data, isLoading, isError } = useIntake({ dataset: s.dataset, asOf: s.asOf });
  if (!data)
    return (
      <p className="rounded-lg bg-muted px-4 py-6 text-center text-[14px] text-muted-foreground">
        {isError ? "No intake report for this dataset." : isLoading ? "Loading…" : ""}
      </p>
    );
  const v = data.validation;
  const unknown = v ? Object.entries(v.unknown_codes).filter(([, c]) => Object.keys(c).length) : [];
  return (
    <div className="space-y-6">
      <PageHead
        num="Data intake"
        title={`How ${data.dataset} was ingested`}
        sub="The validation report, the capabilities the data switches on or off, the derived scoring dates and the column mapping. No code changes between datasets: only the dataset yaml."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="Validation report"
          sub={data.description}
          right={
            v && (
              <span
                data-testid="intake-status"
                className={cn(
                  "rounded-md px-2 py-0.5 text-[12px] font-semibold",
                  v.status === "passed"
                    ? "bg-success-soft text-success"
                    : v.status === "failed"
                      ? "bg-destructive/10 text-destructive"
                      : "bg-warning-soft text-warning",
                )}
              >
                {v.status.replace(/_/g, " ")}
              </span>
            )
          }
        >
          {v ? (
            <table className="w-full text-[13px] tnum">
              <tbody>
                {(
                  [
                    ["Rows", fmt(v.rows)],
                    [
                      "Customers (transactions / customer file)",
                      `${fmt(v.customers)} / ${fmt(v.customers_in_customer_file ?? 0)}`,
                    ],
                    ["Date range", `${fmtIso(v.date_range[0])} – ${fmtIso(v.date_range[1])}`],
                    ["Customer-initiated activity rows", fmt(v.activity_rows)],
                    ["Bank-initiated rows (excluded)", fmt(v.bank_initiated_rows)],
                    ["Unknown-type rows (excluded until mapped)", fmt(v.unknown_type_rows)],
                    ["Duplicate transaction IDs", fmt(v.duplicate_txn_ids)],
                    [
                      "Missing or non-positive FX rates",
                      v.missing_or_nonpositive_fx_rates === undefined
                        ? "not applicable"
                        : fmt(v.missing_or_nonpositive_fx_rates),
                    ],
                    [
                      "USD reconciliation (max difference, rows over 0.01)",
                      typeof v.usd_reconciliation === "object" && v.usd_reconciliation
                        ? `${v.usd_reconciliation.max_abs_diff.toFixed(4)}, ${fmt(v.usd_reconciliation.rows_over_0_01)}`
                        : typeof v.usd_reconciliation === "string"
                          ? v.usd_reconciliation
                          : "not applicable",
                    ],
                  ] as const
                ).map(([k, val]) => (
                  <tr key={k} className="border-b border-border/70 last:border-0">
                    <td className={cn(td, "text-muted-foreground")}>{k}</td>
                    <td className={cn(td, "text-right font-medium")}>{val}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[13px] text-muted-foreground">
              No validation report was written for this dataset.
            </p>
          )}
          {v && (
            <div className="mt-3 space-y-1 text-[13px]">
              {v.errors.map((e) => (
                <p key={e} className="text-destructive">
                  Error: {e}
                </p>
              ))}
              {v.warnings.map((w) => (
                <p key={w} className="text-warning">
                  Warning: {w}
                </p>
              ))}
              {unknown.length === 0 ? (
                <p className="text-muted-foreground">
                  No unknown codes: every code is mapped in the dataset yaml.
                </p>
              ) : (
                unknown.map(([f, c]) => (
                  <p key={f} className="text-muted-foreground">
                    Unknown {f}:{" "}
                    {Object.entries(c)
                      .map(([code, n]) => `${code} (${fmt(n)})`)
                      .join(", ")}
                  </p>
                ))
              )}
            </div>
          )}
        </Panel>
        <Panel
          title="Capabilities"
          sub="Each optional field switches features on; a missing one turns them off, with the reason."
        >
          <ul className="space-y-2 text-[13px]" data-testid="intake-capabilities">
            {Object.entries(data.capabilities).map(([k, c]) => (
              <li key={k} className="flex items-start gap-2">
                {c.enabled ? (
                  <Check className="mt-0.5 size-4 shrink-0 text-success" aria-label="on" />
                ) : (
                  <X className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label="off" />
                )}
                <span>
                  <b className="font-medium">{CAP_LABEL[k] ?? k}</b>
                  <span className="block text-muted-foreground">{c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Derived dates" sub="From the data unless the dataset yaml sets them.">
          <table className="w-full text-[13px] tnum">
            <tbody>
              {Object.entries(data.dates).map(([k, d]) => (
                <tr key={k} className="border-b border-border/70 last:border-0">
                  <td className={cn(td, "text-muted-foreground")}>{DATE_LABEL[k] ?? k}</td>
                  <td className={cn(td, "text-right font-medium")}>{d ? fmtIso(d) : "not set"}</td>
                  <td className={cn(td, "text-right text-[12px] text-muted-foreground")}>
                    {data.date_sources[k] ?? "from the data"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel
          title="Column mapping"
          sub={`${data.mapping.transactions_file}${data.mapping.customers_file ? ` + ${data.mapping.customers_file}` : ""} → canonical fields`}
        >
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="eyebrow py-1.5 pr-3">Source column</th>
                <th className="eyebrow py-1.5 pr-3">Canonical field</th>
                <th className="eyebrow py-1.5">File</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...data.mapping.transaction_columns.map((m) => ({ ...m, f: "transactions" })),
                ...data.mapping.customer_columns.map((m) => ({ ...m, f: "customers" })),
              ].map((m) => (
                <tr
                  key={`${m.f}:${m.canonical}`}
                  className="border-b border-border/70 last:border-0"
                >
                  <td className={cn(td, "font-mono text-[12px]")}>{m.source}</td>
                  <td className={cn(td, "font-mono text-[12px]")}>{m.canonical}</td>
                  <td className="py-1.5 text-muted-foreground">{m.f}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      {!isAdmin && <ModulesPanel />}
      <MonitoringPanel />
    </div>
  );
}
