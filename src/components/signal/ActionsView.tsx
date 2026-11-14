import { Button } from "@/components/ui/button";
import { useMemo } from "react";
import { Search, X, Download, ArrowUpDown } from "lucide-react";
import { useSignal, EMPTY_FILTERS } from "@/lib/signal/store";
import {
  ACTION_KINDS,
  BRANCHES,
  EVIDENCE_LEVELS,
  SEGMENTS,
  TIERS,
  TEST_SCORING_LABEL,
  WORK_BY_RAW,
  WORK_BY_USD,
  downloadCsv,
  meta,
  worklist,
  fmt,
  type WorkRow,
} from "@/lib/signal/data";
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

const CAP = meta.reviewCapacity;
export function ActionsView() {
  const { s, set, open, storageError } = useSignal();
  const f = s.filters;
  const setF = (p: Partial<typeof f>) => set({ filters: { ...f, ...p }, actionPage: 0 });
  // The toggle switches between the pipeline's rank_usd and rank_raw orderings.
  const usdMode = s.valueMode === "usd";
  const policy = usdMode ? WORK_BY_USD : WORK_BY_RAW;
  const rank = (a: WorkRow) => (usdMode ? a.rankUsd : a.rankRaw);
  const counts = worklist.counts;
  const rows = useMemo(() => {
    let r = policy.filter(
      (a) =>
        (f.action === "all" || a.action === f.action) &&
        (f.priority === "all" || a.riskBand === f.priority) &&
        (f.tier === "all" || a.tier === f.tier) &&
        (f.evidence === "all" || a.evidence === f.evidence) &&
        (f.branch === "all" || a.branch === f.branch) &&
        (f.segment === "all" || a.segment === f.segment) &&
        (!f.search || a.pid.toLowerCase().includes(f.search.toLowerCase())),
    );
    const k = s.sort.key;
    if (k !== "policy") {
      const val = (a: WorkRow): number | string =>
        k === "id"
          ? a.pid
          : k === "silent"
            ? a.recency
            : k === "gap"
              ? (a.medGap ?? -1)
              : k === "action"
                ? a.action
                : 0;
      r = [...r].sort((a, b) => {
        const x = val(a),
          y = val(b);
        return (x < y ? -1 : x > y ? 1 : 0) * s.sort.dir || rank(a) - rank(b);
      });
    }
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [policy, f, s.sort]);
  const pages = Math.ceil(rows.length / meta.actionPageSize);
  const page = Math.min(s.actionPage, Math.max(0, pages - 1));
  const view = rows.slice(
    page * meta.actionPageSize,
    page * meta.actionPageSize + meta.actionPageSize,
  );
  const Th = ({
    k,
    children,
    className,
  }: {
    k: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <th
      className={cn("eyebrow sticky top-0 z-10 bg-card py-2.5 px-3 text-left", className)}
      aria-sort={s.sort.key === k ? (s.sort.dir === 1 ? "ascending" : "descending") : "none"}
    >
      <Button
        variant="unstyled"
        size="unstyled"
        className="inline-flex items-center gap-1 uppercase hover:text-foreground"
        onClick={() =>
          set({ sort: { key: k, dir: s.sort.key === k ? (-s.sort.dir as 1 | -1) : 1 } })
        }
      >
        {children}
        <ArrowUpDown className="size-3" />
      </Button>
    </th>
  );
  const exportLog = () =>
    downloadCsv("signal_decision_log.csv", [
      ["timestamp", "customer", "decision", "action", "reason", "data"],
      ...s.decisions.map((d) => [d.ts, d.customer, d.decision, d.action, d.reason, meta.csvSource]),
    ]);
  const sel = (
    id: string,
    label: string,
    value: string,
    opts: string[],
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
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="space-y-6">
      <PageHead
        num={meta.labels.ActionsView_2}
        title={meta.labels.ActionsView_3}
        sub={meta.labels.ActionsView_4}
      />
      <div className="flex flex-wrap items-center gap-2">
        {ACTION_KINDS.map((k) => {
          const I = ACTION_ICON[k];
          const on = f.action === k;
          return (
            <Button
              variant="unstyled"
              size="unstyled"
              key={k}
              aria-pressed={on}
              onClick={() => setF({ action: on ? "all" : k })}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[14px] font-medium",
                on
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card hover:bg-accent",
              )}
            >
              <I className="size-4" />
              {k}
              <span className="tnum opacity-75">{fmt(counts[k])}</span>
            </Button>
          );
        })}
        <Tip text={worklist.investigateTip} />
        <span className="ml-2 text-[13px] text-muted-foreground">{meta.labels.ActionsView_5} </span>
      </div>
      <section className="panel flex flex-wrap items-end gap-4 px-5 py-4">
        {sel("fa", meta.labels.ActionsView_101, f.action, ACTION_KINDS, (v) =>
          setF({ action: v as typeof f.action }),
        )}
        {sel("fp", meta.labels.ActionsView_102, f.priority, meta.priorities, (v) =>
          setF({ priority: v }),
        )}
        {sel("ft", meta.labels.ActionsView_103, f.tier, TIERS, (v) => setF({ tier: v }))}
        {sel("fe", meta.labels.ActionsView_104, f.evidence, EVIDENCE_LEVELS, (v) =>
          setF({ evidence: v }),
        )}
        {sel("fb", meta.labels.ActionsView_105, f.branch, [...BRANCHES], (v) =>
          setF({ branch: v }),
        )}
        {sel("fs", meta.labels.ActionsView_106, f.segment, [...SEGMENTS], (v) =>
          setF({ segment: v }),
        )}
        <label className="flex flex-col gap-1">
          <span className="eyebrow">{meta.labels.ActionsView_6}</span>
          <span className="relative">
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <input
              value={f.search}
              onChange={(e) => setF({ search: e.target.value })}
              placeholder={meta.labels.ActionsView_7}
              className="h-9 w-40 rounded-md border border-input bg-card pl-8 pr-2 text-[14px]"
            />
          </span>
        </label>
        <Button
          variant="unstyled"
          size="unstyled"
          onClick={() =>
            set({ filters: EMPTY_FILTERS, sort: { key: "policy", dir: 1 }, actionPage: 0 })
          }
          className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium text-primary hover:bg-accent"
        >
          <X className="size-4" />
          {meta.labels.ActionsView_8}
          {meta.labels.ActionsView_107}
        </Button>
        <div className="ml-auto">
          <div className="eyebrow mb-1">{meta.labels.ActionsView_9}</div>
          <Seg
            label={meta.labels.ActionsView_10}
            value={s.valueMode}
            onChange={(v) => set({ valueMode: v, sort: { key: "policy", dir: 1 } })}
            options={[
              { v: "raw", l: meta.labels.ActionsView_108 },
              { v: "usd", l: meta.labels.ActionsView_109 },
            ]}
          />
          <div className="mt-1 text-[12px] text-muted-foreground">
            {meta.labels.ActionsView_11}
            {meta.labels.ActionsView_110}
          </div>
        </div>
      </section>

      <section className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3 text-[13px]">
          <span>
            {fmt(policy.length)} eligible customers scored at {TEST_SCORING_LABEL} ·{" "}
            {worklist.order.replace("{value}", usdMode ? "USD activity" : "raw native activity")}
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
                <Th k="policy" className="w-24">
                  {meta.labels.ActionsView_13}
                  {meta.labels.ActionsView_111}
                </Th>
                <Th k="id">{meta.labels.ActionsView_14}</Th>
                <Th k="action">{meta.labels.ActionsView_15}</Th>
                <th className="eyebrow sticky top-0 bg-card px-3 py-2.5 text-left">
                  <span className="inline-flex items-center gap-1">
                    {meta.labels.ActionsView_16}
                    {meta.labels.ActionsView_112}
                    <Tip text={meta.labels.ActionsView_113} />
                  </span>
                </th>
                <Th k="silent" className="text-right">
                  {meta.labels.ActionsView_17}
                  {meta.labels.ActionsView_114}
                </Th>
                <Th k="gap">{meta.labels.ActionsView_18}</Th>
                <th className="eyebrow sticky top-0 bg-card px-3 py-2.5 text-left">
                  {meta.labels.ActionsView_19}
                </th>
                <th className="eyebrow sticky top-0 bg-card px-3 py-2.5 text-left">
                  {meta.labels.ActionsView_20}
                </th>
                <th className="eyebrow sticky top-0 bg-card px-3 py-2.5 text-left">
                  {meta.labels.ActionsView_21}
                </th>
              </tr>
            </thead>
            <tbody>
              {view.map((a) => {
                const p = rank(a),
                  before = a.rankRaw,
                  after = a.rankUsd;
                const inCap = p <= CAP,
                  moved = before !== after;
                return (
                  <tr
                    key={a.pid}
                    tabIndex={0}
                    onClick={() => open(a.pid)}
                    onKeyDown={(e) => e.key === "Enter" && open(a.pid)}
                    className={cn(
                      "cursor-pointer border-b border-border/70 hover:bg-accent focus-visible:bg-accent",
                      inCap && "bg-gold-soft/70",
                      a.pid === s.selected && "outline outline-2 -outline-offset-2 outline-gold",
                    )}
                  >
                    <td className="px-3 py-2.5 tnum">
                      {p}
                      {inCap && moved && (
                        <div className="text-[11px] text-gold-ink font-medium">
                          {before}
                          {meta.labels.ActionsView_22}
                          {after}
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
                      <ActionTag a={a.action} />
                      {a.evidence === "Insufficient" && (
                        <div className="text-[12px] text-muted-foreground">
                          {meta.labels.ActionsView_24}
                          {meta.labels.ActionsView_115}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">{a.riskBand}</td>
                    <td className="px-3 py-2.5 text-right tnum">{a.recency}</td>
                    <td className="px-3 py-2.5 tnum">
                      {a.medGap !== null ? (
                        `${a.medGap.toFixed(0)} d`
                      ) : (
                        <span className="text-muted-foreground">{meta.labels.ActionsView_25}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">{a.tier}</td>
                    <td className="px-3 py-2.5">
                      <EvidenceTag e={a.evidence} />
                    </td>
                    <td className="max-w-[260px] px-3 py-2.5">
                      <span className="block min-w-[200px] whitespace-normal text-muted-foreground">
                        {a.reason}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {!view.length && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-muted-foreground">
                    {meta.labels.ActionsView_26}
                    {meta.labels.ActionsView_116}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="px-5 pb-3">
          <Pager
            page={page}
            pages={pages}
            onChange={(p) => set({ actionPage: p })}
            label={`Rows ${rows.length ? page * meta.actionPageSize + 1 : 0}–${page * meta.actionPageSize + view.length} of ${rows.length}`}
          />
        </div>
      </section>

      <Panel
        title={meta.labels.ActionsView_27}
        sub={meta.labels.ActionsView_28}
        right={
          <Button
            variant="unstyled"
            size="unstyled"
            disabled={!s.decisions.length}
            onClick={exportLog}
            className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent disabled:opacity-40"
          >
            <Download className="size-4" />
            {meta.labels.ActionsView_29}
            {meta.labels.ActionsView_117}
          </Button>
        }
      >
        {storageError && <p className="mb-3 text-[13px] text-destructive">{meta.storageWarning}</p>}
        {s.decisions.length ? (
          <table className="w-full text-[14px]">
            <thead>
              <tr className="border-b border-border text-left">
                {meta.logColumns.map((h) => (
                  <th key={h} className="eyebrow py-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.decisions.map((d, i) => (
                <tr key={i} className="border-b border-border/70 last:border-0">
                  <td className="py-2 tnum text-muted-foreground">{d.ts}</td>
                  <td className="py-2 font-medium tnum">
                    <Button
                      variant="unstyled"
                      size="unstyled"
                      className="hover:underline"
                      onClick={() => open(d.customer)}
                    >
                      {d.customer}
                    </Button>
                  </td>
                  <td className="py-2">{d.decision}</td>
                  <td className="py-2">
                    <ActionTag a={d.action} />
                  </td>
                  <td className="py-2 text-muted-foreground">{d.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="rounded-lg border border-dashed border-border py-8 text-center text-[14px] text-muted-foreground">
            {meta.labels.ActionsView_30}
            {meta.labels.ActionsView_118}
          </div>
        )}
      </Panel>
    </div>
  );
}
