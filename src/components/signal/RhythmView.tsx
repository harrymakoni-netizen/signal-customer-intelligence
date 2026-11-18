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
  downloadCsv,
  evaluationView,
  fmtDay,
  fmtPct,
  fmt,
  metricAt,
  rhythmOf,
  toTxns,
  ABSTAIN_ID,
  FEATURED_ID,
  meta,
  type EvaluationView,
  type Period,
  type Rhythm,
  type Txn,
} from "@/lib/signal/data";
import { useCustomer, useEvaluation, useSummary } from "@/lib/signal/api-client";
import {
  ValidationPanel,
  ValidationSummary,
  type Gate1,
  type ValidationV2,
  type WindowCell,
} from "./ValidationView";

// Timeline window: 274 days before the scoring date, 90 after (same for every dataset).
const TL = { beforeDays: 274, afterDays: 90, ticks: 6 };
import {
  EvidenceTag,
  SourceNote,
  Kpi,
  KpiStrip,
  PageHead,
  Panel,
  Seg,
  Tip,
  selectCls,
} from "./bits";
import { cn } from "@/lib/utils";

export function Timeline({
  id,
  p,
  rh,
  txns,
}: {
  id: string;
  p: Period;
  rh: Rhythm | null;
  txns: Txn[] | null;
}) {
  if (!txns)
    return (
      <div className="flex h-[150px] items-center justify-center rounded-lg bg-muted text-[14px] text-muted-foreground">
        {meta.noTransactions}
      </div>
    );
  const score = p.score,
    lo = score - TL.beforeDays,
    hi = score + TL.afterDays;
  const W = 900,
    H = 150,
    px = 30,
    x = (d: number) => px + ((d - lo) / (hi - lo)) * (W - 2 * px);
  // Qualifying events only. On the test date the exported after_test_cutoff flag marks the
  // hollow dots; other dates use the same rule (event later than the scoring date).
  const after = (t: Txn) => (p.key === "test" ? t.afterTestCutoff : t.day > score);
  const days = (pred: (t: Txn) => boolean) => [
    ...new Set(
      txns.filter((t) => t.qualifying && t.day >= lo && t.day <= hi && pred(t)).map((t) => t.day),
    ),
  ];
  const before = days((t) => !after(t)),
    observed = days(after);
  const scored = rh && rh.evidence !== "Insufficient" && rh.median !== null;
  const expected = scored ? rh.last + (rh.median ?? 0) : null;
  const band = expected !== null && rh?.iqr != null ? [expected - rh.iqr, expected + rh.iqr] : null;
  const ticks = Array.from({ length: TL.ticks }, (_, i) =>
    Math.round(lo + ((hi - lo) * i) / (TL.ticks - 1)),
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
          x={x(Math.max(lo, band[0] ?? lo))}
          width={Math.max(2, x(Math.min(hi, band[1] ?? lo)) - x(Math.max(lo, band[0] ?? lo)))}
          y={30}
          height={60}
          fill="var(--chart-5)"
          opacity={0.7}
        />
      )}
      {rh && rh.last >= lo && rh.last <= score && (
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
      {before.map((d) => (
        <circle key={d} cx={x(d)} cy={60} r={5} fill="var(--navy)" />
      ))}
      {observed.map((d) => (
        <circle
          key={`a${d}`}
          cx={x(d)}
          cy={60}
          r={4}
          fill="var(--card)"
          stroke="var(--chart-3)"
          strokeWidth={1.5}
        />
      ))}
      {expected !== null && expected <= hi && (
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

const ciText = (lo: number, hi: number) => `${(lo * 100).toFixed(1)}–${(hi * 100).toFixed(1)}`;

export function RhythmView() {
  const { s } = useSignal();
  const ev = useEvaluation({ dataset: s.dataset, asOf: s.asOf });
  if (!ev.data)
    return (
      <p className="rounded-lg bg-muted px-4 py-6 text-center text-[14px] text-muted-foreground">
        {ev.isError ? "The evaluation API is unavailable." : "Loading…"}
      </p>
    );
  const raw = ev.data as unknown as {
    validation_v2?: ValidationV2 | null;
    published_models?: { gate1?: Gate1 } | null;
    activity_windows?: { cells?: WindowCell[] } | null;
  };
  return (
    <RhythmBody
      evaluation={evaluationView(ev.data)}
      validation={raw.validation_v2 ?? null}
      gate1={raw.published_models?.gate1 ?? null}
      windows={raw.activity_windows?.cells ?? []}
    />
  );
}

function RhythmBody({
  evaluation,
  validation,
  gate1,
  windows,
}: {
  evaluation: EvaluationView;
  validation: ValidationV2 | null;
  gate1: Gate1 | null;
  windows: WindowCell[];
}) {
  const { s, set, open } = useSignal();
  const [details, setDetails] = useState(false);
  const [appendixOpen, setAppendixOpen] = useState(false);
  const PERIODS = evaluation.periods,
    METHODS = evaluation.methods,
    METRIC_K = evaluation.metricK;
  const p =
    PERIODS.find((x) => x.key === s.period) ??
    PERIODS.find((x) => x.cutoff === s.asOf) ??
    PERIODS[0];
  const summary = useSummary({ dataset: s.dataset, asOf: s.asOf });
  // query only once the selection belongs to this dataset (avoids a 404 right after a switch)
  const cust = useCustomer(
    { dataset: s.dataset, asOf: p?.cutoff ?? s.asOf },
    s.selectedDataset === s.dataset ? s.selected : "",
  );
  if (!p) return null;
  const c = cust.data ?? null;
  const info = c?.info ?? null;
  const isTest = p.key === "test";
  const rh = c ? rhythmOf(c.rhythm, c.decision, p.score, isTest) : null;
  const txns = toTxns(c?.timeline ?? null);
  const ids = summary.data?.display_customers ?? [];
  const options = ids.includes(s.selected) ? ids : [s.selected, ...ids];
  const metricRows = METHODS.map((m) => ({ m, v: isTest ? metricAt(m, s.metricK) : null }));
  const curve = METRIC_K.map((k) => {
    const pct = (key: string) => {
      const m = METHODS.find((x) => x.key === key);
      const v = m && metricAt(m, k);
      return v ? +(v.precision * 100).toFixed(1) : null;
    };
    return { k, recency: pct("recency"), model: pct("model"), usd: pct("usd"), raw: pct("raw") };
  });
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
        "ci95_low",
        "ci95_high",
        "lift_at_k",
        "pr_auc",
        "coverage",
      ],
      ...metricRows.map(({ m, v }) => [
        p.label,
        p.cutoff,
        p.windowEnd,
        m.ranking,
        isTest ? m.evaluated : "Unavailable",
        s.metricK,
        v?.precision ?? "Unavailable",
        v?.ciLow ?? "Unavailable",
        v?.ciHigh ?? "Unavailable",
        v?.lift ?? "Unavailable",
        isTest ? m.prAuc : "Unavailable",
        isTest ? m.coverage : "Unavailable",
      ]),
    ]);
  const evidencePct = (k: string) => (p.evidence[k as keyof typeof p.evidence] / p.eligible) * 100;
  return (
    <div className="space-y-6">
      <PageHead
        num={meta.labels.RhythmView_3}
        title={meta.labels.RhythmView_4}
        sub={meta.labels.RhythmView_5}
      />
      <p className="-mt-4 mb-2 text-[13px] text-muted-foreground" data-testid="outcome-definition">
        {meta.outcomeDefinition}
      </p>
      <ValidationSummary v={validation} gate1={gate1} windows={windows} />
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
        <div className="grid grid-cols-1 gap-4 text-[14px] sm:grid-cols-3 sm:gap-8">
          <div>
            <div className="eyebrow">{meta.labels.RhythmView_8}</div>
            <div className="tnum font-medium">{fmtDay(p.score)}</div>
          </div>
          <div>
            <div className="eyebrow">{meta.labels.RhythmView_9}</div>
            <div className="tnum font-medium">
              {fmtDay(p.score - 89)} {meta.labels.RhythmView_10} {fmtDay(p.score)}
            </div>
          </div>
          <div>
            <div className="eyebrow">{meta.labels.RhythmView_11}</div>
            <div className="tnum font-medium">{fmtDay(p.end)}</div>
          </div>
        </div>
      </section>
      <KpiStrip footer={<SourceNote />}>
        <Kpi
          label={meta.labels.RhythmView_14}
          value={fmt(p.eligible)}
          note={meta.labels.RhythmView_15}
        />
        <Kpi
          label={meta.labels.RhythmView_16}
          value={fmtPct(p.prevalence)}
          note={
            p.prevalence === null
              ? "Not supplied for this date"
              : "Evaluated cohort, no activity in next 90 days"
          }
        />
      </KpiStrip>
      {isTest && evaluation.reactivation && (
        <p className="text-[13px] text-muted-foreground">{evaluation.reactivation}</p>
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Panel
          className="min-w-0 lg:col-span-2"
          title={meta.labels.RhythmView_26}
          sub={meta.labels.RhythmView_27}
          right={<Tip text={meta.labels.RhythmView_120} />}
        >
          {isTest ? (
            // The chart sits in an absolutely positioned box: its size comes from the fixed-height parent and
            // can never feed back into the layout. Without this, Safari (iPad) can enter a resize loop with
            // ResponsiveContainer inside a grid and kill the tab.
            <div className="relative h-[260px] w-full min-w-0 overflow-hidden">
              <div className="absolute inset-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={200}>
                  <LineChart data={curve} margin={{ left: 0, right: 24, top: 8 }}>
                    <CartesianGrid stroke="var(--border)" vertical={false} />
                    <XAxis
                      dataKey="k"
                      type="number"
                      domain={[METRIC_K[0] ?? 0, METRIC_K.at(-1) ?? 0]}
                      ticks={METRIC_K}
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
                        position: "insideBottomRight",
                      }}
                    />
                    <Line
                      isAnimationActive={false}
                      dataKey="recency"
                      name={meta.labels.RhythmView_122}
                      stroke="var(--navy)"
                      strokeWidth={2.5}
                      dot={{ r: 3 }}
                    />
                    <Line
                      isAnimationActive={false}
                      dataKey="model"
                      name={meta.labels.RhythmView_123}
                      stroke="var(--chart-3)"
                      strokeWidth={2}
                      strokeDasharray="5 4"
                      dot={{ r: 3 }}
                    />
                    <Line
                      isAnimationActive={false}
                      dataKey="usd"
                      name={meta.labels.RhythmView_124}
                      stroke="var(--chart-2)"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      isAnimationActive={false}
                      dataKey="raw"
                      name={meta.labels.RhythmView_125}
                      stroke="var(--line-muted)"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            <div className="flex h-[260px] items-center justify-center rounded-lg bg-muted text-[14px] text-muted-foreground">
              {meta.labels.RhythmView_28}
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
          </Button>
          {details && (
            <div className="mt-4 border-t border-border pt-4 text-[13px] text-muted-foreground">
              {evaluation.footnote}
              <p className="mt-2">{evaluation.missingNote}</p>
              <div className="mt-4">
                <div className="eyebrow mb-2">
                  XGBoost calibration on the test date (deciles of predicted probability)
                </div>
                <table className="w-full text-[13px] tnum">
                  <thead>
                    <tr className="border-b border-border text-left">
                      <th className="eyebrow py-1.5">Decile</th>
                      <th className="eyebrow py-1.5 text-right">Mean predicted</th>
                      <th className="eyebrow py-1.5 text-right">Observed inactive</th>
                      <th className="eyebrow py-1.5 text-right">Customers</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evaluation.calibration.map((b) => (
                      <tr key={b.bin} className="border-b border-border/70 last:border-0">
                        <td className="py-1">{b.bin + 1}</td>
                        <td className="py-1 text-right">{(b.meanPred * 100).toFixed(2)}%</td>
                        <td className="py-1 text-right">{(b.observed * 100).toFixed(1)}%</td>
                        <td className="py-1 text-right">{fmt(b.n)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Panel>
        <Panel title={meta.labels.RhythmView_30} sub={`${fmt(p.eligible)} eligible customers`}>
          {evidencePct("Adequate") >= 100 ? (
            <p className="text-[14px]" data-testid="evidence-all-adequate">
              All {fmt(p.eligible)} eligible customers have <b>Adequate</b> evidence at this date,
              so nothing is held back as &lsquo;Insufficient evidence&rsquo; (abstention{" "}
              {(p.abstention * 100).toFixed(1)}%). Choose the Evidence demo period to see limited
              and insufficient evidence.
            </p>
          ) : (
            <>
              <div className="flex h-8 overflow-hidden rounded-md">
                {meta.evidence.map((k, i) => (
                  <div
                    key={k}
                    className={["bg-navy", "bg-chart-3", "bg-chart-5 hatch"][i]}
                    style={{ width: `${evidencePct(k)}%` }}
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
                      {fmt(p.evidence[k as keyof typeof p.evidence])}{" "}
                      <span className="text-muted-foreground">({evidencePct(k).toFixed(1)}%)</span>
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-5 border-t border-border pt-4">
                <div className="eyebrow">{evaluation.abstentionLabel}</div>
                <div className="mt-1 text-[26px] font-semibold text-primary tnum">
                  {(p.abstention * 100).toFixed(1)}%
                </div>
              </div>
            </>
          )}
          <SourceNote className="mt-3 block" />
        </Panel>
      </div>
      {isTest && (
        <p className="text-[13px] text-muted-foreground" data-testid="rhythm-takeaway">
          In plain words: among customers SIGNAL flags first, the share who really went quiet is
          shown for each review capacity; recency (days since last activity) is the primary ranking
          because it carried over to later dates. Value rankings find valuable customers, not
          lapsing ones.
        </p>
      )}
      <Panel
        title={meta.labels.RhythmView_34}
        sub={meta.labels.RhythmView_35}
        right={
          <div className="flex items-center gap-3">
            <label className="eyebrow" htmlFor="mk">
              {meta.labels.RhythmView_36}
            </label>
            <select
              id="mk"
              className={selectCls}
              value={s.metricK}
              onChange={(e) => set({ metricK: +e.target.value })}
            >
              {METRIC_K.map((k) => (
                <option key={k} value={k}>
                  {fmt(k)}
                </option>
              ))}
            </select>
            <Button variant="outline" className="shadow-none" onClick={exportCsv}>
              <Download className="size-4" />
              {meta.labels.RhythmView_37}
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
                <td className="py-2.5 text-right tnum">
                  {isTest ? fmt(m.evaluated) : meta.labels.RhythmView_138}
                </td>
                <td className="py-2.5 text-right tnum">{fmt(s.metricK)}</td>
                <td className="py-2.5 text-right tnum">
                  {v
                    ? `${(v.precision * 100).toFixed(1)}% (${ciText(v.ciLow, v.ciHigh)})`
                    : meta.labels.RhythmView_138}
                </td>
                <td className="py-2.5 text-right tnum">
                  {v ? v.lift.toFixed(2) : meta.labels.RhythmView_139}
                </td>
                <td className="py-2.5 text-right tnum">
                  {isTest ? m.prAuc.toFixed(3) : meta.labels.RhythmView_140}
                </td>
                <td className="py-2.5 text-right tnum">
                  {isTest ? `${(m.coverage * 100).toFixed(0)}%` : meta.labels.RhythmView_141}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-[13px] text-muted-foreground">{evaluation.footnote}</p>
        <SourceNote className="mt-3 block" />
      </Panel>
      <Panel
        title={
          <span className="flex items-center gap-3">
            {meta.labels.RhythmView_18} <span className="tnum text-gold-ink">{s.selected}</span>
          </span>
        }
        sub={
          info
            ? `${info.segment ?? "Segment not exported"} · ${info.branch ?? "Branch not exported"} · activity shown up to the ${p.label.toLowerCase()} scoring date`
            : "Customer not found in the exported outputs"
        }
        right={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <label className="eyebrow" htmlFor="cust">
              {meta.labels.RhythmView_19}
            </label>
            <select
              id="cust"
              className={selectCls}
              value={s.selected}
              onChange={(e) => set({ selected: e.target.value })}
            >
              {options.map((id) => (
                <option key={id} value={id}>
                  {id}
                  {id === FEATURED_ID
                    ? meta.labels.RhythmView_111
                    : id === ABSTAIN_ID
                      ? meta.labels.RhythmView_112
                      : ""}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              className="shadow-none"
              title="C-00001 at the 15 Nov 2025 evidence-demo date: one qualifying event"
              onClick={() => set({ selected: ABSTAIN_ID, period: "demo" })}
            >
              {meta.labels.RhythmView_20}
            </Button>
            <Button variant="outline" className="shadow-none" onClick={() => open(s.selected)}>
              {meta.labels.RhythmView_21}
            </Button>
          </div>
        }
      >
        <Timeline id={s.selected} p={p} rh={rh} txns={txns} />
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
        {rh ? (
          <>
            <div className="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-3 lg:grid-cols-6">
              {[
                [
                  meta.labels.RhythmView_115,
                  rh.median === null ? "Not estimated" : `${rh.median} days`,
                ],
                [meta.labels.RhythmView_116, `${rh.recency} days`],
                [meta.labels.RhythmView_117, fmt(rh.count)],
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
                      rh.evidence === "Insufficient" || !rh.riskBand
                        ? "bg-muted text-muted-foreground"
                        : "bg-danger-soft text-destructive",
                    )}
                  >
                    {rh.evidence === "Insufficient"
                      ? meta.labels.RhythmView_119
                      : (rh.riskBand ??
                        (rh.eligible
                          ? "Not scored on this date"
                          : "Not eligible (silent 90+ days)"))}
                  </span>
                </div>
              </div>
            </div>
            {rh.evidence === "Insufficient" && (
              <p className="mt-3 text-[13px] text-muted-foreground">{meta.labels.RhythmView_24}</p>
            )}
          </>
        ) : (
          <p className="mt-5 border-t border-border pt-4 text-[13px] text-muted-foreground">
            No {p.label.toLowerCase()} snapshot row was exported for this customer.
          </p>
        )}
        <p className="mt-3 text-[12px] text-muted-foreground">{meta.labels.RhythmView_25}</p>
      </Panel>
      {/* The full pre-registered programme is a technical appendix: the Validation summary at the top of this
          tab states every result in one line each. */}
      <details
        className="panel group px-5 py-4"
        onToggle={(e) => setAppendixOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary className="cursor-pointer select-none text-[15px] font-semibold text-foreground">
          Technical appendix: pre-registered validation (E1–E4), calibration and sensitivity
          <span className="ml-2 text-[13px] font-normal text-muted-foreground">
            for reviewers; the summary at the top states each result
          </span>
        </summary>
        <div className="mt-4">
          {appendixOpen && <ValidationPanel v={validation} gateDetail={evaluation.gate} />}
        </div>
      </details>
    </div>
  );
}
