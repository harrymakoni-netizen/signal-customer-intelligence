// Final round, Run 2: one home screen per role and the customer profile page, in plain language.
//   Relationship Manager  "My customers today": today's alerts and the ranked list (who, why, revenue at stake)
//   Branch Manager        branch overview and pending offer approvals
//   Marketing Head        churn trend, revenue at risk and lost, behavioural segments, the fee-income context line
//   IT Administrator      data, settings (thresholds, tariffs, ZiG rate) and users (separate screens)
// Every figure is engine output through API v1; the server enforces who sees which customers.
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Info } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAiStatus, useDecisions, useMe, useReviewDecision } from "@/lib/signal/api-client";
import {
  ACTION_HELP,
  ARPU_HELP,
  AT_RISK_HELP,
  LOST_HELP,
  REVENUE_LABEL,
  ROLE_LABEL,
  STAGE_HELP,
  STAGE_STYLE,
  TIER_HELP,
  actionLabel,
  countCell,
  usd,
  usdCell,
} from "@/lib/signal/labels";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { AiBadge, AiOnly, CaseNoteCard, SegmentsPanel } from "./AiPanels";
import { ModuleNotes, StaffFeatureNotes, StaffKeyFeatures, WhatDataSupports } from "./DataCapabilities";
import { ContactLog, ContactSummary, FollowUpsDue, WinBackPanel } from "./FollowUps";
import { CampaignsPanel, LeadsPanel, useReportOptions } from "./ReportsView";
import { PageHead, Panel } from "./bits";
import { DormancyTrendCard } from "./DormancyTrend";
import { DecisionPanel } from "./EvidenceDrawer";
import { CustomerOffers, ProductOffersPending, ProductView, TeamPanel } from "./OffersPanels";

// ------------------------------------------------------------------------------------------------ shared
interface Cell {
  value: number | null;
  suppressed: boolean;
}
interface Person {
  display_name?: string | null;
  branch?: string | null;
  relationship_officer?: string | null;
  account_type?: string | null;
  segment?: string | null;
}
interface Money {
  estimated_revenue_usd: number | null;
  actual_fees_usd: number | null;
  tier: string | null;
  revenue_at_risk_usd: number | null;
  revenue_lost_usd: number | null;
  threshold_days: number;
  time_to_churn_share: number | null;
  time_to_churn_text?: string | null;
  time_to_churn_horizons?: { days: number; share: number | null; text: string }[];
  risk_band: string | null;
  label?: string;
  actual_fees_note?: string;
  actual_fees_plausible?: boolean;
}
interface Alert {
  pid: string;
  stage: string;
  days_silent: number;
  threshold_days: number;
  days_to_dormancy: number;
  unusual: boolean;
  new: boolean;
  tier: string | null;
  estimated_revenue_usd: number | null;
  revenue_at_risk_usd: number | null;
  person?: Person | null;
}
interface Row {
  pid: string;
  action: string;
  reason: string;
  recency: number;
  med_gap: number | null;
  suggested_product: string | null;
  segment: string | null;
  branch: string | null;
  person?: Person | null;
  money?: Money | null;
  alert?: Alert | null;
  campaigns?: string[];
}

function useApi<T>(key: unknown[], url: string | null) {
  return useQuery({
    queryKey: key,
    enabled: !!url,
    queryFn: async () => {
      const r = await fetch(url!, { credentials: "same-origin" });
      if (!r.ok)
        throw new Error(
          ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `${r.status}`,
        );
      return (await r.json()) as T;
    },
  });
}
function useBase() {
  const { s } = useSignal();
  return `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}`;
}
export const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
export const who = (pid: string, p?: Person | null) => p?.display_name || pid;

/** A small (i) with a plain-language explanation. */
export function Tip({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={text}
          className="inline-flex align-middle text-muted-foreground"
        >
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px] text-[12px]">{text}</TooltipContent>
    </Tooltip>
  );
}
function Stage({ a }: { a?: Alert | null | undefined }) {
  if (!a) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span
        title={STAGE_HELP[a.stage]}
        className={cn("rounded px-1.5 py-0.5 text-[12px] font-medium", STAGE_STYLE[a.stage])}
      >
        {a.stage}
      </span>
      {a.unusual && (
        <span
          title="This silence breaks their own usual pattern"
          className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary"
        >
          unusual for them
        </span>
      )}
      {a.new && (
        <span className="rounded bg-gold-soft px-1.5 py-0.5 text-[11px] text-gold-ink">new</span>
      )}
    </span>
  );
}
function Stat({
  label,
  value,
  help,
  sub,
}: {
  label: string;
  value: ReactNode;
  help?: string | undefined;
  sub?: ReactNode;
}) {
  return (
    <div className="panel min-w-0 px-4 py-3">
      <div className="eyebrow flex items-center gap-1">
        {label} {help && <Tip text={help} />}
      </div>
      <div className="mt-1 text-[22px] font-semibold tnum text-primary">{value}</div>
      {sub && <div className="text-[12px] text-muted-foreground">{sub}</div>}
    </div>
  );
}
function ScopeLine({ people }: { people?: (Person | null | undefined)[] | undefined }) {
  const me = useMe().data;
  if (!me) return null;
  // a Relationship Manager's portfolio falls back to the branch when this data has no relationship-manager names
  const unnamed =
    me.user.role === "rm" &&
    !!me.scope?.officer &&
    !!people?.length &&
    people.every((p) => !p?.relationship_officer);
  const label = unnamed
    ? `${me.scope?.branch ?? "All"} branch (this data has no relationship-manager names)`
    : me.scope_label;
  return (
    <p className="text-[13px] text-muted-foreground" data-testid="scope-label">
      {ROLE_LABEL[me.user.role]}
      {label ? ` · ${label}` : ""}
    </p>
  );
}
function openProfile(
  set: ReturnType<typeof useSignal>["set"],
  pid: string,
  back: "home" | "actions" = "home",
  list: string[] = [],
) {
  set({ tab: "profile", profilePid: pid, profileBack: back, profileList: list, drawer: false });
  if (typeof window !== "undefined") window.scrollTo({ top: 0 });
}

