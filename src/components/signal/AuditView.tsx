import { Button } from "@/components/ui/button";
import { useState } from "react";
import { Slider } from "@/components/ui/slider";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Search,
  ArrowUp,
  ArrowDown,
  Minus,
} from "lucide-react";
import { useSignal } from "@/lib/signal/store";
import {
  DEFAULT_DATASET,
  meta,
  fmt,
  fmtIso,
  membershipCaption,
  SLOPE_MOVERS,
  type AuditApi,
  type AuditRow,
} from "@/lib/signal/data";
import { useAudit } from "@/lib/signal/api-client";
import { CcyChip, SourceNote, Kpi, KpiStrip, PageHead, Pager, Panel, Tip } from "./bits";
import { cn } from "@/lib/utils";

const CCY_STYLE: Record<string, string> = {
  USD: "bg-chart-1",
  EUR: "bg-chart-2",
  GBP: "bg-chart-3 hatch",
  ZAR: "bg-chart-4",
  ZWG: "bg-chart-5 hatch",
};

function Move({ d }: { d: number }) {
  if (d === 0)
    return (
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <Minus className="size-3.5" />
        {meta.labels.AuditView_1}
        {meta.labels.AuditView_101}
      </span>
    );
  return d > 0 ? (
    <span className="inline-flex items-center gap-1 text-success tnum">
      <ArrowUp className="size-3.5" />
      {d}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-destructive tnum">
      <ArrowDown className="size-3.5" />
      {-d}
    </span>
  );
}

function Slope({ k, movers }: { k: number; movers: AuditRow[] }) {
  const { s, open, set } = useSignal();
  const [hover, setHover] = useState<string | null>(null);
  const items = movers;
  const left = [...items].sort((a, b) => a.raw_rank - b.raw_rank),
    right = [...items].sort((a, b) => a.usd_rank - b.usd_rank);
  const W = 640,
    row = 30,
    top = 34,
    H = top + items.length * row + 10,
    lx = 170,
    rx = W - 170;
  const y = (list: AuditRow[], c: AuditRow) => top + list.indexOf(c) * row + row / 2;
  const hl = hover ?? s.selected;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full"
      role="img"
      aria-label={meta.labels.AuditView_2}
    >
      <text
        x={lx}
        y={16}
        textAnchor="end"
        className="fill-muted-foreground text-[11px] font-semibold tracking-wider"
      >
        {meta.labels.AuditView_3}
        {meta.labels.AuditView_102}
      </text>
      <text
        x={rx}
        y={16}
        className="fill-muted-foreground text-[11px] font-semibold tracking-wider"
      >
        {meta.labels.AuditView_4}
        {meta.labels.AuditView_103}
      </text>
      {items.map((c) => {
        const sel = c.pid === hl,
          inK = c.usd_rank <= k,
          wasK = c.raw_rank <= k;
        const stroke = sel
          ? "var(--gold)"
          : inK && !wasK
            ? "var(--chart-2)"
            : !inK && wasK
              ? "var(--line-muted)"
              : "var(--navy)";
        return (
          <g
            key={c.pid}
            className="cursor-pointer"
            onMouseEnter={() => setHover(c.pid)}
            onMouseLeave={() => setHover(null)}
            onClick={() => {
              set({ selected: c.pid });
              open(c.pid);
            }}
          >
            <title>{`${c.pid}: rank ${c.raw_rank} → ${c.usd_rank} (${c.currency})`}</title>
            <line
              x1={lx + 8}
              x2={rx - 8}
              y1={y(left, c)}
              y2={y(right, c)}
              stroke={stroke}
              strokeWidth={sel ? 3 : 1.5}
              opacity={hl && !sel ? 0.55 : 1}
            />
            <circle cx={lx + 8} cy={y(left, c)} r={4} fill={stroke} />
            <circle cx={rx - 8} cy={y(right, c)} r={4} fill={stroke} />
            <text
              x={lx - 4}
              y={y(left, c) + 4}
              textAnchor="end"
              className={cn(
                "text-[13px] tnum",
                sel ? "fill-gold-ink font-semibold" : "fill-foreground",
              )}
            >
              {c.pid}
              {meta.labels.AuditView_104}
              <tspan className="fill-muted-foreground">
                {meta.labels.AuditView_5}
                {c.raw_rank}
              </tspan>
            </text>
            <text
              x={rx + 4}
              y={y(right, c) + 4}
              className={cn(
                "text-[13px] tnum",
                sel ? "fill-gold-ink font-semibold" : "fill-foreground",
              )}
            >
              <tspan className="fill-muted-foreground">
                {meta.labels.AuditView_6}
                {c.usd_rank}
              </tspan>
              {meta.labels.AuditView_105}
              {c.pid} <tspan className="fill-muted-foreground text-[11px]">{c.currency}</tspan>
            </text>
            <rect
              x={0}
              width={W}
              y={Math.min(y(left, c), y(right, c)) - 6}
              height={12}
              fill="transparent"
            />
          </g>
        );
      })}
    </svg>
  );
}

