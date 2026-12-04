// IT Administrator screens: settings (dormancy thresholds, tariff table, ZiG rate) and users with their
// portfolio scope. No customer data: the server refuses every customer route to this role.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send, useAiStatus, useUsers } from "@/lib/signal/api-client";
import { ROLE_LABEL } from "@/lib/signal/labels";
import { CatalogueEditor } from "./OffersPanels";
import { AiOnly, AiQualityPanel } from "./AiPanels";
import { UsersView } from "./Auth";
import { PageHead, Panel } from "./bits";

interface Rule {
  id: string;
  label: string;
  currency: "USD" | "ZWG";
  pct: number | null;
  min: number | null;
  max: number | null;
  fixed: number | null;
  basis: "per_transaction" | "monthly" | "one_off";
  txn_types: string[];
  products: string[];
  status: "stated" | "assumption" | "amount missing";
  note: string;
}
interface Defs {
  contact_limits?: { quiet_start: string; quiet_end: string; days_between_contacts: number; timezone: string };
  effective: {
    dormancy: {
      default_days: number;
      by_account_type: Record<string, number>;
      source: string;
      note: string;
    };
    revenue: { label: string; zig_per_usd: number | null; fx_rates?: Record<string, number> };
    tariffs: { source?: string; rules: Rule[] };
  };
  applies: string;
}
const cell = "h-8 w-full rounded-md border border-input bg-card px-2 text-[13px]";
const num = (v: string) => (v.trim() === "" ? null : Number(v));

