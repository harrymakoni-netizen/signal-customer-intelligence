// IT Administrator screens: settings (dormancy thresholds, tariff table, ZiG rate) and users with their
// portfolio scope. No customer data: the server refuses every customer route to this role.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send, useUsers } from "@/lib/signal/api-client";
import { ROLE_LABEL } from "@/lib/signal/labels";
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
  effective: {
    dormancy: {
      default_days: number;
      by_account_type: Record<string, number>;
      source: string;
      note: string;
    };
    revenue: { label: string; zig_per_usd: number | null };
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
  const [zig, setZig] = useState("");
  const [rules, setRules] = useState<Rule[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    const e = q.data.effective;
    setDays(e.dormancy.default_days);
    setTypes(Object.entries(e.dormancy.by_account_type));
    setZig(e.revenue.zig_per_usd == null ? "" : String(e.revenue.zig_per_usd));
    setRules(e.tariffs.rules);
  }, [q.data]);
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
          ? { revenue: { zig_per_usd: num(zig) } }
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
      <PageHead num="Settings" title="Thresholds, tariffs and exchange rate" sub={q.data.applies} />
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
        title="ZiG exchange rate"
        sub="Used to show ZiG fees in US dollars. Leave empty to use the rates in the data."
      >
        <label className="flex max-w-sm items-center gap-2 text-[14px]">
          1 US$ =
          <input
            aria-label="ZiG per US dollar"
            inputMode="decimal"
            className={`${cell} w-32`}
            value={zig}
            onChange={(e) => setZig(e.target.value)}
          />
          ZiG
        </label>
        <Button className="mt-3" size="sm" disabled={busy} onClick={() => save("revenue")}>
          Save rate
        </Button>
      </Panel>
      <Panel
        title="Tariff table"
        sub={`${q.data.effective.revenue.label} Rules marked "assumption" or "amount missing" need checking against the tariff guide.`}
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
                      <option>stated</option>
                      <option>assumption</option>
                      <option>amount missing</option>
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
