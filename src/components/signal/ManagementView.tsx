// Tab 4 · Management: the portfolio picture for executives (viewers and supervisors).
// Every figure is an engine aggregate (outputs/engine/<dataset>/<as_of>/management.json) via API v1:
// counts rounded to the nearest 5, cells under 10 customers shown as "<10", no pseudonyms.
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";

import { fmt, fmtIso } from "@/lib/signal/data";
import { actionLabel } from "@/lib/signal/labels";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { Kpi, KpiStrip, PageHead, Panel } from "./bits";
import { WhatDataSupports } from "./DataCapabilities";
import { ConsistencyPanel } from "./ConsistencyPanel";
import { trendHeadline, useTrends, visiblePoints } from "./DormancyTrend";
import { AiOnly, BriefingCard } from "./AiPanels";
import { ContactSummary } from "./FollowUps";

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
/** Dollars in a short form that fits a figure tile: US$37.5M, US$740k. */
const usd = (c: Cell | undefined) =>
  !c
    ? "—"
    : c.suppressed
      ? "<10 customers"
      : Math.abs(c.value!) >= 1_000_000
        ? `US$${(c.value! / 1_000_000).toFixed(1)}M`
        : `US$${fmt(Math.round(c.value! / 1000))}k`;

function Delta({ now, before }: { now?: Cell | undefined; before?: Cell | undefined }) {
  if (!now || !before || now.suppressed || before.suppressed) return null;
  const d = now.value! - before.value!;
  if (d === 0) return <span className="text-muted-foreground">no change</span>;
  const I = d > 0 ? ArrowUp : ArrowDown;
  return (
    <span className="inline-flex items-center gap-0.5 tnum text-muted-foreground">
      <I className="size-3" />
      {fmt(Math.abs(d))} vs previous date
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
    ["eligible", "Customers"],
    ...m.action_order.map((a) => [a, actionLabel(a)] as [string, string]),
    ["early_warning", "Early warnings"],
    ["usd", "Activity of customers to contact (90 days)"],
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

/** The bank's headline churn figure for Head Office: the latest full month and the change on three months before.
 *  The full chart, by currency and segment, is on the Marketing Head's Overview and in Reports. */
function ChurnKpi() {
  const q = useTrends();
  if (!q.data) return <Kpi label="Churn into dormancy" value="—" />;
  const { last, d } = trendHeadline(visiblePoints(q.data));
  const rate = last?.all.churn_rate;
  const month = last
    ? new Date(`${last.as_of}T00:00:00Z`).toLocaleDateString("en-GB", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";
  return (
    <Kpi
      label="Churn into dormancy"
      value={rate == null ? "—" : `${(rate * 100).toFixed(1)}%`}
      note={`${month}${d == null ? "" : ` · ${d >= 0 ? "+" : ""}${d.toFixed(1)} points on 3 months before`}. Full trend in Reports.`}
      tip="Share of customers active at the start of the month who went dormant during it."
    />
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
        num="Head Office"
        title="The whole bank at a glance"
        sub={`Figures as of ${fmtIso(m.meta.as_of)}${m.previous ? `, compared with ${fmtIso(m.previous.as_of)}` : ""}. Totals only: no customer is shown on this screen.`}
      />
      <WhatDataSupports />
      <KpiStrip
        footer={
          <p className="text-[12px] text-muted-foreground" data-testid="mgmt-privacy">
            Privacy: {m.privacy.rule}. No customer identifiers.
          </p>
        }
      >
        <ChurnKpi />
        <Kpi
          label="Customers SIGNAL watches"
          value={show(k.eligible)}
          note={<Delta now={k.eligible} before={p?.eligible} />}
        />
        <Kpi
          label="Customers to contact"
          value={show(k.flagged_customers)}
          note={<Delta now={k.flagged_customers} before={p?.flagged_customers} />}
        />
        <Kpi
          label="Early warnings"
          value={show(k.early_warning)}
          note={<Delta now={k.early_warning} before={p?.early_warning} />}
        />
        <Kpi
          label="Activity of customers to contact (90 days)"
          value={usd(k.flagged_usd_activity)}
          note="Transaction activity, not profit or balances"
        />
        <Kpi
          label="Staff decisions recorded"
          value={show(m.decisions.total)}
          note={`${show(m.decisions.by_status["pending_approval"])} awaiting Sell approval`}
        />
      </KpiStrip>

      <ContactSummary />
      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Panel
          title="By group"
          sub="Sort by any column. Counts are rounded to the nearest 5; groups under 10 customers show as <10."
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
          title="Activity of customers to contact, by currency"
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
        </Panel>
      </div>

      {/* Segment-by-action counts are in "By group" (Segment); only the staff-decision line stays here. */}
      <Panel title="Staff decisions recorded">
        <p className="text-[13px] text-muted-foreground">
          {m.decisions.note} Approve {show(m.decisions.by_decision["approve"])} · reject{" "}
          {show(m.decisions.by_decision["reject"])} · defer {show(m.decisions.by_decision["defer"])}{" "}
          · Sell proposals {show(m.decisions.by_decision["propose"])}.
        </p>
      </Panel>
      <AiOnly>
        <BriefingCard />
      </AiOnly>
      <ConsistencyPanel />
    </div>
  );
}