export function SettingsView() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["definitions"],
    queryFn: async () =>
      (await (await fetch("/api/v1/definitions", { credentials: "same-origin" })).json()) as Defs,
  });
  const [days, setDays] = useState<number>(90);
  const [types, setTypes] = useState<[string, number][]>([]);
  const [rates, setRates] = useState<[string, string][]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    const e = q.data.effective;
    setDays(e.dormancy.default_days);
    setTypes(Object.entries(e.dormancy.by_account_type));
    const fx = { ...(e.revenue.fx_rates ?? {}) };
    if (e.revenue.zig_per_usd && !fx["ZWG"]) fx["ZWG"] = e.revenue.zig_per_usd;
    setRates(Object.entries(fx).map(([c, r]) => [c, String(r)]));
    setRules(e.tariffs.rules);
  }, [q.data]);
  const codes = rates.map(([c]) => c);
  const ratesValid = rates.every(
    ([c, r], i) => /^[A-Z]{3}$/.test(c) && c !== "USD" && codes.indexOf(c) === i && Number(r) > 0,
  );
  if (!q.data) return <p className="text-[14px] text-muted-foreground">Loading…</p>;
  const save = async (part: "dormancy" | "revenue" | "tariffs") => {
    const body =
      part === "dormancy"
        ? {
            dormancy: {
              default_days: days,
              by_account_type: Object.fromEntries(types.filter(([t]) => t.trim())),
            },
          }
        : part === "revenue"
          ? {
              revenue: {
                zig_per_usd: null,
                fx_rates: Object.fromEntries(rates.map(([c, r]) => [c, Number(r)])),
              },
            }
          : { tariffs: { rules } };
    setBusy(true);
    try {
      await send("/api/v1/definitions", body, "PUT");
      await qc.invalidateQueries({ queryKey: ["definitions"] });
      toast.success("Saved. " + q.data.applies);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const setRule = (i: number, p: Partial<Rule>) =>
    setRules(rules.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="min-w-0 space-y-5">
      <PageHead
        num="Settings"
        title="Thresholds, tariffs and exchange rates"
        sub={q.data.applies}
      />
      <Panel title="When an account counts as dormant" sub={q.data.effective.dormancy.note}>
        <label className="flex max-w-xs items-center gap-2 text-[14px]">
          Default: silent for
          <input
            type="number"
            min={1}
            aria-label="Default dormancy days"
            className={`${cell} w-24`}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          />
          days
        </label>
        <div className="mt-3 space-y-2">
          <div className="eyebrow">By account type</div>
          {types.map(([t, d], i) => (
            <div key={i} className="flex max-w-md items-center gap-2">
              <input
                aria-label="Account type"
                className={cell}
                value={t}
                onChange={(e) =>
                  setTypes(types.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))
                }
              />
              <input
                type="number"
                min={1}
                aria-label="Days"
                className={`${cell} w-24`}
                value={d}
                onChange={(e) =>
                  setTypes(types.map((x, j) => (j === i ? [x[0], Number(e.target.value)] : x)))
                }
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => setTypes(types.filter((_, j) => j !== i))}
              >
                Remove
              </Button>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => setTypes([...types, ["", 90]])}>
            Add account type
          </Button>
        </div>
        <p className="mt-2 text-[12px] text-muted-foreground">
          Source: {q.data.effective.dormancy.source}
        </p>
        <Button className="mt-3" size="sm" disabled={busy} onClick={() => save("dormancy")}>
          Save thresholds
        </Button>
      </Panel>
      <Panel
        title="Currencies and exchange rates"
        sub="How many units of each currency make one US dollar. SIGNAL uses these to show fees in US dollars. A currency that is not listed uses each transaction's own dated rate from the bank's data."
      >
        <div className="max-w-xl space-y-2" data-testid="currency-table">
          <div className="grid grid-cols-[110px_1fr_auto] items-center gap-2 text-[12px] font-medium text-muted-foreground">
            <span>Currency</span>
            <span>Rate</span>
            <span />
          </div>
          {rates.map(([c, r], i) => (
            <div key={i} className="grid grid-cols-[110px_1fr_auto] items-center gap-2 text-[14px]">
              <input
                aria-label="Currency code"
                placeholder="e.g. ZWG"
                maxLength={3}
                className={`${cell} uppercase`}
                value={c}
                onChange={(e) =>
                  setRates(
                    rates.map((x, j) =>
                      j === i ? [e.target.value.toUpperCase().replace(/[^A-Z]/g, ""), x[1]] : x,
                    ),
                  )
                }
              />
              <label className="flex items-center gap-2">
                <span className="whitespace-nowrap text-muted-foreground">1 US$ =</span>
                <input
                  aria-label={`${c || "Currency"} per US dollar`}
                  inputMode="decimal"
                  className={cell}
                  value={r}
                  onChange={(e) =>
                    setRates(rates.map((x, j) => (j === i ? [x[0], e.target.value] : x)))
                  }
                />
                <span className="w-10 text-muted-foreground">{c}</span>
              </label>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setRates(rates.filter((_, j) => j !== i))}
              >
                Remove
              </Button>
            </div>
          ))}
          {rates.length === 0 && (
            <p className="text-[13px] text-muted-foreground">
              No fixed rates: every currency uses the dated rates in the data.
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={() => setRates([...rates, ["", ""]])}>
              Add currency
            </Button>
            <Button size="sm" disabled={busy || !ratesValid} onClick={() => save("revenue")}>
              Save rates
            </Button>
          </div>
          {!ratesValid && (
            <p className="text-[12px] text-destructive">
              Each row needs a three-letter currency code (not USD, no repeats) and a rate above
              zero.
            </p>
          )}
        </div>
      </Panel>
      <Panel
        title="Tariff table"
        sub={`${q.data.effective.revenue.label} Review the rates and assumptions for your organisation. Rows with no amount need checking against the tariff guide. A transaction type with no tariff adds nothing to the estimate (for example FOREX_PURCHASE and CASH_DEPOSIT).`}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13px]" data-testid="tariff-table">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="eyebrow py-2 pr-2">Fee</th>
                <th className="eyebrow py-2 pr-2">Currency</th>
                <th className="eyebrow py-2 pr-2">%</th>
                <th className="eyebrow py-2 pr-2">Min</th>
                <th className="eyebrow py-2 pr-2">Max</th>
                <th className="eyebrow py-2 pr-2">Fixed</th>
                <th className="eyebrow py-2 pr-2">Charged</th>
                <th className="eyebrow py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r, i) => (
                <tr key={r.id} className="border-b border-border/70 align-top">
                  <td className="py-1.5 pr-2">
                    <div className="font-medium">{r.label}</div>
                    {r.note && <div className="text-[11px] text-muted-foreground">{r.note}</div>}
                  </td>
                  <td className="py-1.5 pr-2">{r.currency}</td>
                  {(["pct", "min", "max", "fixed"] as const).map((k) => (
                    <td key={k} className="py-1.5 pr-2">
                      <input
                        aria-label={`${r.label} ${k}`}
                        inputMode="decimal"
                        className={`${cell} w-20`}
                        value={r[k] ?? ""}
                        onChange={(e) => setRule(i, { [k]: num(e.target.value) })}
                      />
                    </td>
                  ))}
                  <td className="py-1.5 pr-2">{r.basis.replace("_", " ")}</td>
                  <td className="py-1.5">
                    <select
                      aria-label={`${r.label} status`}
                      className={cell}
                      value={r.status}
                      onChange={(e) => setRule(i, { status: e.target.value as Rule["status"] })}
                    >
                      <option value="stated">sourced</option>
                      <option value="assumption">assumed</option>
                      <option value="amount missing">no amount (adds nothing)</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button className="mt-3" size="sm" disabled={busy} onClick={() => save("tariffs")}>
          Save tariffs
        </Button>
      </Panel>
      <SystemStatusPanel />
      <CatalogueEditor />
      {q.data.contact_limits && (
        <Panel title="Customer contact limits">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>Quiet hours from {q.data.contact_limits.quiet_start} to {q.data.contact_limits.quiet_end} CAT.</li>
            <li>At least {q.data.contact_limits.days_between_contacts} days between contacts.</li>
            <li>Opt-outs block simulated sends. Relationship Managers record opt-outs.</li>
          </ul>
        </Panel>
      )}
      <AiUsagePanel />
      <AiOnly>
        <AiQualityPanel />
      </AiOnly>
    </div>
  );
}

/** Users, plus the branch and relationship-manager name that decide which customers each person sees. */
export function UsersScreen() {
  return (
    <div className="min-w-0 space-y-5">
      <UsersView />
      <ScopeEditor />
    </div>
  );
}
function ScopeEditor() {
  const users = useUsers().data?.users ?? [];
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["scopes"],
    queryFn: async () =>
      (await (await fetch("/api/v1/admin/scopes", { credentials: "same-origin" })).json()) as {
        scopes: Record<string, { branch: string | null; officer: string | null }>;
      },
  });
  const [edit, setEdit] = useState<Record<string, { branch: string; officer: string }>>({});
  const scoped = users.filter((u) => u.role === "rm" || u.role === "supervisor");
  const val = (id: string) =>
    edit[id] ?? {
      branch: q.data?.scopes[id]?.branch ?? "",
      officer: q.data?.scopes[id]?.officer ?? "",
    };
  const save = async (id: string) => {
    try {
      await send(`/api/v1/admin/users/${encodeURIComponent(id)}/scope`, val(id), "PUT");
      await qc.invalidateQueries({ queryKey: ["scopes"] });
      toast.success("Portfolio saved");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <Panel
      title="Who sees which customers"
      sub="Relationship Managers see customers whose relationship manager matches the name below (or the whole branch when the data has no manager names). Branch Managers see their branch. Leave both empty for every customer."
    >
      <div className="space-y-2" data-testid="scope-editor">
        {scoped.map((u) => (
          <div key={u.id} className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="w-56 font-medium">
              {u.display_name} <span className="text-muted-foreground">({ROLE_LABEL[u.role]})</span>
            </span>
            <input
              aria-label={`${u.username} branch`}
              placeholder="Branch"
              className={`${cell} w-44`}
              value={val(u.id).branch}
              onChange={(e) =>
                setEdit({ ...edit, [u.id]: { ...val(u.id), branch: e.target.value } })
              }
            />
            {u.role === "rm" && (
              <input
                aria-label={`${u.username} relationship manager name`}
                placeholder="Relationship manager name"
                className={`${cell} w-52`}
                value={val(u.id).officer}
                onChange={(e) =>
                  setEdit({ ...edit, [u.id]: { ...val(u.id), officer: e.target.value } })
                }
              />
            )}
            <Button size="sm" variant="outline" onClick={() => save(u.id)}>
              Save
            </Button>
          </div>
        ))}
        {scoped.length === 0 && (
          <p className="text-[13px] text-muted-foreground">
            No Relationship or Branch Managers yet.
          </p>
        )}
      </div>
    </Panel>
  );
}

