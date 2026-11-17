// Tab 4 · Management: the portfolio picture for executives (viewers and supervisors).
// Every figure is an engine aggregate (outputs/engine/<dataset>/<as_of>/management.json) via API v1:
// counts rounded to the nearest 5, cells under 10 customers shown as "<10", no pseudonyms.
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";

import { fmt, fmtIso } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { Kpi, KpiStrip, PageHead, Panel } from "./bits";
import { ConsistencyPanel } from "./ConsistencyPanel";
import { AiOnly, AiQualityPanel, BriefingCard, SegmentsPanel } from "./AiPanels";

interface Cell {
  value: number | null;
  suppressed: boolean;
  secondary?: boolean;
}
interface GroupRow {
  group: string;
  eligible: Cell;
  actions: Record<string, Cell>;
  risk_bands: Record<string, Cell>;
  early_warning: Cell;
  flagged_usd_activity: Cell;
}
interface Kpis {
  eligible: Cell;
  actions: Record<string, Cell>;
  risk_bands: Record<string, Cell>;
  early_warning: Cell;
  flagged_customers: Cell;
  flagged_usd_activity: Cell;
  sell_products: Record<string, Cell>;
}
interface ManagementApi {
  meta: { dataset: string; as_of: string; engineering_test_only: boolean };
  caption: string;
  privacy: { rule: string };
  kpis: Kpis;
  previous: { as_of: string; kpis: Kpis } | null;
  flagged_usd_activity_by_currency: Record<string, Cell>;
  by: Record<string, { available: boolean; detail?: string; rows?: GroupRow[] }>;
  segment_by_action: { available: boolean; by_segment?: Record<string, Record<string, Cell>> };
  action_order: string[];
  risk_band_order: string[];
  flagged_actions: string[];
  decisions: {
    total: Cell;
    by_decision: Record<string, Cell>;
    by_status: Record<string, Cell>;
    note: string;
  };
}

const show = (c: Cell | undefined) => (!c ? "—" : c.suppressed ? "<10" : fmt(c.value!));
const usd = (c: Cell | undefined) =>
  !c ? "—" : c.suppressed ? "<10 customers" : `US$${fmt(Math.round(c.value! / 1000))}k`;

function Delta({ now, before }: { now?: Cell | undefined; before?: Cell | undefined }) {
  if (!now || !before || now.suppressed || before.suppressed) return null;
  const d = now.value! - before.value!;
  if (d === 0) return <span className="text-muted-foreground">no change</span>;
  const I = d > 0 ? ArrowUp : ArrowDown;
  return (
    <span className="inline-flex items-center gap-0.5 tnum text-muted-foreground">
      <I className="size-3" />
      {fmt(Math.abs(d))}
    </span>
  );
}

const DIM_LABEL: Record<string, string> = {
  branch: "Branch",
  segment: "Segment",
  currency: "Main currency",
  province: "Province",
};

