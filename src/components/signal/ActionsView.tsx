import { Button } from "@/components/ui/button";
import { Search, X, Download, AlertTriangle, FlaskConical, Bell } from "lucide-react";
import { useState } from "react";
import { useSignal, EMPTY_FILTERS } from "@/lib/signal/store";
import { ACTION_KINDS, meta, fmt, fmtIso } from "@/lib/signal/data";
import {
  useDecisions,
  useMe,
  useStoreMode,
  useSummary,
  useWorklist,
  useSegments,
  type WorkRowApi,
} from "@/lib/signal/api-client";

const INVESTIGATE_TIP =
  "Investigate (experimental data-control check, not a prediction): a restricted account that still shows customer-initiated activity in the last 30 days, which would otherwise be Wait. Verify the restriction's scope and enforcement. It never takes customers from Help, Service first or Sell.";
const ORDER_TEXT =
  "ordered by action (Help, Service first, Sell, Investigate, Wait), then recency priority, then 90-day {value}, then pseudonym";
import {
  ACTION_ICON,
  ActionTag,
  EvidenceTag,
  PageHead,
  Pager,
  Panel,
  Seg,
  Tip,
  selectCls,
} from "./bits";
import { cn } from "@/lib/utils";
import { DemoPath } from "./DemoPath";
import { AiOnly, AskSignal } from "./AiPanels";
import { WeeklyPlan } from "./WeeklyPlan";
import { SandboxView } from "./SandboxView";
import { PilotView } from "./PilotView";
import { WinbackView } from "./ModulesView";

const CAP = meta.reviewCapacity;
export const ACTION_LABELS: Record<string, string> = {
  Help: "Help · human-reviewed heuristic",
  "Service first": "Service first · resolve account issue before any offer",
  Sell: "Sell · product-review opportunity",
  Investigate: "Investigate · restricted account still active",
  Wait: "Wait",
};
export const SELL_RULE_NOTE =
  "Sell uses a product-gap rule: Normal risk, High or Top value within segment, two or fewer products; credit blocked for High risk ratings. Staff confirm every offer.";

export function DemoBanner() {
  const { data } = useStoreMode();
  if (data !== "memory") return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-lg border border-warning bg-warning-soft px-4 py-2.5 text-[14px] font-medium text-warning"
    >
      <AlertTriangle className="size-4" />
      Demo mode: decisions are not saved.
    </div>
  );
}

export function ExperimentalTag({ labels }: { labels: string[] }) {
  if (!labels.length) return null;
  return (
    <span
      title={`Experimental, not validated: ${labels.join(", ")}`}
      className="inline-flex items-center gap-1 rounded border border-dashed border-border px-1.5 py-px text-[11px] font-medium text-muted-foreground"
    >
      <FlaskConical className="size-3" />
      experimental
    </span>
  );
}

export function EarlyWarningBadge() {
  return (
    <span
      title="Early warning: silent ≤ 30 days but at least twice the usual gap (flag only; does not change the action)"
      className="inline-flex items-center gap-1 rounded bg-warning-soft px-1.5 py-px text-[11px] font-medium text-warning"
    >
      <Bell className="size-3" />
      early warning
    </span>
  );
}

