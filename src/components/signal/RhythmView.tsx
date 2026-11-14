import { Button } from "@/components/ui/button";
import { useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
  Legend,
  ReferenceLine,
} from "recharts";
import { AlertCircle, Download, ChevronDown } from "lucide-react";
import { useSignal } from "@/lib/signal/store";
import {
  BY_ID,
  CUSTOMERS,
  PERIODS,
  downloadCsv,
  fmtDay,
  fmtEnd,
  fmtPct,
  fmt,
  rhythmAt,
  ABSTAIN_ID,
  FEATURED_ID,
  meta,
  evaluation,
} from "@/lib/signal/data";
import {
  EvidenceTag,
  Illustrative,
  Kpi,
  KpiStrip,
  PageHead,
  Panel,
  Seg,
  Tip,
  selectCls,
} from "./bits";
import { cn } from "@/lib/utils";
function Timeline({
  id,
  score,
  end,
  complete,
}: {
  id: string;
  score: number;
  end: number;
  complete: boolean;
}) {
  const c = BY_ID.get(id);
  if (!c) return null;
  const rh = rhythmAt(c, score),
    lo = score - evaluation.timeline.beforeDays,
    hi = score + evaluation.timeline.afterDays;
  const W = 900,
    H = 150,
    px = 30,
    x = (d: number) => px + ((d - lo) / (hi - lo)) * (W - 2 * px);
  const expected = rh.last !== null && rh.median ? rh.last + rh.median : null;
  const band = expected !== null && rh.iqr !== null ? [expected - rh.iqr, expected + rh.iqr] : null;
  const after = complete
    ? c.txns.filter((t) => t.day > score && t.day <= end).map((t) => t.day)
    : [];
  const ticks = Array.from({ length: evaluation.timeline.ticks }, (_, i) =>
    Math.round(lo + ((hi - lo) * i) / (evaluation.timeline.ticks - 1)),
  );
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full"
      role="img"
      aria-label={`Activity timeline for ${id}`}
    >
      {band && (
        <rect
          x={x(band[0] ?? lo)}
          width={Math.max(2, x(band[1] ?? lo) - x(band[0] ?? lo))}
          y={30}
          height={60}
          fill="var(--chart-5)"
          opacity={0.7}
        />
      )}
      {rh.last !== null && (
        <rect
          x={x(rh.last)}
          width={x(score) - x(rh.last)}
          y={52}
          height={16}
          fill="var(--gold-soft)"
          stroke="var(--gold)"
          rx={3}
        />
      )}
      <line x1={px} x2={W - px} y1={60} y2={60} stroke="var(--border)" strokeWidth={2} />
      {rh.events.map((d) => (
        <circle key={d} cx={x(d)} cy={60} r={5} fill="var(--navy)" />
      ))}
      {after.map((d) => (
        <circle key={`a${d}`} cx={x(d)} cy={60} r={4} fill="var(--card)" stroke="var(--chart-3)" />
      ))}
      {expected !== null && (
        <g>
          <line
            x1={x(expected)}
            x2={x(expected)}
            y1={22}
            y2={98}
            stroke="var(--primary)"
            strokeDasharray="4 4"
          />
          <text
            x={x(expected)}
            y={16}
            textAnchor="middle"
            className="fill-primary text-[11px] font-semibold"
          >
            {meta.labels.RhythmView_1}
            {meta.labels.RhythmView_101}
          </text>
        </g>
      )}
      <line x1={x(score)} x2={x(score)} y1={22} y2={98} stroke="var(--foreground)" />
      <text
        x={x(score)}
        y={112}
        textAnchor="middle"
        className="fill-foreground text-[11px] font-semibold"
      >
        {meta.labels.RhythmView_2}
        {meta.labels.RhythmView_102}
      </text>
      {ticks.map((t, i) => (
        <text
          key={t}
          x={x(t)}
          y={138}
          textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"}
          className="fill-muted-foreground text-[11px] tnum"
        >
          {fmtDay(t)}
        </text>
      ))}
    </svg>
  );
}
export function RhythmView() {
  const { s, set, open } = useSignal();
  const [details, setDetails] = useState(false);
  const p = PERIODS.find((x) => x.key === s.period) ?? PERIODS[0];
  const c = BY_ID.get(s.selected);
  if (!p || !c) return null;
  const rh = rhythmAt(c, p.score),
    isTest = p.key === "test";
  const metricRows = evaluation.methods.map((m) => ({
    m,
    v: isTest
      ? (
          m.values as Record<
            string,
            { precision: number | null; ci: string | null; lift: number | null }
          >
        )[String(s.metricK)]
      : undefined,
  }));
  const exportCsv = () =>
    downloadCsv(`signal_metrics_${p.key}_k${s.metricK}.csv`, [
      [
        "period",
        "scoring_date",
        "outcome_end",
        "method",
        "evaluated",
        "k",
        "precision_at_k",
        meta.labels.RhythmView_103,
        "lift",
        meta.labels.RhythmView_104,
        "coverage",
      ],
      ...metricRows.map(({ m, v }) => [
        p.label,
        fmtDay(p.score),
        fmtEnd(p),
        m.label,
        p.eligible,
        s.metricK,
        v?.precision ?? "Unavailable",
        v?.ci ?? "Unavailable",
        v?.lift ?? "Unavailable",
        isTest ? m.auc : meta.labels.RhythmView_105,
        isTest ? m.coverage : meta.labels.RhythmView_106,
      ]),
    ]);
  return (
    <div className="space-y-6">
      <PageHead
        num={meta.labels.RhythmView_3}
        title={meta.labels.RhythmView_4}
        sub={meta.labels.RhythmView_5}
      />
      <section className="panel flex flex-wrap items-center gap-6 px-6 py-4">
        <div>
          <div className="eyebrow mb-1.5">{meta.labels.RhythmView_6}</div>
          <Seg
            label={meta.labels.RhythmView_7}
            value={s.period}
            onChange={(v) => set({ period: v })}
            options={PERIODS.map((x) => ({ v: x.key, l: x.label }))}
          />
        </div>
        <div className="grid grid-cols-3 gap-8 text-[14px]">
          <div>
            <div className="eyebrow">{meta.labels.RhythmView_8}</div>
            <div className="tnum font-medium">{fmtDay(p.score)}</div>
          </div>
          <div>
            <div className="eyebrow">{meta.labels.RhythmView_9}</div>
            <div className="tnum font-medium">
              {fmtDay(p.score - evaluation.timeline.beforeDays)} {meta.labels.RhythmView_10}
              {meta.labels.RhythmView_107}
              {fmtDay(p.score)}
            </div>
          </div>
          <div>
            <div className="eyebrow">{meta.labels.RhythmView_11}</div>
            <div className="tnum font-medium">{fmtEnd(p)}</div>
          </div>
        </div>
      </section>
      <KpiStrip footer={<Illustrative />}>
        <Kpi
          label={meta.labels.RhythmView_12}
          value={<span className="text-[22px]">{fmtDay(p.score)}</span>}
          note={p.label}
        />
        <Kpi
          label={meta.labels.RhythmView_13}
          value={<span className="text-[22px]">{fmtEnd(p)}</span>}
          note={p.complete ? meta.labels.RhythmView_108 : meta.labels.RhythmView_109}
        />
        <Kpi
          label={meta.labels.RhythmView_14}
          value={fmt(p.eligible)}
          note={meta.labels.RhythmView_15}
        />
        <Kpi
          label={meta.labels.RhythmView_16}
          value={fmtPct(p.prevalence)}
          note={meta.labels.RhythmView_17}
        />
      </KpiStrip>
      {isTest && <p className="text-[13px] text-muted-foreground">{evaluation.reactivation}</p>}
      <div className="flex items-start gap-3 rounded-lg border border-destructive bg-card px-4 py-3 text-[14px]">
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
        <span>{evaluation.gate}</span>
      </div>
      <Panel
        title={
          <span className="flex items-center gap-3">
            {meta.labels.RhythmView_18} <span className="tnum text-gold-ink">{c.id}</span>
          </span>
        }
        sub={`${c.segment} · ${c.branch} · activity shown up to the ${p.label.toLowerCase()} scoring date`}
        right={
          <div className="flex items-center gap-2">
            <label className="eyebrow" htmlFor="cust">
              {meta.labels.RhythmView_19}
              {meta.labels.RhythmView_110}
            </label>
            <select
              id="cust"
              className={selectCls}
              value={s.selected}
              onChange={(e) => set({ selected: e.target.value })}
            >
              {CUSTOMERS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.id}
                  {x.id === FEATURED_ID
                    ? meta.labels.RhythmView_111
                    : x.id === ABSTAIN_ID
                      ? meta.labels.RhythmView_112
                      : ""}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              className="shadow-none"
              onClick={() => set({ selected: ABSTAIN_ID })}
            >
              {meta.labels.RhythmView_20}
              {meta.labels.RhythmView_113}
            </Button>
            <Button variant="outline" className="shadow-none" onClick={() => open(c.id)}>
              {meta.labels.RhythmView_21}
              {meta.labels.RhythmView_114}
            </Button>
          </div>
        }
      >
        <Timeline id={c.id} score={p.score} end={p.end} complete={p.complete} />
        <div className="mt-2 flex flex-wrap gap-5 text-[12px] text-muted-foreground">
          {evaluation.legend.map((l, i) => (
            <span key={l} className="flex items-center gap-1.5">
              <i
                className={
                  [
                    "size-2.5 rounded-full bg-navy",
                    "size-2.5 rounded-full border border-chart-3",
                    "h-2.5 w-4 bg-chart-5",
                    "h-2.5 w-4 rounded-sm border border-gold bg-gold-soft",
                  ][i]
                }
              />
              {l}
            </span>
          ))}
        </div>
        <div className="mt-5 grid grid-cols-6 gap-4 border-t border-border pt-4">
          {[
            [meta.labels.RhythmView_115, rh.median === null ? "—" : `${rh.median} days`],
            [meta.labels.RhythmView_116, `${rh.recency} days`],
            [meta.labels.RhythmView_117, String(rh.count)],
            [meta.labels.RhythmView_118, `${rh.span} days`],
          ].map(([l, v]) => (
            <div key={l}>
              <div className="eyebrow">{l}</div>
              <div className="mt-1 text-[18px] font-semibold tnum">{v}</div>
            </div>
          ))}
          <div>
            <div className="eyebrow">{meta.labels.RhythmView_22}</div>
            <div className="mt-1.5">
              <EvidenceTag e={rh.evidence} />
            </div>
          </div>
          <div>
            <div className="eyebrow">{meta.labels.RhythmView_23}</div>
            <div className="mt-1.5">
              <span
                className={cn(
                  "inline-flex rounded-md px-2 py-0.5 text-[12px] font-medium",
                  rh.evidence === "Insufficient"
                    ? "bg-muted text-muted-foreground"
                    : "bg-danger-soft text-destructive",
                )}
              >
                {rh.evidence === "Insufficient" ? meta.labels.RhythmView_119 : rh.riskBand}
              </span>
            </div>
          </div>
        </div>
        {rh.evidence === "Insufficient" && (
          <p className="mt-3 text-[13px] text-muted-foreground">{meta.labels.RhythmView_24} </p>
        )}
        <p className="mt-3 text-[12px] text-muted-foreground">{meta.labels.RhythmView_25} </p>
      </Panel>
      <div className="grid grid-cols-3 gap-6">
        <Panel
          className="col-span-2"
          title={meta.labels.RhythmView_26}
          sub={meta.labels.RhythmView_27}
          right={<Tip text={meta.labels.RhythmView_120} />}
        >
          {isTest ? (
            <div className="h-[260px]">
              <ResponsiveContainer>
                <LineChart data={evaluation.curve} margin={{ left: 0, right: 24, top: 8 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis
                    dataKey="k"
                    type="number"
                    domain={[evaluation.curve[0]?.k ?? 0, evaluation.curve.at(-1)?.k ?? 0]}
                    ticks={evaluation.curve.map((r) => r.k)}
                    tickFormatter={(v) => fmt(v)}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                    height={36}
                  />
                  <YAxis
                    unit="%"
                    domain={[0, 100]}
                    tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                    width={44}
                  />
                  <RTooltip
                    formatter={(v: number) => `${v}%`}
                    labelFormatter={(k) => `K = ${fmt(Number(k))}`}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <ReferenceLine
                    y={(p.prevalence ?? 0) * 100}
                    stroke="var(--line-muted)"
                    strokeDasharray="3 3"
                    label={{
                      value: `Prevalence ${fmtPct(p.prevalence)}`,
                      fontSize: 11,
                      fill: "var(--muted-foreground)",
                      position: meta.labels.RhythmView_121,
                    }}
                  />
                  <Line
                    dataKey="recency"
                    name={meta.labels.RhythmView_122}
                    stroke="var(--navy)"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                  <Line
                    dataKey="model"
                    name={meta.labels.RhythmView_123}
                    stroke="var(--chart-3)"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={{ r: 3 }}
                  />
                  <Line
                    dataKey="usd"
                    name={meta.labels.RhythmView_124}
                    stroke="var(--chart-2)"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                  <Line
                    dataKey="raw"
                    name={meta.labels.RhythmView_125}
                    stroke="var(--line-muted)"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-[260px] items-center justify-center rounded-lg bg-muted text-[14px] text-muted-foreground">
              {meta.labels.RhythmView_28}
              {meta.labels.RhythmView_126}
            </div>
          )}
          <Button
            variant="link"
            className="mt-3 h-auto p-0"
            aria-expanded={details}
            onClick={() => setDetails(!details)}
          >
            <ChevronDown className={cn("size-4", details && "rotate-180")} />
            {meta.labels.RhythmView_29}
            {meta.labels.RhythmView_127}
          </Button>
          {details && (
            <div className="mt-4 border-t border-border pt-4 text-[13px] text-muted-foreground">
              {evaluation.footnote}
              <p className="mt-2">{evaluation.missingNote}</p>
            </div>
          )}
        </Panel>
        <Panel title={meta.labels.RhythmView_30} sub={`${fmt(p.eligible)} eligible customers`}>
          <div className="flex h-8 overflow-hidden rounded-md">
            {meta.evidence.map((k, i) => (
              <div
                key={k}
                className={["bg-navy", "bg-chart-3", "bg-chart-5 hatch"][i]}
                style={{ width: `${p.evidencePct[i]}%` }}
              />
            ))}
          </div>
          <div className="mt-3 space-y-2 text-[14px]">
            {meta.evidence.map((k, i) => (
              <div key={k} className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <i
                    className={cn(
                      "size-2.5 rounded-sm",
                      ["bg-navy", "bg-chart-3", "bg-chart-5"][i],
                    )}
                  />
                  {k}
                </span>
                <span className="tnum">
                  {fmt(p.evidence[k as keyof typeof p.evidence])}
                  {meta.labels.RhythmView_128}
                  <span className="text-muted-foreground">
                    {meta.labels.RhythmView_31}
                    {p.evidencePct[i]}
                    {meta.labels.RhythmView_32}
                  </span>
                </span>
              </div>
            ))}
          </div>
          <div className="mt-5 border-t border-border pt-4">
            <div className="eyebrow">{evaluation.abstentionLabel}</div>
            <div className="mt-1 text-[26px] font-semibold text-primary tnum">
              {p.abstention}
              {meta.labels.RhythmView_33}
            </div>
          </div>
          <Illustrative className="mt-3 block" />
        </Panel>
      </div>
      <Panel
        title={meta.labels.RhythmView_34}
        sub={meta.labels.RhythmView_35}
        right={
          <div className="flex items-center gap-3">
            <label className="eyebrow" htmlFor="mk">
              {meta.labels.RhythmView_36}
              {meta.labels.RhythmView_129}
            </label>
            <select
              id="mk"
              className={selectCls}
              value={s.metricK}
              onChange={(e) => set({ metricK: +e.target.value })}
            >
              {meta.metricK.map((k) => (
                <option key={k} value={k}>
                  {fmt(k)}
                </option>
              ))}
            </select>
            <Button variant="outline" className="shadow-none" onClick={exportCsv}>
              <Download className="size-4" />
              {meta.labels.RhythmView_37}
              {meta.labels.RhythmView_130}
            </Button>
          </div>
        }
      >
        <table className="w-full text-[14px]">
          <thead>
            <tr className="border-b border-border text-left">
              {[
                meta.labels.RhythmView_131,
                meta.labels.RhythmView_132,
                meta.labels.RhythmView_133,
                meta.labels.RhythmView_134,
                meta.labels.RhythmView_135,
                meta.labels.RhythmView_136,
                meta.labels.RhythmView_137,
              ].map((l, i) => (
                <th key={l} className={cn("eyebrow py-2", i > 0 && "text-right")}>
                  {l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {metricRows.map(({ m, v }) => (
              <tr key={m.key} className="border-b border-border/70 last:border-0">
                <td className="py-2.5 font-medium">{m.label}</td>
                <td className="py-2.5 text-right tnum">{fmt(p.eligible)}</td>
                <td className="py-2.5 text-right tnum">{fmt(s.metricK)}</td>
                <td className="py-2.5 text-right tnum">
                  {v?.precision === undefined || v.precision === null
                    ? meta.labels.RhythmView_138
                    : `${v.precision.toFixed(1)}%${v.ci ? ` (${v.ci})` : ""}`}
                </td>
                <td className="py-2.5 text-right tnum">
                  {v?.lift === undefined || v.lift === null
                    ? meta.labels.RhythmView_139
                    : v.lift.toFixed(2)}
                </td>
                <td className="py-2.5 text-right tnum">
                  {isTest ? m.auc.toFixed(3) : meta.labels.RhythmView_140}
                </td>
                <td className="py-2.5 text-right tnum">
                  {isTest ? `${m.coverage}%` : meta.labels.RhythmView_141}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-[13px] text-muted-foreground">{evaluation.footnote}</p>
        <Illustrative className="mt-3 block" />
      </Panel>
    </div>
  );
}
