import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis, Legend, ReferenceLine } from "recharts";
import { AlertCircle, Download, ChevronDown } from "lucide-react";
import { useSignal } from "@/lib/signal/store";
import { BY_ID, CUSTOMERS, METHODS, PERIODS, downloadCsv, evaluate, fmtDay, fmtEnd, fmtPct, rhythmAt, ABSTAIN_ID, FEATURED_ID } from "@/lib/signal/data";
import { EvidenceTag, Illustrative, Kpi, KpiStrip, PageHead, Panel, Seg, Tip, selectCls } from "./bits";
import { cn } from "@/lib/utils";

function Timeline({ id, score, end, complete }: { id: string; score: number; end: number; complete: boolean }) {
  const c = BY_ID.get(id)!;
  const rh = rhythmAt(c, score);
  const lo = Math.max(0, score - 180), hi = Math.min(score + 90, Math.max(score + 30, 302));
  const W = 900, H = 150, px = 30;
  const x = (d: number) => px + ((d - lo) / (hi - lo)) * (W - 2 * px);
  const after = complete ? c.txns.filter((t) => t.type !== "Reversal" && t.day > score && t.day <= end).map((t) => t.day) : [];
  const expected = rh.last !== null && rh.median ? rh.last + rh.median : null;
  const band = expected !== null && rh.sd !== null ? [expected - rh.sd, expected + rh.sd] : null;
  const ticks = Array.from({ length: 6 }, (_, i) => Math.round(lo + ((hi - lo) * i) / 5));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Activity timeline for ${id}`}>
      {band && <rect x={x(Math.max(lo, band[0]!))} width={Math.max(2, x(Math.min(hi, band[1]!)) - x(Math.max(lo, band[0]!)))} y={30} height={60} fill="var(--chart-5)" opacity={0.7} />}
      {rh.last !== null && <rect x={x(rh.last)} width={x(score) - x(rh.last)} y={52} height={16} fill="var(--gold-soft)" stroke="var(--gold)" strokeWidth={1} rx={3} />}
      <line x1={px} x2={W - px} y1={60} y2={60} stroke="var(--border)" strokeWidth={2} />
      {rh.events.map((d) => <circle key={d} cx={x(d)} cy={60} r={5} fill="var(--navy)" />)}
      {after.map((d) => <circle key={`a${d}`} cx={x(d)} cy={60} r={4} fill="var(--card)" stroke="var(--chart-3)" strokeWidth={1.5} />)}
      {expected !== null && expected <= hi && <g><line x1={x(expected)} x2={x(expected)} y1={22} y2={98} stroke="var(--primary)" strokeDasharray="4 4" strokeWidth={1.5} /><text x={x(expected)} y={16} textAnchor="middle" className="fill-primary text-[11px] font-semibold">Expected next</text></g>}
      <line x1={x(score)} x2={x(score)} y1={22} y2={98} stroke="var(--foreground)" strokeWidth={1.5} />
      <text x={x(score)} y={112} textAnchor="middle" className="fill-foreground text-[11px] font-semibold">Scoring date</text>
      {ticks.map((t, i) => <text key={t} x={x(t)} y={138} textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px] tnum">{fmtDay(t)}</text>)}
    </svg>
  );
}

export function RhythmView() {
  const { s, set, open } = useSignal();
  const [details, setDetails] = useState(false);
  const p = PERIODS.find((x) => x.key === s.period)!;
  const ev = useMemo(() => evaluate(p), [p]);
  const c = BY_ID.get(s.selected)!;
  const rh = rhythmAt(c, p.score);
  const evTotal = ev.eligible;
  const ids = useMemo(() => [...CUSTOMERS].map((x) => x.id).sort(), []);
  const pct = (v: number | null) => (v === null ? null : +(v * 100).toFixed(1));
  const curve = ev.curve.map((r) => ({ k: r.k, Recency: pct(r.recency), Model: pct(r.model), Raw: pct(r.raw), USD: pct(r.usd) }));
  const metricRows = METHODS.map((m) => { const prec = ev.precision(m.key, s.metricK); return { m, n: ev.ranked[m.key].length, prec, lift: prec !== null && ev.prevalence ? prec / ev.prevalence : null, cov: ev.coverage(m.key) }; });
  const exportCsv = () => downloadCsv(`signal_synthetic_metrics_${p.key}_k${s.metricK}.csv`, [
    ["period", "scoring_date", "outcome_end", "outcome_complete", "method", "sample_n", "k", "precision_at_k", "lift", "coverage", "data"],
    ...metricRows.map((r) => [p.label, fmtDay(p.score), fmtEnd(p), p.complete ? "yes" : "no", r.m.label, r.n, s.metricK, r.prec === null ? "unavailable" : r.prec.toFixed(4), r.lift === null ? "unavailable" : r.lift.toFixed(3), r.cov.toFixed(4), "synthetic"]),
  ]);
  return (
    <div className="space-y-6">
      <PageHead num="02 · Personal rhythm & 90-day risk" title="Personal rhythm & 90-day risk" sub="Is the silence unusual—and is there enough evidence?" />
      <section className="panel flex flex-wrap items-center gap-6 px-6 py-4">
        <div><div className="eyebrow mb-1.5">Evaluation period</div><Seg label="Evaluation period" value={s.period} onChange={(v) => set({ period: v })} options={PERIODS.map((x) => ({ v: x.key, l: x.label }))} /></div>
        <div className="grid grid-cols-3 gap-8 text-[14px]">
          <div><div className="eyebrow">Scoring date</div><div className="tnum font-medium">{fmtDay(p.score)}</div></div>
          <div><div className="eyebrow">Observation window</div><div className="tnum font-medium">{fmtDay(Math.max(0, p.score - 180))} – {fmtDay(p.score)}</div></div>
          <div><div className="eyebrow">Outcome end (+90 days)</div><div className="tnum font-medium">{fmtEnd(p)} {!p.complete && <span className="ml-1 rounded bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning">Incomplete</span>}</div></div>
        </div>
      </section>
      {!p.complete && <div className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-[14px]"><AlertCircle className="mt-0.5 size-4 text-warning" /><div><b>Outcome window not finished.</b> The live snapshot's 90-day outcome ends {fmtEnd(p)}, after the 30 Oct 2026 extract cutoff. Outcome metrics are unavailable and are not estimated.</div></div>}
      <KpiStrip footer={<Illustrative />}>
        <Kpi label="Scoring date" value={<span className="text-[22px]">{fmtDay(p.score)}</span>} note={p.label} />
        <Kpi label="Outcome end" value={<span className="text-[22px]">{fmtEnd(p)}</span>} note={p.complete ? "Complete" : "After extract cutoff"} />
        <Kpi label="Eligible customers" value={ev.eligible} note="≥1 qualifying event in window" />
        <Kpi label="Inactivity prevalence" value={fmtPct(ev.prevalence)} note="No activity in next 90 days" tip="Share of eligible customers with no qualifying event in the 90 days after the scoring date. Synthetic outcomes." />
      </KpiStrip>
      <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-[14px]"><span className="size-2 rounded-full bg-warning" /><b>Personal-rhythm model awaiting validation.</b><span className="text-muted-foreground">Worklist uses the recency rule. Model curves below are synthetic demonstration scores, not trained predictions.</span></div>

      <Panel title={<span className="flex items-center gap-3">Customer rhythm <span className="tnum text-gold-ink">{c.id}</span></span>} sub={`${c.segment} · ${c.branch} · activity shown up to the ${p.label.toLowerCase()} scoring date`}
        right={<div className="flex items-center gap-2"><label className="eyebrow" htmlFor="cust">Customer</label>
          <select id="cust" className={selectCls} value={s.selected} onChange={(e) => set({ selected: e.target.value })}>{ids.map((i) => <option key={i} value={i}>{i}{i === FEATURED_ID ? " · journey" : i === ABSTAIN_ID ? " · abstention" : ""}</option>)}</select>
          <button className="rounded-md border border-border px-3 py-1.5 text-[13px] hover:bg-accent" onClick={() => set({ selected: ABSTAIN_ID })}>Sparse example</button>
          <button className="rounded-md border border-border px-3 py-1.5 text-[13px] hover:bg-accent" onClick={() => open(c.id)}>Open evidence</button></div>}>
        <Timeline id={c.id} score={p.score} end={p.end} complete={p.complete} />
        <div className="mt-2 flex flex-wrap gap-5 text-[12px] text-muted-foreground">
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-navy" />Qualifying event</span>
          {p.complete && <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-full border border-chart-3" />Outcome-window event</span>}
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-4 bg-chart-5" />Usual interval ±1 SD</span>
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-4 rounded-sm border border-gold bg-gold-soft" />Elapsed silence</span>
        </div>
        <div className="mt-5 grid grid-cols-6 gap-4 border-t border-border pt-4">
          {[
            ["Median gap", rh.median !== null ? `${rh.median.toFixed(0)} days` : "—"],
            ["Current gap", rh.recency !== null ? `${rh.recency} days` : "—"],
            ["Event count", String(rh.count)],
            ["Observed span", rh.first !== null && rh.last !== null ? `${rh.last - rh.first} days` : "—"],
          ].map(([l, v]) => <div key={l}><div className="eyebrow">{l}</div><div className="mt-1 text-[18px] font-semibold tnum">{v}</div></div>)}
          <div><div className="eyebrow">Evidence confidence</div><div className="mt-1.5"><EvidenceTag e={rh.evidence} /></div></div>
          <div><div className="eyebrow flex items-center gap-1">Model risk <Tip text="Synthetic demonstration score, not a trained prediction. Not estimated with fewer than 4 qualifying events." /></div>
            <div className="mt-1 text-[18px] font-semibold tnum">{rh.model === null ? <span className="text-muted-foreground text-[15px]">Not estimated</span> : `${(rh.model * 100).toFixed(0)}%`}</div></div>
        </div>
        {rh.evidence === "Insufficient" && <p className="mt-3 text-[13px] text-muted-foreground">Insufficient evidence: fewer than 4 qualifying events, so no usual-interval band is drawn and no model risk is shown.</p>}
        <p className="mt-3 text-[12px] text-muted-foreground">Rhythm is inferred from transaction timing only. No claims are made about income, billers or primary-bank status.</p>
      </Panel>

      <div className="grid grid-cols-3 gap-6">
        <Panel className="col-span-2" title="Precision@K · share of flagged customers who went inactive" sub="Recency rule (primary) vs illustrative model, synthetic outcomes" right={<Tip text="Precision@K: of the K customers ranked highest, the share who had no activity in the next 90 days. Lift: precision divided by prevalence." />}>
          {p.complete ? (
            <div className="h-[260px]"><ResponsiveContainer><LineChart data={curve} margin={{ left: 0, right: 16, top: 8 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="k" tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} label={{ value: "K (customers reviewed)", position: "insideBottom", offset: -2, fontSize: 11, fill: "var(--muted-foreground)" }} height={36} />
              <YAxis unit="%" domain={[0, 100]} tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} width={44} />
              <RTooltip formatter={(v: number) => `${v}%`} labelFormatter={(k) => `K = ${k}`} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {ev.prevalence !== null && <ReferenceLine y={+(ev.prevalence * 100).toFixed(1)} stroke="var(--line-muted)" strokeDasharray="3 3" label={{ value: "Prevalence", fontSize: 11, fill: "var(--muted-foreground)", position: "right" }} />}
              <Line dataKey="Recency" name="Recency rule" stroke="var(--navy)" strokeWidth={2.5} dot={{ r: 3 }} />
              <Line dataKey="Model" name="Illustrative model" stroke="var(--chart-3)" strokeWidth={2} strokeDasharray="5 4" dot={{ r: 3 }} />
            </LineChart></ResponsiveContainer></div>
          ) : <div className="flex h-[260px] items-center justify-center rounded-lg bg-muted text-[14px] text-muted-foreground">Unavailable — outcomes incomplete for this period.</div>}
          <button onClick={() => setDetails(!details)} aria-expanded={details} className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-primary"><ChevronDown className={cn("size-4", details && "rotate-180")} />Evaluation details</button>
          {details && p.complete && (
            <div className="mt-4 grid grid-cols-2 gap-6 border-t border-border pt-4">
              <div><div className="eyebrow mb-2">Value priorities vs outcome</div><div className="h-[180px]"><ResponsiveContainer><LineChart data={curve}><CartesianGrid stroke="var(--border)" vertical={false} /><XAxis dataKey="k" tick={{ fontSize: 11 }} /><YAxis unit="%" tick={{ fontSize: 11 }} width={40} /><RTooltip /><Legend wrapperStyle={{ fontSize: 11 }} />
                <Line dataKey="Raw" name="Unadjusted value" stroke="var(--line-muted)" strokeWidth={2} dot={false} /><Line dataKey="USD" name="USD value" stroke="var(--chart-2)" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer></div></div>
              <div><div className="eyebrow mb-2">Calibration · illustrative model</div>
                <div className="space-y-2">{ev.calib.map((b) => <div key={b.bin} className="grid grid-cols-[70px_1fr_80px] items-center gap-2 text-[12px] tnum"><span className="text-muted-foreground">{b.bin}</span>
                  <div className="relative h-4 rounded bg-muted"><div className="absolute inset-y-0 left-0 rounded bg-chart-4" style={{ width: `${b.observed * 100}%` }} /><div className="absolute inset-y-0 w-0.5 bg-navy" style={{ left: `${b.predicted * 100}%` }} /></div>
                  <span>{(b.observed * 100).toFixed(0)}% <span className="text-muted-foreground">n={b.n}</span></span></div>)}</div>
                <p className="mt-2 text-[11px] text-muted-foreground">Bar: observed inactivity. Line: mean score.</p></div>
            </div>)}
          {details && !p.complete && <p className="mt-3 text-[13px] text-muted-foreground">Evaluation details are unavailable until outcomes complete.</p>}
        </Panel>
        <Panel title="Evidence adequacy" sub={`${evTotal} eligible customers`}>
          <div className="flex h-8 overflow-hidden rounded-md">{(["Adequate", "Limited", "Insufficient"] as const).map((k, i) => <div key={k} className={["bg-navy", "bg-chart-3", "bg-chart-5 hatch"][i]} style={{ width: `${(ev.evidence[k] / evTotal) * 100}%` }} title={`${k}: ${ev.evidence[k]}`} />)}</div>
          <div className="mt-3 space-y-2 text-[14px]">{(["Adequate", "Limited", "Insufficient"] as const).map((k, i) => <div key={k} className="flex items-center justify-between"><span className="flex items-center gap-2"><i className={cn("size-2.5 rounded-sm", ["bg-navy", "bg-chart-3", "bg-chart-5"][i])} />{k}</span><span className="tnum">{ev.evidence[k]} <span className="text-muted-foreground">({((ev.evidence[k] / evTotal) * 100).toFixed(0)}%)</span></span></div>)}</div>
          <div className="mt-5 border-t border-border pt-4"><div className="eyebrow flex items-center gap-1">Model abstention <Tip text="Customers with fewer than 4 qualifying events receive no model score. They are not counted as low risk." /></div><div className="mt-1 text-[26px] font-semibold text-primary tnum">{((ev.evidence.Insufficient / evTotal) * 100).toFixed(1)}%</div></div>
          <Illustrative className="mt-3 block" />
        </Panel>
      </div>

      <Panel title="Method comparison" sub="Same eligible cohort for all methods. Synthetic outcomes; completeness excludes unfinished windows."
        right={<div className="flex items-center gap-3"><label className="eyebrow" htmlFor="mk">K</label><select id="mk" className={selectCls} value={s.metricK} onChange={(e) => set({ metricK: +e.target.value })}>{[20, 50, 100, 200].map((k) => <option key={k}>{k}</option>)}</select>
          <button onClick={exportCsv} className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"><Download className="size-4" />Download metrics CSV (synthetic)</button></div>}>
        <table className="w-full text-[14px]">
          <thead><tr className="border-b border-border text-left"><th className="eyebrow py-2">Method</th><th className="eyebrow py-2 text-right">Sample N</th><th className="eyebrow py-2 text-right">K</th><th className="eyebrow py-2 text-right">Precision@K</th><th className="eyebrow py-2 text-right"><span className="inline-flex items-center gap-1">Lift <Tip text="Precision@K ÷ inactivity prevalence. 1.0× means no better than random." /></span></th><th className="eyebrow py-2 text-right"><span className="inline-flex items-center gap-1">Coverage <Tip text="Share of the eligible cohort the method can score." /></span></th></tr></thead>
          <tbody>{metricRows.map((r) => <tr key={r.m.key} className="border-b border-border/70 last:border-0"><td className="py-2.5 font-medium">{r.m.label}</td><td className="py-2.5 text-right tnum">{r.n}</td><td className="py-2.5 text-right tnum">{s.metricK}</td><td className="py-2.5 text-right tnum">{fmtPct(r.prec)}</td><td className="py-2.5 text-right tnum">{r.lift === null ? "Unavailable" : `${r.lift.toFixed(2)}×`}</td><td className="py-2.5 text-right tnum">{(r.cov * 100).toFixed(1)}%</td></tr>)}</tbody>
        </table>
        <Illustrative className="mt-3 block" />
      </Panel>
    </div>
  );
}