function Worklist() {
  const { s, set, open } = useSignal();
  const f = s.filters;
  const setF = (p: Partial<typeof f>) => set({ filters: { ...f, ...p }, actionPage: 0 });
  const usdMode = s.valueMode === "usd";
  const scope = { dataset: s.dataset, asOf: s.asOf };
  const summary = useSummary(scope);
  const segs = useSegments(scope);
  const counts = summary.data?.actions ?? {};
  const size = meta.actionPageSize;
  const { data, isLoading, isError } = useWorklist(scope, {
    action: f.action,
    risk_band: f.risk_band,
    segment: f.segment,
    tier: f.tier,
    early_warning: f.early_warning,
    behaviour_segment: f.behaviour_segment,
    q: f.search.trim(),
    order: s.valueMode,
    page: s.actionPage,
    size,
  });
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const pages = Math.ceil(total / size);
  const sel = (
    id: string,
    label: string,
    value: string,
    opts: { v: string; l: string }[],
    on: (v: string) => void,
  ) => (
    <label className="flex flex-col gap-1">
      <span className="eyebrow">{label}</span>
      <select
        id={id}
        aria-label={label}
        className={selectCls}
        value={value}
        onChange={(e) => on(e.target.value)}
      >
        <option value="all">{meta.labels.ActionsView_1}</option>
        {opts.map((o) => (
          <option key={o.v} value={o.v}>
            {o.l}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {ACTION_KINDS.map((k) => {
          const I = ACTION_ICON[k];
          const on = f.action === k;
          const cap = summary.data?.capabilities;
          const sellOff = k === "Sell" && cap?.["product_gap_rule"]?.enabled === false;
          const invOff = k === "Investigate" && cap?.["investigate_rule"]?.enabled === false;
          const disabled = sellOff || invOff || ((counts[k] ?? 0) === 0 && k === "Investigate");
          const tip = sellOff
            ? `Disabled: product data not supplied. ${cap?.["product_gap_rule"]?.detail ?? ""}`
            : invOff
              ? `Disabled: ${cap?.["investigate_rule"]?.detail ?? "account status not supplied"}`
              : disabled
                ? INVESTIGATE_TIP
                : undefined;
          return (
            <Button
              variant="unstyled"
              size="unstyled"
              key={k}
              aria-pressed={on}
              disabled={disabled}
              title={tip}
              onClick={() => setF({ action: on ? "all" : k })}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50",
                on
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card hover:bg-accent",
              )}
            >
              <I className="size-4" />
              {sellOff ? "Sell · Disabled: product data not supplied" : ACTION_LABELS[k]}
              <span className="tnum opacity-75">{fmt(counts[k] ?? 0)}</span>
            </Button>
          );
        })}
        <Tip text={INVESTIGATE_TIP} />
      </div>
      <p className="text-[12px] text-muted-foreground">
        {summary.data?.capabilities["product_gap_rule"]?.enabled === false
          ? `Sell is disabled for this dataset: ${summary.data.capabilities["product_gap_rule"]!.detail}.`
          : SELL_RULE_NOTE}
      </p>

      <section className="panel flex flex-wrap items-end gap-4 px-5 py-4">
        {sel(
          "fr",
          "Recency priority",
          f.risk_band,
          meta.priorities.map((p) => ({ v: p, l: p })),
          (v) => setF({ risk_band: v }),
        )}
        {sel(
          "fs",
          "Segment",
          f.segment,
          (summary.data?.segments ?? []).map((x) => ({ v: x, l: x })),
          (v) => setF({ segment: v }),
        )}
        {sel(
          "ft",
          "Value tier (within segment)",
          f.tier,
          (summary.data?.tiers ?? []).map((x) => ({ v: x, l: x })),
          (v) => setF({ tier: v }),
        )}
        {sel("fe", "Early warning", f.early_warning, [{ v: "true", l: "Flagged only" }], (v) =>
          setF({ early_warning: v as "all" | "true" }),
        )}
        {(segs.data?.k ?? 0) > 0 &&
          sel(
            "fb",
            "Behavioural segment",
            f.behaviour_segment,
            (segs.data?.names ?? []).map((n) => ({ v: String(n.segment), l: n.title })),
            (v) => setF({ behaviour_segment: v }),
          )}
        <label className="flex flex-col gap-1">
          <span className="eyebrow">{meta.labels.ActionsView_6}</span>
          <span className="relative">
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <input
              value={f.search}
              onChange={(e) =>
                setF({ search: e.target.value.replace(/[^Cc0-9-]/g, "").slice(0, 7) })
              }
              placeholder={meta.labels.ActionsView_7}
              aria-label="Search pseudonym"
              className="h-9 w-40 rounded-md border border-input bg-card pl-8 pr-2 text-[14px]"
            />
          </span>
        </label>
        <Button
          variant="unstyled"
          size="unstyled"
          onClick={() => set({ filters: EMPTY_FILTERS, actionPage: 0 })}
          className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium text-primary hover:bg-accent"
        >
          <X className="size-4" />
          {meta.labels.ActionsView_8}
        </Button>
        <div className="ml-auto">
          <div className="eyebrow mb-1">{meta.labels.ActionsView_9}</div>
          <Seg
            label={meta.labels.ActionsView_10}
            value={s.valueMode}
            onChange={(v) => set({ valueMode: v, actionPage: 0 })}
            options={[
              { v: "raw", l: meta.labels.ActionsView_108 },
              { v: "usd", l: meta.labels.ActionsView_109 },
            ]}
          />
          <div className="mt-1 text-[12px] text-muted-foreground">{meta.labels.ActionsView_11}</div>
        </div>
      </section>

      <section className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3 text-[13px]">
          <span>
            {fmt(summary.data?.eligible ?? 0)} eligible customers scored at {fmtIso(s.asOf)} ·{" "}
            {ORDER_TEXT.replace("{value}", usdMode ? "USD activity" : "raw native activity")}
          </span>
          <span className="flex items-center gap-2 text-muted-foreground">
            <i className="h-3 w-3 rounded-sm border border-gold bg-gold-soft" />
            {meta.labels.ActionsView_12} {CAP}
          </span>
        </div>
        <div className="max-h-[640px] overflow-auto">
          <table className="w-full text-[14px]">
            <thead className="border-b border-border">
              <tr>
                {[
                  "Rank",
                  "Customer",
                  "Action",
                  "Recency priority",
                  "Days silent",
                  "Usual gap",
                  "Tier (segment)",
                  "Evidence",
                  "Reason",
                ].map((h, i) => (
                  <th
                    key={h}
                    className={cn(
                      "eyebrow sticky top-0 z-10 bg-card px-3 py-2.5 text-left",
                      i === 4 && "text-right",
                    )}
                  >
                    {h}
                    {h === "Recency priority" && (
                      <span className="ml-1 inline-flex align-middle">
                        <Tip text={meta.labels.ActionsView_113} />
                      </span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((a: WorkRowApi) => {
                const p = usdMode ? a.rank_usd : a.rank_raw;
                const inCap = p <= CAP;
                return (
                  <tr
                    key={a.pid}
                    tabIndex={0}
                    aria-label={`${a.pid}, ${a.action}: ${a.reason}`}
                    onClick={() => open(a.pid)}
                    onKeyDown={(e) =>
                      (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open(a.pid))
                    }
                    className={cn(
                      "cursor-pointer border-b border-border/70 hover:bg-accent focus-visible:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                      inCap && "bg-gold-soft/70",
                      a.pid === s.selected && "outline outline-2 -outline-offset-2 outline-gold",
                    )}
                  >
                    <td className="px-3 py-2.5 tnum">
                      {p}
                      {inCap && a.rank_raw !== a.rank_usd && (
                        <div className="text-[11px] font-medium text-gold-ink">
                          {a.rank_raw}
                          {meta.labels.ActionsView_22}
                          {a.rank_usd}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-medium tnum">
                      {a.pid}
                      <div className="text-[12px] font-normal text-muted-foreground">
                        {a.segment} {meta.labels.ActionsView_23} {a.branch}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <ActionTag a={a.action as (typeof ACTION_KINDS)[number]} />
                      <div className="mt-1">
                        <ExperimentalTag labels={a.experimental} />
                      </div>
                    </td>
                    <td className="px-3 py-2.5">{a.risk_band}</td>
                    <td className="px-3 py-2.5 text-right tnum">{a.recency}</td>
                    <td className="px-3 py-2.5 tnum">
                      {a.med_gap !== null ? (
                        `${a.med_gap.toFixed(0)} d`
                      ) : (
                        <span className="text-muted-foreground">{meta.labels.ActionsView_25}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">{a.tier_segment ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      <EvidenceTag e={a.evidence} />
                    </td>
                    <td className="max-w-[300px] px-3 py-2.5">
                      <span className="block min-w-[200px] whitespace-normal text-muted-foreground">
                        {a.reason}
                      </span>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {a.suggested_product && (
                          <span className="inline-flex rounded bg-accent px-1.5 py-px text-[11px] font-medium text-primary">
                            Suggested: {a.suggested_product}
                          </span>
                        )}
                        {a.early_warning && <EarlyWarningBadge />}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-muted-foreground">
                    {isLoading
                      ? "Loading worklist…"
                      : isError
                        ? "The worklist API is unavailable."
                        : meta.labels.ActionsView_26}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="px-5 pb-3">
          <Pager
            page={s.actionPage}
            pages={pages}
            onChange={(p) => set({ actionPage: p })}
            label={`Rows ${total ? s.actionPage * size + 1 : 0}–${s.actionPage * size + rows.length} of ${fmt(total)}`}
          />
        </div>
      </section>
    </>
  );
}

function DecisionLog() {
  const { s, open } = useSignal();
  const { data, isLoading } = useDecisions({ dataset: s.dataset, asOf: s.asOf }, { limit: 1000 });
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const rows = (data?.decisions ?? []).filter(
    (d) => (kind === "all" || d.decision === kind) && (!q || d.pid.includes(q.toUpperCase())),
  );
  return (
    <Panel
      title="Decision log"
      sub="Every staff decision recorded through the API. No customer is contacted."
      right={
        <a
          href="/api/v1/decisions/export.csv"
          download
          className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Download className="size-4" />
          Export CSV
        </a>
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1">
          <span className="eyebrow">Decision</span>
          <select
            className={selectCls}
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            aria-label="Decision"
          >
            <option value="all">All</option>
            <option value="approve">Approve</option>
            <option value="reject">Reject</option>
            <option value="defer">Defer</option>
            <option value="propose">Sell proposal</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="eyebrow">Customer</span>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value.replace(/[^Cc0-9-]/g, "").slice(0, 7))}
            placeholder="Search ID"
            aria-label="Search decisions by pseudonym"
            className="h-9 w-40 rounded-md border border-input bg-card px-2.5 text-[14px]"
          />
        </label>
        <span className="text-[13px] text-muted-foreground">
          {fmt(rows.length)} of {fmt(data?.decisions.length ?? 0)} decisions
        </span>
      </div>
      {rows.length ? (
        <table className="w-full text-[14px]">
          <thead>
            <tr className="border-b border-border text-left">
              {[
                "Time (UTC)",
                "Customer",
                "Action shown",
                "Decision",
                "Reason",
                "Staff",
                "Status",
                "Rule",
              ].map((h) => (
                <th key={h} className="eyebrow py-2 pr-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id} className="border-b border-border/70 last:border-0">
                <td className="py-2 pr-3 tnum text-muted-foreground">
                  {d.ts.replace("T", " ").slice(0, 19)}
                </td>
                <td className="py-2 pr-3 font-medium tnum">
                  <Button
                    variant="unstyled"
                    size="unstyled"
                    className="hover:underline"
                    onClick={() => open(d.pid)}
                  >
                    {d.pid}
                  </Button>
                </td>
                <td className="py-2 pr-3">{d.action_shown}</td>
                <td className="py-2 pr-3 capitalize">{d.decision}</td>
                <td className="py-2 pr-3 text-muted-foreground">{d.reason || "—"}</td>
                <td className="py-2 pr-3">
                  {d.display_name} <span className="text-muted-foreground">({d.role})</span>
                </td>
                <td className="py-2 pr-3 text-[13px]">
                  {d.status === "final"
                    ? "Final"
                    : d.status === "pending_approval"
                      ? "Pending approval"
                      : `${d.status === "approved" ? "Approved" : "Rejected"} by ${d.reviewed_name ?? "supervisor"}`}
                </td>
                <td className="py-2 pr-3 font-mono text-[12px]">{d.rule_id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="rounded-lg border border-dashed border-border py-8 text-center text-[14px] text-muted-foreground">
          {isLoading
            ? "Loading…"
            : "No decisions recorded yet for this dataset. Open a worklist row to approve, reject, defer or propose."}
        </div>
      )}
    </Panel>
  );
}

export function ActionsView() {
  const { s, set } = useSignal();
  const role = useMe().data?.user.role;
  return (
    <div className="space-y-6">
      <PageHead
        num={meta.labels.ActionsView_2}
        title={meta.labels.ActionsView_3}
        sub={meta.labels.ActionsView_4}
      />
      <DemoBanner />
      <DemoPath />
      <div
        role="tablist"
        aria-label="Next actions views"
        className="flex gap-6 border-b border-border"
      >
        {(
          [
            ["worklist", "Worklist"],
            ["plan", "Weekly plan"],
            ["winback", "Win-back"],
            ["pilot", "Pilot"],
            ["sandbox", "Threshold sandbox"],
            ["log", "Decision log"],
          ] as const
        )
          .filter(([v]) => v !== "sandbox" || role === "supervisor")
          .map(([v, l]) => (
            <Button
              key={v}
              variant="unstyled"
              size="unstyled"
              role="tab"
              aria-selected={s.actionsView === v}
              onClick={() => set({ actionsView: v })}
              className={cn(
                "-mb-px border-b-2 py-2 text-[14px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                s.actionsView === v
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {l}
            </Button>
          ))}
      </div>
      {s.actionsView === "worklist" ? (
        <>
          <AiOnly>
            <AskSignal />
          </AiOnly>
          <Worklist />
        </>
      ) : s.actionsView === "plan" ? (
        <WeeklyPlan />
      ) : s.actionsView === "sandbox" ? (
        <SandboxView />
      ) : s.actionsView === "pilot" ? (
        <PilotView />
      ) : s.actionsView === "winback" ? (
        <WinbackView />
      ) : (
        <DecisionLog />
      )}
    </div>
  );
}