function Mix({ label, mix }: { label: string; mix: { ccy: string; n: number; pct: number }[] }) {
  return (
    <div>
      <div className="eyebrow mb-2">{label}</div>
      <div className="flex h-7 overflow-hidden rounded-md border border-border">
        {mix
          .filter((m) => m.pct > 0)
          .map((m) => (
            <div
              key={m.ccy}
              className={CCY_STYLE[m.ccy]}
              style={{ width: `${m.pct}%` }}
              title={`${m.ccy} ${m.n} (${m.pct.toFixed(0)}%)`}
            />
          ))}
      </div>
      <div className="mt-2 grid grid-cols-5 gap-1 text-[12px] tnum">
        {mix.map((m) => (
          <div key={m.ccy}>
            <span className="font-semibold text-foreground">{m.ccy}</span>
            {meta.labels.AuditView_106}
            <span className="text-muted-foreground">
              {m.pct.toFixed(0)}
              {meta.labels.AuditView_7}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function RankTable({
  title,
  sub,
  list,
  mode,
  other,
  search,
}: {
  title: string;
  sub: string;
  list: AuditRow[];
  mode: "raw" | "usd";
  other: Set<string>;
  search: string;
}) {
  const { s, set, open } = useSignal();
  const filtered = search
    ? list.filter((c) => c.pid.toLowerCase().includes(search.toLowerCase()))
    : list;
  const pages = Math.ceil(filtered.length / meta.auditPageSize);
  const page = Math.min(s.auditPage, Math.max(0, pages - 1));
  const rows = filtered.slice(
    page * meta.auditPageSize,
    page * meta.auditPageSize + meta.auditPageSize,
  );
  return (
    <Panel title={title} sub={sub} className="min-w-0">
      <table className="w-full text-[14px]">
        <thead>
          <tr className="border-b border-border text-left">
            <th className="eyebrow py-2 w-14">{meta.labels.AuditView_8}</th>
            <th className="eyebrow py-2">{meta.labels.AuditView_9}</th>
            <th className="eyebrow py-2 text-right">
              {mode === "raw" ? meta.labels.AuditView_107 : meta.labels.AuditView_108}
            </th>
            <th className="eyebrow py-2 text-right w-20">
              {mode === "raw" ? meta.labels.AuditView_109 : meta.labels.AuditView_110}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const sel = c.pid === s.selected;
            return (
              <tr
                key={c.pid}
                onClick={() => open(c.pid)}
                className={cn(
                  "cursor-pointer border-b border-border/70 last:border-0 hover:bg-accent",
                  sel && "bg-gold-soft",
                )}
              >
                <td className="py-2 tnum text-muted-foreground">
                  {mode === "raw" ? c.raw_rank : c.usd_rank}
                </td>
                <td className="py-2">
                  <Button
                    variant="unstyled"
                    size="unstyled"
                    className={cn("font-medium tnum hover:underline", sel && "text-gold-ink")}
                    onClick={(e) => {
                      e.stopPropagation();
                      set({ selected: c.pid });
                      open(c.pid);
                    }}
                  >
                    {c.pid}
                  </Button>
                  {other.has(c.pid) ? (
                    <span
                      className="ml-2 text-[11px] font-medium text-primary"
                      title={meta.labels.AuditView_10}
                    >
                      {meta.labels.AuditView_11}
                      {meta.labels.AuditView_111}
                    </span>
                  ) : (
                    <span className="ml-2 text-[11px] text-muted-foreground">
                      {mode === "raw" ? meta.labels.AuditView_112 : "enters"}
                    </span>
                  )}
                </td>
                <td className="py-2 text-right tnum">
                  {mode === "raw" ? (
                    <>
                      {fmt(c.native_total, 2)} <CcyChip c={c.currency} />
                    </>
                  ) : (
                    <>
                      {meta.labels.AuditView_12}
                      {fmt(c.usd_total, 2)} <CcyChip c={c.currency} />
                    </>
                  )}
                </td>
                <td className="py-2 text-right">
                  {mode === "raw" ? (
                    <span className="tnum">
                      {meta.labels.AuditView_13}
                      {fmt(c.usd_rank)}
                    </span>
                  ) : (
                    <Move d={c.raw_rank - c.usd_rank} />
                  )}
                </td>
              </tr>
            );
          })}
          {!rows.length && (
            <tr>
              <td colSpan={4} className="py-6 text-center text-muted-foreground">
                {meta.labels.AuditView_14}
                {meta.labels.AuditView_113}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <Pager
        page={page}
        pages={pages}
        onChange={(p) => set({ auditPage: p })}
        label={
          <>
            {meta.labels.AuditView_15} {rows.length} {meta.labels.AuditView_16} {filtered.length}
            {meta.labels.AuditView_114}
            {meta.labels.AuditView_17}
            {meta.labels.AuditView_115}
          </>
        }
      />
    </Panel>
  );
}

export function AuditView() {
  const { s, set } = useSignal();
  const { data: a, isError } = useAudit({ dataset: s.dataset, asOf: s.asOf }, s.k);
  if (!a || !a.enabled)
    return (
      <div className="space-y-6">
        <PageHead
          num={meta.labels.AuditView_18}
          title={meta.labels.AuditView_19}
          sub={meta.labels.AuditView_20}
        />
        <p className="rounded-lg bg-muted px-4 py-6 text-center text-[14px] text-muted-foreground">
          {isError
            ? "The audit API is unavailable."
            : a
              ? `Currency audit unavailable: ${a.reason}`
              : "Loading…"}
        </p>
      </div>
    );
  return <AuditBody a={a} />;
}

function AuditBody({ a }: { a: AuditApi }) {
  const { s, set } = useSignal();
  const t = {
    common: a.topk.common,
    replaced: a.topk.replaced,
    replacedPct: a.topk.replaced_pct,
    rawMix: a.topk.raw_mix,
    usdMix: a.topk.usd_mix,
    raw: a.raw,
    usd: a.usd,
    rawSet: new Set(a.raw.map((r) => r.pid)),
    usdSet: new Set(a.usd.map((r) => r.pid)),
  };
  const period =
    s.dataset === DEFAULT_DATASET
      ? meta.period
      : `Audit window ${fmtIso(a.window[0])} – ${fmtIso(a.window[1])}`;
  const setK = (k: number) => set({ k, auditPage: 0 });
  const checks = a.checks;
  const Icon = { pass: CheckCircle2, warn: AlertTriangle, fail: XCircle } as const;
  const tone = { pass: "text-success", warn: "text-warning", fail: "text-destructive" } as const;
  return (
    <div className="space-y-6">
      <PageHead
        num={meta.labels.AuditView_18}
        title={meta.labels.AuditView_19}
        sub={meta.labels.AuditView_20}
      />
      <KpiStrip
        footer={
          <div className="flex justify-between">
            <SourceNote />
            <span className="text-[12px] text-muted-foreground">{period}</span>
          </div>
        }
      >
        <Kpi
          label={meta.labels.AuditView_21}
          value={fmt(a.customers)}
          note={meta.labels.AuditView_22}
        />
        <Kpi
          label={`Common in top ${s.k}`}
          value={fmt(t.common)}
          note={`of ${s.k} in both lists`}
          tip="Customers who appear in the top-K list under both the unadjusted and USD-equivalent ranking."
        />
        <Kpi
          label={meta.labels.AuditView_23}
          value={`${t.replacedPct.toFixed(0)}%`}
          note={`${t.replaced} customers swapped`}
          tip="Share of the unadjusted top-K list that is replaced after USD conversion."
        />
        <Kpi
          label={meta.labels.AuditView_24}
          value={a.exceptions}
          note={meta.labels.AuditView_25}
        />
      </KpiStrip>
      <p className="text-[13px] text-muted-foreground">
        {membershipCaption(s.k, t.replaced, t.replacedPct)}
      </p>

      <section className="panel flex flex-wrap items-center gap-6 px-6 py-4">
        <div className="min-w-[180px]">
          <div className="eyebrow flex items-center gap-1.5">
            {meta.labels.AuditView_26}
            {meta.labels.AuditView_116}
            <Tip text={meta.labels.AuditView_117} />
          </div>
          <div className="text-[22px] font-semibold text-primary tnum">{s.k}</div>
        </div>
        <Slider
          aria-label={meta.labels.AuditView_27}
          min={0}
          max={meta.auditK.length - 1}
          step={1}
          value={[meta.auditK.indexOf(s.k)]}
          onValueChange={([v]) => setK(meta.auditK[v ?? 0] ?? meta.initial.k)}
          className="flex-1 min-w-[240px]"
        />
        <div className="flex gap-1.5">
          {meta.auditK.map((k) => (
            <Button
              variant="unstyled"
              size="unstyled"
              key={k}
              onClick={() => setK(k)}
              className={cn(
                "rounded-md border px-3 py-1.5 text-[13px] font-medium tnum",
                s.k === k
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border hover:bg-accent",
              )}
            >
              {k}
            </Button>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-3 gap-6">
        <Panel
          className="col-span-2"
          title={meta.labels.AuditView_28}
          sub={`The ${SLOPE_MOVERS} customers with the largest rank change among the union of both top-${s.k} lists. Click a line to open evidence.`}
          right={
            <div className="flex gap-4 text-[12px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <i className="h-0.5 w-4 bg-chart-2" />
                {meta.labels.AuditView_29}
                {meta.labels.AuditView_118}
              </span>
              <span className="flex items-center gap-1.5">
                <i className="h-0.5 w-4 bg-line-muted" />
                {meta.labels.AuditView_30}
                {meta.labels.AuditView_119}
              </span>
              <span className="flex items-center gap-1.5">
                <i className="h-0.5 w-4 bg-navy" />
                {meta.labels.AuditView_31}
                {meta.labels.AuditView_120}
              </span>
              <span className="flex items-center gap-1.5">
                <i className="h-0.5 w-4 bg-gold" />
                {meta.labels.AuditView_32}
                {meta.labels.AuditView_121}
              </span>
            </div>
          }
        >
          <Slope k={s.k} movers={a.movers} />
        </Panel>
        <Panel title={meta.labels.AuditView_33} sub={`Primary currency of the top ${s.k}`}>
          <div className="space-y-6">
            <Mix label={meta.labels.AuditView_34} mix={t.rawMix} />
            <Mix label={meta.labels.AuditView_35} mix={t.usdMix} />
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              {meta.labels.AuditView_37}
              {meta.labels.AuditView_122}
            </p>
            <SourceNote />
          </div>
        </Panel>
      </div>

      <div className="flex items-center gap-3">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <input
            aria-label={meta.labels.AuditView_38}
            value={s.auditSearch}
            onChange={(e) => set({ auditSearch: e.target.value, auditPage: 0 })}
            placeholder={meta.labels.AuditView_39}
            className="h-9 w-72 rounded-md border border-input bg-card pl-8 pr-3 text-[14px]"
          />
        </div>
        <span className="text-[13px] text-muted-foreground">{meta.labels.AuditView_40} </span>
      </div>
      <div className="grid grid-cols-2 gap-6">
        <RankTable
          title={meta.labels.AuditView_41}
          sub={meta.labels.AuditView_42}
          list={t.raw}
          mode="raw"
          other={t.usdSet}
          search={s.auditSearch}
        />
        <RankTable
          title={meta.labels.AuditView_43}
          sub={meta.labels.AuditView_44}
          list={t.usd}
          mode="usd"
          other={t.rawSet}
          search={s.auditSearch}
        />
      </div>
      <p className="text-[13px] text-muted-foreground border-t border-border pt-3">
        {meta.labels.AuditView_45} {period}
        {meta.labels.AuditView_46} <b className="text-foreground">{meta.labels.AuditView_47}</b>
        {meta.labels.AuditView_123}
        {a.tie_break}
        {meta.labels.AuditView_124}
      </p>

      <Panel title={meta.labels.AuditView_49}>
        <div className="mb-4 rounded-lg bg-muted p-4 text-[14px]">{meta.conversion}</div>
        <Accordion type="single" collapsible defaultValue="dq">
          <AccordionItem value="dq">
            <AccordionTrigger className="text-[14px]">{meta.labels.AuditView_50} </AccordionTrigger>
            <AccordionContent>
              <table className="w-full text-[14px]">
                <thead>
                  <tr className="border-b border-border text-left">
                    <th className="eyebrow py-2">{meta.labels.AuditView_51}</th>
                    <th className="eyebrow py-2">{meta.labels.AuditView_52}</th>
                    <th className="eyebrow py-2 text-right">{meta.labels.AuditView_53}</th>
                    <th className="eyebrow py-2 pl-6">{meta.labels.AuditView_54}</th>
                  </tr>
                </thead>
                <tbody>
                  {checks.map((c) => {
                    const I = Icon[c.status as keyof typeof Icon];
                    return (
                      <tr key={c.check} className="border-b border-border/70 last:border-0">
                        <td className="py-2.5">{c.check}</td>
                        <td className="py-2.5 text-muted-foreground">{c.result}</td>
                        <td className="py-2.5 text-right tnum">{c.rows}</td>
                        <td
                          className={cn(
                            "py-2.5 pl-6 font-medium",
                            tone[c.status as keyof typeof tone],
                          )}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <I className="size-4" />
                            {c.status === "pass"
                              ? meta.labels.AuditView_125
                              : c.status === "warn"
                                ? meta.labels.AuditView_126
                                : meta.labels.AuditView_127}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="mt-4 rounded-lg bg-muted p-4 text-[13px]">{a.quality_note}</div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </Panel>
    </div>
  );
}