function GroupTable({ m, dim }: { m: ManagementApi; dim: string }) {
  const t = m.by[dim];
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: "group", desc: false });
  if (!t?.available || !t.rows)
    return (
      <p className="text-[13px] text-muted-foreground">
        {t?.detail ?? "Not available for this dataset."}
      </p>
    );
  const val = (r: GroupRow, k: string): number | string => {
    if (k === "group") return r.group;
    const c =
      k === "eligible"
        ? r.eligible
        : k === "early_warning"
          ? r.early_warning
          : k === "usd"
            ? r.flagged_usd_activity
            : r.actions[k];
    return c && !c.suppressed ? c.value! : -1; // suppressed cells sort last
  };
  const rows = [...t.rows].sort((a, b) => {
    const x = val(a, sort.key);
    const y = val(b, sort.key);
    const r = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
    return sort.desc ? -r : r;
  });
  const cols: [string, string][] = [
    ["group", DIM_LABEL[dim] ?? dim],
    ["eligible", "Eligible"],
    ...m.action_order.map((a) => [a, a] as [string, string]),
    ["early_warning", "Early warning"],
    ["usd", "Flagged activity (90 d)"],
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px] tnum" data-testid={`mgmt-table-${dim}`}>
        <thead>
          <tr className="border-b border-border text-left">
            {cols.map(([k, l], i) => (
              <th key={k} className={cn("eyebrow py-2 pr-3", i > 0 && "text-right")}>
                <button
                  type="button"
                  className="hover:text-foreground"
                  aria-sort={sort.key === k ? (sort.desc ? "descending" : "ascending") : "none"}
                  onClick={() =>
                    setSort({ key: k, desc: sort.key === k ? !sort.desc : k !== "group" })
                  }
                >
                  {l}
                  {sort.key === k ? (sort.desc ? " ↓" : " ↑") : ""}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.group} className="border-b border-border/70 last:border-0">
              <td className="py-1.5 pr-3 font-medium">{r.group}</td>
              <td className="py-1.5 pr-3 text-right">{show(r.eligible)}</td>
              {m.action_order.map((a) => (
                <td key={a} className="py-1.5 pr-3 text-right">
                  {show(r.actions[a])}
                </td>
              ))}
              <td className="py-1.5 pr-3 text-right">{show(r.early_warning)}</td>
              <td className="py-1.5 text-right">{usd(r.flagged_usd_activity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ManagementView() {
  const { s } = useSignal();
  const [dim, setDim] = useState("branch");
  const { data: m, isError } = useQuery({
    queryKey: ["management", s.dataset, s.asOf],
    queryFn: async () => {
      const r = await fetch(
        `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/management`,
        {
          credentials: "same-origin",
        },
      );
      if (!r.ok) throw new Error(`management: ${r.status}`);
      return (await r.json()) as ManagementApi;
    },
  });
  if (!m)
    return (
      <p className="rounded-lg bg-muted px-4 py-6 text-center text-[14px] text-muted-foreground">
        {isError ? "The management view is not available for your role or this date." : "Loading…"}
      </p>
    );
  const k = m.kpis;
  const p = m.previous?.kpis;
  const ccy = Object.entries(m.flagged_usd_activity_by_currency);
  const maxCcy = Math.max(1, ...ccy.map(([, c]) => c.value ?? 0));
  return (
    <div className="space-y-6">
      <PageHead
        num="04 · Management"
        title="Portfolio picture"
        sub={`Aggregates for ${m.meta.dataset} at ${fmtIso(m.meta.as_of)}${m.previous ? `, compared with ${fmtIso(m.previous.as_of)}` : ""}. ${m.caption}`}
      />
      <KpiStrip
        footer={
          <p className="text-[12px] text-muted-foreground" data-testid="mgmt-privacy">
            Privacy: {m.privacy.rule}. No customer identifiers.
          </p>
        }
      >
        <Kpi
          label="Eligible customers"
          value={show(k.eligible)}
          note={<Delta now={k.eligible} before={p?.eligible} />}
        />
        <Kpi
          label="Flagged (Help, Service first, Investigate)"
          value={show(k.flagged_customers)}
          note={<Delta now={k.flagged_customers} before={p?.flagged_customers} />}
        />
        <Kpi
          label="Early-warning flags"
          value={show(k.early_warning)}
          note={<Delta now={k.early_warning} before={p?.early_warning} />}
        />
        <Kpi
          label="Activity of flagged customers (90 d)"
          value={usd(k.flagged_usd_activity)}
          note="Transaction activity, not profit or balances"
        />
        <Kpi
          label="Decisions logged"
          value={show(m.decisions.total)}
          note={`${show(m.decisions.by_status["pending_approval"])} awaiting Sell approval`}
        />
      </KpiStrip>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Panel
          title="By group"
          sub="Sort by any column. Counts rounded to the nearest 5; '<10' marks small or secondary-suppressed cells."
          right={
            <select
              aria-label="Group by"
              className="h-8 rounded-md border border-input bg-card px-2 text-[13px]"
              value={dim}
              onChange={(e) => setDim(e.target.value)}
            >
              {Object.keys(m.by).map((d) => (
                <option key={d} value={d}>
                  {DIM_LABEL[d] ?? d}
                </option>
              ))}
            </select>
          }
        >
          <GroupTable m={m} dim={dim} />
        </Panel>
        <Panel
          title="Activity of flagged customers by currency"
          sub={`90-day USD-equivalent activity. ${m.caption}`}
        >
          <ul className="space-y-2.5 text-[13px]" data-testid="mgmt-ccy">
            {ccy.map(([c, v]) => (
              <li key={c} className="grid grid-cols-[56px_1fr_96px] items-center gap-3">
                <span className="font-medium">{c}</span>
                <span className="h-3 rounded bg-muted">
                  <span
                    className="block h-3 rounded bg-navy"
                    style={{ width: v.suppressed ? 0 : `${((v.value ?? 0) / maxCcy) * 100}%` }}
                  />
                </span>
                <span className="text-right tnum">{usd(v)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-5 border-t border-border pt-3">
            <div className="eyebrow mb-1.5">Sell suggestions by product</div>
            {Object.keys(k.sell_products).length ? (
              <ul className="space-y-1 text-[13px] tnum">
                {Object.entries(k.sell_products).map(([prod, c]) => (
                  <li key={prod} className="flex justify-between">
                    <span>{prod}</span>
                    <span>{show(c)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted-foreground">
                No Sell suggestions for this dataset (Sell needs product data).
              </p>
            )}
          </div>
        </Panel>
      </div>

      <Panel title="Segment by action" sub="Customers per segment and recommended action.">
        {m.segment_by_action.available && m.segment_by_action.by_segment ? (
          <table className="w-full text-[13px] tnum" data-testid="mgmt-matrix">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="eyebrow py-2 pr-3">Segment</th>
                {m.action_order.map((a) => (
                  <th key={a} className="eyebrow py-2 pr-3 text-right">
                    {a}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(m.segment_by_action.by_segment).map(([seg, r]) => (
                <tr key={seg} className="border-b border-border/70 last:border-0">
                  <td className="py-1.5 pr-3 font-medium">{seg}</td>
                  {m.action_order.map((a) => (
                    <td key={a} className="py-1.5 pr-3 text-right">
                      {show(r[a])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-[13px] text-muted-foreground">No segment field in this dataset.</p>
        )}
        <p className="mt-3 text-[12px] text-muted-foreground">
          {m.decisions.note} Approve {show(m.decisions.by_decision["approve"])} · reject{" "}
          {show(m.decisions.by_decision["reject"])} · defer {show(m.decisions.by_decision["defer"])}{" "}
          · Sell proposals {show(m.decisions.by_decision["propose"])}.
        </p>
      </Panel>
      <AiOnly>
        <BriefingCard />
      </AiOnly>
      <SegmentsPanel />
      <ConsistencyPanel />
      <AiOnly>
        <AiQualityPanel />
      </AiOnly>
    </div>
  );
}