interface SystemStatus {
  database: { mode: string; status: string };
  ai: { provider: string; enabled: boolean; configured: boolean };
  messaging: { mode: string; configured: boolean };
  last_data_load: string | null;
  last_error: string | null;
}

function SystemStatusPanel() {
  const q = useQuery({
    queryKey: ["system-status"],
    queryFn: async () => {
      const response = await fetch("/api/v1/admin/status", { credentials: "same-origin" });
      if (!response.ok) throw new Error("System status is unavailable.");
      return response.json() as Promise<SystemStatus>;
    },
  });
  const status = q.data;
  return (
    <Panel title="System status" right={<Button size="sm" variant="outline" onClick={() => void q.refetch()}>Refresh</Button>}>
      {q.isError && <p role="status" className="text-sm text-destructive">{q.error.message}</p>}
      {status && (
        <dl className="space-y-2 text-sm" data-testid="system-status">
          <div><dt className="font-medium">Database</dt><dd>{status.database.mode} · {status.database.status}</dd></div>
          <div><dt className="font-medium">AI provider</dt><dd>{status.ai.provider} · {status.ai.configured ? "Ready" : status.ai.enabled ? "Setup needed" : "Off"}</dd></div>
          <div><dt className="font-medium">Staff messaging gateway</dt><dd>{status.messaging.mode === "simulator" ? "Simulated" : status.messaging.configured ? status.messaging.mode : "Setup needed"}</dd></div>
          <div><dt className="font-medium">Last data load</dt><dd>{status.last_data_load ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Harare" }).format(new Date(status.last_data_load)) + " CAT" : "Unavailable"}</dd></div>
          <div><dt className="font-medium">Last reported issue</dt><dd>{status.last_error ?? "None recorded"}</dd></div>
        </dl>
      )}
    </Panel>
  );
}

function AiUsagePanel() {
  const status = useAiStatus(true);
  const st = status.data;
  const [res, setRes] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setRes(null);
    try {
      setRes(await send("/api/v1/ai/test"));
    } catch (e) {
      setRes({ ok: false, message: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title="AI usage"
      sub={st?.provider === "simulator"
        ? "Simulated usage. Token counts are approximate and the offline simulator costs nothing."
        : `Token counts and estimated costs for the current model on each task, from the last ${st?.usage_window ?? 500} AI audit events.`}
    >
      <dl className="grid gap-x-6 gap-y-2 text-[14px] md:grid-cols-3" data-testid="ai-provider-status">
        <div>
          <dt className="eyebrow">Provider</dt>
          <dd>{st?.provider_label ?? "…"}</dd>
        </div>
        <div>
          <dt className="eyebrow">Status</dt>
          <dd>{!st ? "…" : st.configured ? "Ready" : st.enabled ? "Setup needed" : "Off"}</dd>
        </div>
        <div>
          <dt className="eyebrow">Connection test model</dt>
          <dd className="font-mono text-[13px]">{st?.model ?? "Unavailable"}</dd>
        </div>
      </dl>
      {st?.setup_note && <p className="mt-2 text-sm text-muted-foreground">{st.setup_note}</p>}
      {status.isError && <p role="status" className="mt-2 text-sm text-destructive">{status.error.message}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={busy} onClick={run} data-testid="ai-provider-test">
          {busy ? "Testing…" : "Test provider"}
        </Button>
        {res && (
          <span
            data-testid="ai-provider-result"
            role="status"
            className={
              res.ok
                ? "text-[14px] font-medium text-success"
                : "text-[14px] font-medium text-destructive"
            }
          >
            {res.ok ? "✓ " : "✗ "}
            {res.message}
          </span>
        )}
      </div>
      {st?.usage && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <caption className="sr-only">Model routing and usage by task</caption>
            <thead className="border-b border-border text-muted-foreground">
              <tr>{["Task", "Model and reason", "Calls", "Tokens in", "Tokens out", "Estimated USD"].map((label) =>
                <th key={label} scope="col" className="px-2 py-2">{label}</th>
              )}</tr>
            </thead>
            <tbody>
              {st.usage.map((row) => (
                <tr key={row.task} className="border-b border-border align-top">
                  <th scope="row" className="px-2 py-2 font-medium">{row.label}</th>
                  <td className="px-2 py-2">
                    <span className="font-mono text-xs">{row.model ?? "Unavailable"}</span>
                    <span className="block text-muted-foreground">{row.why}</span>
                  </td>
                  <td className="px-2 py-2 tabular-nums">{row.calls}</td>
                  <td className="px-2 py-2 tabular-nums">{row.tokens_in?.toLocaleString() ?? "Unavailable"}</td>
                  <td className="px-2 py-2 tabular-nums">{row.tokens_out?.toLocaleString() ?? "Unavailable"}</td>
                  <td className="px-2 py-2 tabular-nums">{row.estimated_cost_usd?.toFixed(6) ?? "Unavailable"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