// --------------------------------------------------------------------------------- Relationship Manager
function WalletRetentionHome() {
  const { set } = useSignal();
  const base = useBase();
  const q = useApi<{
    meta: { as_of: string; engineering_test_only: boolean };
    quiet_this_month: number | null;
    monthly_revenue_at_risk_usd: number | null;
    missing_risk_figures: number;
    rows: { pid: string; display_name: string | null; days_silent: number; monthly_revenue_at_risk_usd: number | null }[];
  }>(["wallet-retention", base], `${base}/retention`);
  const data = q.data;
  const month = data ? new Date(`${data.meta.as_of}T00:00:00Z`).toLocaleDateString("en-ZW", {
    month: "long", year: "numeric", timeZone: "UTC",
  }) : null;
  const list = data?.rows.map((row) => row.pid) ?? [];
  return (
    <div className="min-w-0 space-y-4" data-testid="retention-home">
      <h1 className="text-2xl font-semibold">My customers</h1>
      {data && <p className="text-sm text-muted-foreground">{month}{data.meta.engineering_test_only && " · Synthetic data"}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat label="Customers gone quiet this month" value={data?.quiet_this_month?.toLocaleString() ?? "Unavailable"}
          help="Customers who reached their inactivity threshold this month and are still quiet." />
        <Stat label="Monthly revenue at risk" value={data?.monthly_revenue_at_risk_usd == null ? "Unavailable" : usd(data.monthly_revenue_at_risk_usd, 2)}
          help="Estimated fees at risk for currently active customers, based on similar past customers." />
      </div>
      {!!data?.missing_risk_figures && <p className="text-sm text-muted-foreground">
        Risk data unavailable for {data.missing_risk_figures.toLocaleString()} customers on alert.
      </p>}
      <StaffKeyFeatures />
      <Panel title="Top 10 to call today">
        <StaffFeatureNotes />
        <p className="mb-3 text-sm">Open a customer, draft a message, then review and send the simulation.</p>
        {q.isError ? <p role="alert">Customer priorities are unavailable.</p> :
          !data ? <p role="status">Loading customer priorities…</p> :
          !list.length ? <p>No customers on your list today.</p> : (
            <ol className="divide-y divide-border">
              {data.rows.map((row) => (
                <li key={row.pid}>
                  <button type="button" onClick={() => openProfile(set, row.pid, "home", list)}
                    className="flex min-h-12 w-full flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded px-2 py-2 text-left hover:bg-accent">
                    <span className="min-w-0 break-words font-medium">{row.display_name ?? row.pid}</span>
                    <span className="text-sm text-muted-foreground">{row.days_silent} days quiet</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
      </Panel>
    </div>
  );
}

export function RMHome() {
  const { s } = useSignal();
  return s.dataset === "synthetic_wallet" ? <WalletRetentionHome /> : <AlertsHome />;
}

function AlertsHome() {
  const { set } = useSignal();
  const base = useBase();
  const al = useApi<{ stages: Record<string, Cell>; new: Cell; total: number; rows: Alert[] }>(
    ["alerts-home", base],
    `${base}/alerts?size=8&new=true`,
  );
  const stagesQ = useApi<{ stages: Record<string, Cell>; total: number }>(
    ["alerts-count", base],
    `${base}/alerts?size=1`,
  );
  return (
    <div className="min-w-0 space-y-5">
      <PageHead
        num="My customers"
        title="Who to contact today"
        sub="Ranked by urgency and value. Open a customer for the reasons, the money at stake and what to do."
      />
      <ScopeLine people={al.data?.rows.map((r) => r.person)} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {["At risk", "Early warning", "Dormant"].map((st) => (
          <Stat
            key={st}
            label={st}
            help={STAGE_HELP[st]}
            value={countCell(stagesQ.data?.stages[st])}
          />
        ))}
        <Stat
          label="New since last update"
          value={countCell(al.data?.new)}
          help="Customers whose alert stage changed since the previous scoring date."
        />
      </div>
      <StaffKeyFeatures />
      <Panel title="Today's new alerts" sub="Most urgent first.">
        <StaffFeatureNotes />
        {al.isError ? (
          <p className="text-[13px] text-muted-foreground">
            Alerts are not available for this dataset.
          </p>
        ) : !al.data ? (
          <p className="text-[13px] text-muted-foreground">Loading…</p>
        ) : al.data.rows.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No new alerts in your customers.</p>
        ) : (
          <ul className="divide-y divide-border" data-testid="home-alerts">
            {al.data.rows.map((a) => (
              <li key={a.pid}>
                <button
                  type="button"
                  onClick={() => openProfile(set, a.pid)}
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left hover:bg-accent/40"
                >
                  <span className="min-w-[140px] font-medium">{who(a.pid, a.person)}</span>
                  <Stage a={a} />
                  <span className="text-[13px] text-muted-foreground">
                    silent {a.days_silent} days ·{" "}
                    {a.days_to_dormancy > 0 ? `${days(a.days_to_dormancy)} to dormancy` : "dormant"}
                  </span>
                  <span className="ml-auto text-[13px] tnum">
                    {usd(a.revenue_at_risk_usd)} at risk
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <FollowUpsDue onOpen={(pid) => openProfile(set, pid)} />
      <WinBackPanel onOpen={(pid) => openProfile(set, pid)} />
      <LeadsPanel onOpen={(pid) => openProfile(set, pid)} />
      <RankedList />
    </div>
  );
}

/** Every customer to contact in the person's portfolio or branch, ranked, with tier and stage filters. */
function RankedList({ title = "Ranked list" }: { title?: string }) {
  const { set } = useSignal();
  const base = useBase();
  const opts = useReportOptions().data;
  const [tier, setTier] = useState("");
  const [f, setF] = useState({ segment: "", branch: "", product: "", stage: "" });
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(text.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [text]);
  const qs = new URLSearchParams({ enrich: "1", size: "200", page: String(page) });
  if (q && /^[\p{L}\p{N} .'-]+$/u.test(q)) qs.set("q", q);
  for (const [k, v] of Object.entries(f)) if (v) qs.set(k, v);
  const wl = useApi<{ total: number; rows: Row[] }>(
    ["home-worklist", base, qs.toString()],
    `${base}/worklist?${qs.toString()}`,
  );
  const rows = (wl.data?.rows ?? []).filter((r) => !tier || r.money?.tier === tier);
  const pids = rows.map((r) => r.pid);
  const sel = "h-8 rounded-md border border-input bg-card px-2";
  const pick = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
    setPage(0);
  };
  return (
    <Panel
      title={title}
      sub="Who to contact, why, and the yearly fee revenue at stake."
      className="[&>header]:flex-col lg:[&>header]:flex-row"
      right={
        <div className="flex flex-wrap gap-2 text-[13px]">
          <input
            type="search"
            aria-label="Search customers"
            placeholder="Search ID, branch, product, segment, status"
            className="h-8 w-full max-w-[260px] rounded-md border border-input bg-card px-2"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <select
            aria-label="Value tier"
            className={sel}
            value={tier}
            onChange={(e) => setTier(e.target.value)}
          >
            <option value="">All tiers</option>
            <option>High</option>
            <option>Mid</option>
            <option>Standard</option>
          </select>
          <select aria-label="Alert stage" className={sel} value={f.stage} onChange={pick("stage")}>
            <option value="">All stages</option>
            <option>Early warning</option>
            <option>At risk</option>
            <option>Dormant</option>
          </select>
          {(opts?.segments?.length ?? 0) > 0 && (
            <select
              aria-label="Segment"
              className={sel}
              value={f.segment}
              onChange={pick("segment")}
            >
              <option value="">All segments</option>
              {opts!.segments.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          )}
          {(opts?.branches?.length ?? 0) > 1 && (
            <select aria-label="Branch" className={sel} value={f.branch} onChange={pick("branch")}>
              <option value="">All branches</option>
              {opts!.branches.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          )}
          {(opts?.products?.length ?? 0) > 0 && (
            <select
              aria-label="Product held"
              className={sel}
              value={f.product}
              onChange={pick("product")}
            >
              <option value="">Any product held</option>
              {opts!.products!.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          )}
        </div>
      }
    >
      <CustomerList
        rows={rows}
        loading={!wl.data && !wl.isError}
        error={wl.isError}
        onOpen={(pid) => openProfile(set, pid, "home", pids)}
      />
      {wl.data && wl.data.total > 200 && (
        <div className="mt-3 flex items-center gap-2 text-[13px]">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span>
            {page * 200 + 1}–{Math.min((page + 1) * 200, wl.data.total)} of{" "}
            {wl.data.total.toLocaleString("en-US")}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={(page + 1) * 200 >= wl.data.total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** Customers as a table on wide screens and as cards on a phone. */
function CustomerList({
  rows,
  loading,
  error,
  onOpen,
}: {
  rows: Row[];
  loading: boolean;
  error: boolean;
  onOpen: (pid: string) => void;
}) {
  if (error)
    return (
      <p className="text-[13px] text-muted-foreground">
        The list is not available for this dataset.
      </p>
    );
  if (loading) return <p className="text-[13px] text-muted-foreground">Loading…</p>;
  if (!rows.length)
    return <p className="text-[13px] text-muted-foreground">No customers match these filters.</p>;
  return (
    <div data-testid="customer-list">
      <ul className="space-y-2 md:hidden">
        {rows.map((r) => (
          <li key={r.pid}>
            <button
              type="button"
              onClick={() => onOpen(r.pid)}
              className="panel w-full px-3 py-2 text-left"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{who(r.pid, r.person)}</span>
                <span className="text-[12px] text-muted-foreground">{r.money?.tier ?? ""}</span>
              </div>
              <div className="text-[13px]">{actionLabel(r.action)}</div>
              <div className="text-[12px] text-muted-foreground">
                {r.reason}
                {(r.campaigns ?? []).map((n) => (
                  <span
                    key={n}
                    className="ml-1 rounded bg-gold-soft px-1.5 py-0.5 text-[11px] text-gold-ink"
                  >
                    {n}
                  </span>
                ))}
              </div>
              <div className="mt-1 flex items-center justify-between">
                <Stage a={r.alert} />
                <span className="text-[12px] tnum">
                  {usd(r.money?.estimated_revenue_usd)} / year
                </span>
              </div>
            </button>
          </li>
        ))}
      </ul>
      <table className="hidden w-full text-[13px] md:table">
        <thead>
          <tr className="border-b border-border text-left">
            <th className="eyebrow py-2 pr-3">Customer</th>
            <th className="eyebrow py-2 pr-3">What to do</th>
            <th className="eyebrow py-2 pr-3">Why</th>
            <th className="eyebrow py-2 pr-3">Alert</th>
            <th className="eyebrow py-2 pr-3 text-right">
              Revenue / year <Tip text={REVENUE_LABEL} />
            </th>
            <th className="eyebrow py-2 text-right">
              Tier <Tip text={TIER_HELP} />
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.pid}
              onClick={() => onOpen(r.pid)}
              className="cursor-pointer border-b border-border/70 hover:bg-accent/40"
            >
              <td className="py-2 pr-3">
                <div className="font-medium">{who(r.pid, r.person)}</div>
                <div className="text-[12px] text-muted-foreground">
                  {r.person?.display_name ? `${r.pid} · ` : ""}
                  {r.branch ?? ""}
                </div>
              </td>
              <td className="py-2 pr-3" title={ACTION_HELP[r.action]}>
                {actionLabel(r.action)}
              </td>
              <td className="py-2 pr-3 text-muted-foreground">
                {r.reason}
                {(r.campaigns ?? []).map((n) => (
                  <span
                    key={n}
                    className="ml-1 rounded bg-gold-soft px-1.5 py-0.5 text-[11px] text-gold-ink"
                  >
                    {n}
                  </span>
                ))}
              </td>
              <td className="py-2 pr-3">
                <Stage a={r.alert} />
              </td>
              <td className="py-2 pr-3 text-right tnum">{usd(r.money?.estimated_revenue_usd)}</td>
              <td className="py-2 text-right">{r.money?.tier ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --------------------------------------------------------------------------------------- Branch Manager
interface RevenueApi {
  label: string;
  totals: RevAgg;
  by: Record<string, Record<string, RevAgg>>;
  actual_fees_note: string;
  actual_fees_plausible: boolean;
  outcome_date_for_band_rates: string | null;
}
interface RevAgg {
  active_customers: Cell;
  estimated_revenue_usd: Cell;
  actual_fees_usd: Cell;
  arpu_usd: number | null;
  revenue_at_risk_usd: Cell;
  lost_customers: Cell;
  revenue_lost_usd: Cell;
}
export function BranchHome() {
  const { s, set } = useSignal();
  const base = useBase();
  const me = useMe().data;
  const branch = me?.scope?.branch ?? null;
  const rev = useApi<RevenueApi>(["revenue", base], `${base}/revenue`);
  const al = useApi<{ stages: Record<string, Cell>; new: Cell; total: number; rows: Alert[] }>(
    ["bm-alerts", base],
    `${base}/alerts?size=10`,
  );
  const pending = useDecisions(
    { dataset: s.dataset, asOf: s.asOf },
    { status: "pending_approval", limit: 100 },
  );
  const review = useReviewDecision();
  const agg = branch ? rev.data?.by["branch"]?.[branch] : rev.data?.totals;
  const decide = (id: number, decision: "approve" | "reject") => {
    const reason =
      window.prompt(
        decision === "approve" ? "Why approve this offer?" : "Why decline this offer?",
      ) ?? "";
    if (!reason.trim()) return;
    review.mutate(
      { id, decision, reason },
      {
        onSuccess: () =>
          toast.success(decision === "approve" ? "Offer approved" : "Offer declined"),
        onError: (e) => toast.error(e.message),
      },
    );
  };
  return (
    <div className="min-w-0 space-y-5">
      <PageHead
        num="Branch overview"
        title={branch ? `${branch} branch` : "All branches"}
        sub="Alerts, revenue at stake and the offers waiting for your approval."
      />
      <ScopeLine />
      <StaffKeyFeatures />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="At risk"
          help={STAGE_HELP["At risk"]}
          value={countCell(al.data?.stages["At risk"])}
        />
        <Stat
          label="Early warning"
          help={STAGE_HELP["Early warning"]}
          value={countCell(al.data?.stages["Early warning"])}
        />
        <Stat
          label="Revenue at risk"
          help={AT_RISK_HELP}
          value={usdCell(agg?.revenue_at_risk_usd)}
          sub="per year"
        />
        <Stat
          label="Revenue lost (12 months)"
          help={LOST_HELP}
          value={usdCell(agg?.revenue_lost_usd)}
          sub={`${countCell(agg?.lost_customers)} customers went dormant`}
        />
      </div>
      <p className="text-[12px] text-muted-foreground">{REVENUE_LABEL}</p>
      <Panel
        title="Offers waiting for your approval"
        sub="A Relationship Manager proposed each offer; you approve or decline with a reason. Nobody approves their own."
      >
        {!pending.data ? (
          <p className="text-[13px] text-muted-foreground">Loading…</p>
        ) : pending.data.decisions.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No offers are waiting.</p>
        ) : (
          <ul className="divide-y divide-border" data-testid="pending-offers">
            {pending.data.decisions.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]"
              >
                <button
                  type="button"
                  className="font-medium underline-offset-2 hover:underline"
                  onClick={() => openProfile(set, d.pid)}
                >
                  {d.pid}
                </button>
                <span className="text-muted-foreground">
                  proposed by {d.display_name} · {new Date(d.ts).toLocaleDateString("en-GB")}
                </span>
                <span className="text-muted-foreground">{d.reason}</span>
                <span className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    disabled={d.user_id === me?.user.id}
                    onClick={() => decide(d.id, "approve")}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={d.user_id === me?.user.id}
                    onClick={() => decide(d.id, "reject")}
                  >
                    Decline
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <FollowUpsDue onOpen={(pid) => openProfile(set, pid)} />
      <WinBackPanel onOpen={(pid) => openProfile(set, pid)} />
      <ProductOffersPending open={(pid) => openProfile(set, pid)} />
      <Panel title="Branch alerts" sub="Most urgent customers in your branch right now.">
        <StaffFeatureNotes />
        {!al.data ? (
          <p className="text-[13px] text-muted-foreground">Loading…</p>
        ) : al.data.rows.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No alerts in your branch.</p>
        ) : (
          <ul className="divide-y divide-border" data-testid="branch-alerts">
            {al.data.rows.slice(0, 6).map((a) => (
              <li key={a.pid}>
                <button
                  type="button"
                  onClick={() => openProfile(set, a.pid)}
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left hover:bg-accent/40"
                >
                  <span className="min-w-[140px] font-medium">{who(a.pid, a.person)}</span>
                  <Stage a={a} />
                  <span className="text-[13px] text-muted-foreground">
                    silent {a.days_silent} days
                  </span>
                  <span className="ml-auto text-[13px] tnum">
                    {usd(a.revenue_at_risk_usd)} at risk
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <TeamPanel />
      <RankedList title="Customers to contact in your branch" />
    </div>
  );
}

// --------------------------------------------------------------------------------------- Marketing Head
export function MarketingHome() {
  const base = useBase();
  const rev = useApi<RevenueApi>(["revenue", base], `${base}/revenue`);
  const defs = useApi<{
    effective: { context: { fee_income_line: string; fee_income_source: string } };
  }>(["definitions"], "/api/v1/definitions");
  const [dim, setDim] = useState("segment");
  const t = rev.data?.totals;
  const groups = Object.entries(rev.data?.by[dim] ?? {});
  return (
    <div className="min-w-0 space-y-5">
      <PageHead
        num="Overview"
        title="Dormancy and revenue at a glance"
        sub="Aggregates only: no customer is shown on this screen."
      />
      <ScopeLine />
      <WhatDataSupports />
      {defs.data && (
        <p className="panel px-4 py-3 text-[13px]" data-testid="fee-income-line">
          {defs.data.effective.context.fee_income_line}{" "}
          <span className="text-muted-foreground">
            Source: {defs.data.effective.context.fee_income_source}
          </span>
        </p>
      )}
      <DormancyTrendCard />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Estimated revenue"
          help={REVENUE_LABEL}
          value={usdCell(t?.estimated_revenue_usd)}
          sub="per year, active customers"
        />
        <Stat
          label="Average per customer"
          help={ARPU_HELP}
          value={usd(t?.arpu_usd)}
          sub="per year"
        />
        <Stat
          label="Revenue at risk"
          help={AT_RISK_HELP}
          value={usdCell(t?.revenue_at_risk_usd)}
          sub="per year"
        />
        <Stat
          label="Revenue lost (12 months)"
          help={LOST_HELP}
          value={usdCell(t?.revenue_lost_usd)}
          sub={`${countCell(t?.lost_customers)} customers went dormant`}
        />
      </div>
      <Panel
        title="Revenue by group"
        sub={`${REVENUE_LABEL} Groups under 10 customers are not shown.`}
        right={
          <select
            aria-label="Group by"
            className="h-8 rounded-md border border-input bg-card px-2 text-[13px]"
            value={dim}
            onChange={(e) => setDim(e.target.value)}
          >
            {Object.keys(rev.data?.by ?? {}).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] tnum">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="eyebrow py-2 pr-3">{dim}</th>
                <th className="eyebrow py-2 pr-3 text-right">Active customers</th>
                <th className="eyebrow py-2 pr-3 text-right">Estimated revenue</th>
                <th className="eyebrow py-2 pr-3 text-right">Per customer</th>
                <th className="eyebrow py-2 pr-3 text-right">At risk</th>
                <th className="eyebrow py-2 text-right">Lost (12 months)</th>
              </tr>
            </thead>
            <tbody>
              {groups.map(([g, x]) => (
                <tr key={g} className="border-b border-border/70">
                  <td className="py-1.5 pr-3 font-medium">{g}</td>
                  <td className="py-1.5 pr-3 text-right">{countCell(x.active_customers)}</td>
                  <td className="py-1.5 pr-3 text-right">{usdCell(x.estimated_revenue_usd)}</td>
                  <td className="py-1.5 pr-3 text-right">{usd(x.arpu_usd)}</td>
                  <td className="py-1.5 pr-3 text-right">{usdCell(x.revenue_at_risk_usd)}</td>
                  <td className="py-1.5 text-right">{usdCell(x.revenue_lost_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <SegmentsPanel />
      <ProductView />
      <CampaignsPanel />
      <ContactSummary />
    </div>
  );
}

// ----------------------------------------------------------------------------------- Customer profile
interface CustomerApi {
  pid: string;
  call_script?: { title: string; lines: string[] } | null;
  info: { segment: string | null; branch: string | null; currency: string | null };
  decision:
    | (Row & {
        gates: { name: string; passed: boolean | null; detail: string }[];
        what_would_change: string[];
        evidence: string;
      })
    | null;
  timeline:
    | {
        date: string;
        type: string | null;
        channel: string | null;
        usd: number | null;
        qualifying: boolean;
      }[]
    | null;
  person: Person | null;
  money: Money | null;
  alert: Alert | null;
  service_issues:
    | { date: string; type: string | null; channel: string | null; resolved: boolean | null }[]
    | null;
  module_evidence: string[];
  profile: {
    note: string;
    recent_days: number;
    channels_recent: string[];
    channels_before: string[];
    channels_stopped: string[];
    highlight: { channel: string; used: boolean } | null;
    digital_used: boolean;
    products_held: string[];
    product_fit: string | null;
    reasons: { code: string; text: string }[];
    next_step: { code: string; text: string };
  } | null;
}
export function CustomerProfile() {
  const { s, set } = useSignal();
  const base = useBase();
  const pid = s.profilePid;
  const q = useApi<CustomerApi>(
    ["profile", base, pid],
    pid ? `${base}/customer/${encodeURIComponent(pid)}` : null,
  );
  const back = () => set({ tab: s.profileBack });
  const idx = s.profileList.indexOf(pid);
  const go = (d: number) => {
    const n = s.profileList[idx + d];
    if (n) {
      set({ profilePid: n });
      if (typeof window !== "undefined") window.scrollTo({ top: 0 });
    }
  };
  if (!pid)
    return <p className="text-[14px] text-muted-foreground">Choose a customer from your list.</p>;
  if (q.isError)
    return (
      <div className="space-y-3">
        <Button variant="outline" size="sm" onClick={back}>
          <ArrowLeft className="size-4" /> Back
        </Button>
        <p className="text-[14px] text-destructive" data-testid="profile-error">
          {(q.error as Error).message}
        </p>
      </div>
    );
  if (!q.data) return <p className="text-[14px] text-muted-foreground">Loading…</p>;
  const c = q.data;
  const contactFirst = s.dataset === "synthetic_wallet" && s.profileBack === "home";
  const d = c.decision;
  const m = c.money;
  const moneyEvidence = c.module_evidence.filter((line) =>
    line.startsWith("Fees and taxes:") || line.startsWith("Sustained balance drawdown:"),
  );
  const riskEvidence = c.module_evidence.filter((line) => !moneyEvidence.includes(line));
  const blocked = (d?.gates ?? []).filter(
    (g) => g.passed === false && /sell|product|kyc|status/i.test(g.name),
  );
  const recent = (c.timeline ?? [])
    .filter((t) => t.qualifying)
    .slice(-8)
    .reverse();
  const issues = c.service_issues ?? [];
  return (
    <div className="min-w-0 space-y-4" data-testid="customer-profile">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={back}>
          <ArrowLeft className="size-4" /> Back
        </Button>
        {idx >= 0 && (
          <>
            <Button variant="outline" size="sm" disabled={idx === 0} onClick={() => go(-1)}>
              Previous customer
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={idx === s.profileList.length - 1}
              onClick={() => go(1)}
            >
              Next customer
            </Button>
            <span className="text-[12px] text-muted-foreground" data-testid="profile-position">
              {idx + 1} of {s.profileList.length} in your list
            </span>
          </>
        )}
      </div>
      {contactFirst && <ContactLog key={c.pid} pid={c.pid} customerName={who(c.pid, c.person)} />}
      {/* 1. header */}
      <section className="panel px-5 py-4">
        <h1 className="text-[22px] font-semibold">{who(c.pid, c.person)}</h1>
        <p className="text-[13px] text-muted-foreground">
          {[
            c.person?.display_name ? c.pid : null,
            c.person?.segment ?? c.info.segment,
            c.person?.branch ?? c.info.branch,
            c.person?.account_type,
            c.person?.relationship_officer ? `RM ${c.person.relationship_officer}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </section>
      {/* 2. risk now */}
      <Panel title="Risk now">
        <div className="flex flex-wrap items-center gap-2">
          <Stage a={c.alert} />
          {d && (
            <span className="text-[14px] font-medium" title={ACTION_HELP[d.action]}>
              {actionLabel(d.action)}
            </span>
          )}
        </div>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[14px]">
          {d && <li>{d.reason}</li>}
          {d?.med_gap != null && (
            <li>
              Usually transacts every {Math.round(d.med_gap)} days; silent for {d.recency} days now.
            </li>
          )}
          {c.alert && (
            <li>
              {c.alert.days_to_dormancy > 0
                ? `${days(c.alert.days_to_dormancy)} until dormant (threshold ${c.alert.threshold_days} days for this account type).`
                : "Has reached the dormancy threshold."}
            </li>
          )}
          {c.alert?.unusual && (
            <li>This silence is unusual for them: much longer than their own usual gap.</li>
          )}
          {c.alert?.unusual && <UnusualExplain pid={c.pid} />}
        </ul>
        <div className="mt-4" data-testid="likely-reasons">
          <div className="eyebrow mb-1">Possible reasons in the data</div>
          {!c.profile ? (
            <p className="text-[13px] text-muted-foreground">Not assessed for this customer.</p>
          ) : c.profile.reasons.length === 0 ? (
            <NoReasons c={c} asOf={s.asOf} />
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-[14px]">
              {c.profile.reasons.map((r) => (
                <li key={r.text}>{r.text}</li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-[12px] text-muted-foreground">
            Facts from the bank's own records up to the scoring date. SIGNAL never guesses about the
            customer's personal life.
          </p>
        </div>
        <ModuleNotes ids={["onboarding", "recurring", "channel_shift", "merchant_lapse"]} />
        {riskEvidence.length > 0 && (
          <details className="mt-2 text-[13px]">
            <summary className="cursor-pointer text-muted-foreground">More detail</summary>
            <ul className="mt-1 list-disc pl-5">
              {riskEvidence.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </details>
        )}
      </Panel>
      {/* 3. money */}
      <Panel title="Money" sub={REVENUE_LABEL}>
        <ModuleNotes ids={["fee_tax", "balance"]} />
        {moneyEvidence.length > 0 && (
          <ul className="mb-3 list-disc space-y-1 pl-5 text-sm">
            {moneyEvidence.map((line) => <li key={line}>{line}</li>)}
          </ul>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="Estimated revenue"
            help={REVENUE_LABEL}
            value={usd(m?.estimated_revenue_usd)}
            sub="per year"
          />
          <Stat
            label="Revenue at risk"
            help={AT_RISK_HELP}
            value={usd(m?.revenue_at_risk_usd)}
            sub="per year"
          />
          <Stat label="Actual fees charged" value={usd(m?.actual_fees_usd)} sub="last 12 months" />
          <Stat label="Value tier" help={TIER_HELP} value={m?.tier ?? "—"} />
        </div>
        {m && !m.actual_fees_plausible && (
          <p className="mt-2 text-[12px] text-muted-foreground">{m.actual_fees_note}</p>
        )}
      </Panel>
      {/* 4. time to churn */}
      <Panel title="How long customers like this stay quiet">
        <ul className="space-y-1 text-[14px]" data-testid="time-to-churn">
          {(m?.time_to_churn_horizons ?? []).map((h) => (
            <li key={h.days}>{h.text}</li>
          ))}
          {!m?.time_to_churn_horizons && <li>Not enough similar customers to say.</li>}
        </ul>
        <p className="mt-1 text-[12px] text-muted-foreground">
          A share of similar customers (same risk level and segment) at an earlier date, not a
          prediction for this person.
        </p>
      </Panel>
      {/* 5. activity and service issues */}
      <Panel title="Activity and service issues">
        {c.profile && (
          <div
            className="mb-4 grid gap-3 text-[14px] md:grid-cols-2"
            data-testid="channels-products"
          >
            <div>
              <div className="eyebrow mb-1">Channels</div>
              <p>
                Last {c.profile.recent_days} days:{" "}
                {c.profile.channels_recent.length ? c.profile.channels_recent.join(", ") : "none"}
              </p>
              {c.profile.channels_stopped.length > 0 && (
                <p className="text-muted-foreground">
                  Used before, not lately: {c.profile.channels_stopped.join(", ")}
                </p>
              )}
              {c.profile.highlight && !c.profile.highlight.used && (
                <span className="mt-1 inline-block rounded bg-warning-soft px-1.5 py-0.5 text-[12px] font-medium text-warning">
                  Not on {c.profile.highlight.channel.toLowerCase()}
                </span>
              )}
            </div>
            <div>
              <div className="eyebrow mb-1">Products held</div>
              <p>
                {c.profile.products_held.length
                  ? c.profile.products_held.join(", ")
                  : "No product holdings in the data"}
              </p>
              {c.profile.product_fit && (
                <p className="text-muted-foreground">
                  Fits: {c.profile.product_fit} (a Branch Manager approves before it is offered)
                </p>
              )}
            </div>
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <div className="eyebrow mb-1">Recent transactions</div>
            {recent.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">
                No recent transactions shown for this customer.
              </p>
            ) : (
              <ul className="text-[13px]">
                {recent.map((t, i) => (
                  <li key={i} className="flex justify-between gap-2 border-b border-border/60 py-1">
                    <span>
                      {t.date} · {t.type ?? ""}
                      {t.channel ? ` · ${t.channel}` : ""}
                    </span>
                    <span className="tnum">{usd(t.usd, 2)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <div className="eyebrow mb-1">Service issues</div>
            {c.service_issues === null ? (
              <p className="text-[13px] text-muted-foreground">
                This dataset has no service-issues file.
              </p>
            ) : issues.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">No service issues recorded.</p>
            ) : (
              <ul className="text-[13px]" data-testid="service-issues">
                {issues.map((x, i) => (
                  <li key={i} className="flex justify-between gap-2 border-b border-border/60 py-1">
                    <span>
                      {x.date} · {x.type}
                      {x.channel ? ` · ${x.channel}` : ""}
                    </span>
                    <span
                      className={
                        x.resolved === false
                          ? "font-medium text-destructive"
                          : "text-muted-foreground"
                      }
                    >
                      {x.resolved === false ? "open" : x.resolved ? "resolved" : "—"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Panel>
      {/* 6. next best actions */}
      <Panel title="Next best actions">
        {d ? (
          <>
            {c.profile && (
              <p
                className="mb-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-[15px] font-medium"
                data-testid="next-step"
              >
                Suggested next step: {c.profile.next_step.text}
              </p>
            )}
            {c.call_script && (
              <details className="mb-2 text-[13px]" data-testid="call-script">
                <summary className="cursor-pointer font-medium">
                  {c.call_script.title}: short call script
                </summary>
                <ol className="mt-1 list-decimal space-y-1 pl-5">
                  {c.call_script.lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ol>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  A guide, not a script to read out. Use your own words.
                </p>
              </details>
            )}
            <p className="text-[14px]">
              <b>{actionLabel(d.action)}.</b> {ACTION_HELP[d.action]}
              {d.suggested_product ? ` Product that fits: ${d.suggested_product}.` : ""}
            </p>
            {blocked.length > 0 && (
              <ul className="mt-2 space-y-1 text-[13px]" data-testid="blocked-offers">
                {blocked.map((g) => (
                  <li key={g.name} className="text-muted-foreground">
                    Offer on hold: {g.detail}
                  </li>
                ))}
              </ul>
            )}
            <CustomerOffers pid={c.pid} />
            {d.what_would_change.length > 0 && (
              <details className="mt-2 text-[13px]">
                <summary className="cursor-pointer text-muted-foreground">
                  What would change this
                </summary>
                <ul className="mt-1 list-disc pl-5">
                  {d.what_would_change.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </details>
            )}
            <AiOnly>
              <div className="mt-3">
                <CaseNoteCard scope={{ dataset: s.dataset, asOf: s.asOf }} pid={c.pid} />
              </div>
            </AiOnly>
            <div className="mt-3">
              <DecisionPanel pid={c.pid} action={d.action} />
            </div>
          </>
        ) : (
          <p className="text-[14px] text-muted-foreground">
            Not on the current list (silent for more than 90 days, or not enough history). Contact
            notes still apply.
          </p>
        )}
      </Panel>
      {/* 7. contact log: what was tried and when to follow up (SIGNAL sends nothing) */}
      {!contactFirst && <ContactLog key={c.pid} pid={c.pid} />}
    </div>
  );
}

/** Gemini's plain explanation of why this silence is unusual for the customer (template when AI fails). */
/**
 * No specific warning sign matched. Say which checks found nothing, then the facts the data does show for every
 * customer (when they were last active, the channels they used). Facts only: nothing is guessed or made up.
 */
function NoReasons({ c, asOf }: { c: CustomerApi; asOf: string }) {
  const silent = c.alert?.days_silent ?? c.decision?.recency ?? null;
  const last =
    silent === null
      ? null
      : new Date(Date.parse(`${asOf}T00:00:00Z`) - silent * 86_400_000).toLocaleDateString(
          "en-GB",
          { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" },
        );
  const used = [
    ...new Set([...(c.profile?.channels_before ?? []), ...(c.profile?.channels_recent ?? [])]),
  ];
  return (
    <div className="text-[14px]" data-testid="no-reasons">
      <p>
        None of SIGNAL&apos;s warning checks matched this customer (complaints, stopped regular
        payments, channels they stopped using, KYC and account status), where the data has that
        information.
      </p>
      {(last || used.length > 0) && (
        <>
          <p className="mt-2 text-[13px] font-medium">What the data does show</p>
          <ul className="list-disc space-y-1 pl-5">
            {last && (
              <li>
                Last activity around {last} ({days(silent!)} before the scoring date).
              </li>
            )}
            {used.length > 0 && <li>Channels they used before going quiet: {used.join(", ")}.</li>}
            <li>The silence itself is the signal: talk to them to find out why.</li>
          </ul>
        </>
      )}
    </div>
  );
}

function UnusualExplain({ pid }: { pid: string }) {
  const base = useBase();
  const on = useAiStatus().data?.enabled === true;
  const q = useApi<{
    explanation: string;
    source: "ai" | "template";
    verified: boolean;
    model: string | null;
    label: string;
    fallback_reason: string | null;
    cached: boolean;
  }>(["unusual", base, pid], on ? `${base}/ai/unusual/${encodeURIComponent(pid)}` : null);
  if (!on || !q.data) return null;
  return (
    <li className="list-none" data-testid="unusual-explain">
      <span className="text-[14px]">{q.data.explanation}</span>
      <div className="mt-1">
        <AiBadge m={q.data} />
      </div>
    </li>
  );
}
