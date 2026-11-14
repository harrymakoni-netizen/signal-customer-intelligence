import { useMemo, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { CheckCircle2, AlertTriangle, XCircle, Search, ArrowUp, ArrowDown, Minus } from "lucide-react";
import { useSignal } from "@/lib/signal/store";
import { ALL_TXNS, BY_ID, CURRENCIES, CUSTOMERS, FX_EXCEPTIONS, RATES, RATE_DATE, fmt, slopeSet, topK, type Customer } from "@/lib/signal/data";
import { CcyChip, Illustrative, Kpi, KpiStrip, PageHead, Pager, Panel, Tip } from "./bits";
import { cn } from "@/lib/utils";

const CCY_STYLE: Record<string, string> = { USD: "bg-chart-1", EUR: "bg-chart-2", GBP: "bg-chart-3 hatch", ZAR: "bg-chart-4", ZWG: "bg-chart-5 hatch" };

function Move({ d }: { d: number }) {
  if (d === 0) return <span className="inline-flex items-center gap-1 text-muted-foreground"><Minus className="size-3.5" />0</span>;
  return d > 0
    ? <span className="inline-flex items-center gap-1 text-success tnum"><ArrowUp className="size-3.5" />{d}</span>
    : <span className="inline-flex items-center gap-1 text-destructive tnum"><ArrowDown className="size-3.5" />{-d}</span>;
}

function Slope({ k }: { k: number }) {
  const { s, open, set } = useSignal();
  const [hover, setHover] = useState<string | null>(null);
  const items = useMemo(() => slopeSet(k, s.selected), [k, s.selected]);
  const left = [...items].sort((a, b) => a.rawRank - b.rawRank), right = [...items].sort((a, b) => a.usdRank - b.usdRank);
  const W = 640, row = 30, top = 34, H = top + items.length * row + 10, lx = 170, rx = W - 170;
  const y = (list: Customer[], c: Customer) => top + list.indexOf(c) * row + row / 2;
  const hl = hover ?? s.selected;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Rank shift slope chart">
      <text x={lx} y={16} textAnchor="end" className="fill-muted-foreground text-[11px] font-semibold tracking-wider">UNADJUSTED NATIVE RANK</text>
      <text x={rx} y={16} className="fill-muted-foreground text-[11px] font-semibold tracking-wider">USD-EQUIVALENT RANK</text>
      {items.map((c) => {
        const sel = c.id === hl, inK = c.usdRank <= k, wasK = c.rawRank <= k;
        const stroke = sel ? "var(--gold)" : inK && !wasK ? "var(--chart-2)" : !inK && wasK ? "var(--line-muted)" : "var(--navy)";
        return (
          <g key={c.id} className="cursor-pointer" onMouseEnter={() => setHover(c.id)} onMouseLeave={() => setHover(null)} onClick={() => { set({ selected: c.id }); open(c.id); }}>
            <title>{`${c.id}: rank ${c.rawRank} → ${c.usdRank} (${c.currency})`}</title>
            <line x1={lx + 8} x2={rx - 8} y1={y(left, c)} y2={y(right, c)} stroke={stroke} strokeWidth={sel ? 3 : 1.5} opacity={hl && !sel ? 0.55 : 1} />
            <circle cx={lx + 8} cy={y(left, c)} r={4} fill={stroke} />
            <circle cx={rx - 8} cy={y(right, c)} r={4} fill={stroke} />
            <text x={lx - 4} y={y(left, c) + 4} textAnchor="end" className={cn("text-[13px] tnum", sel ? "fill-gold-ink font-semibold" : "fill-foreground")}>{c.id} <tspan className="fill-muted-foreground">#{c.rawRank}</tspan></text>
            <text x={rx + 4} y={y(right, c) + 4} className={cn("text-[13px] tnum", sel ? "fill-gold-ink font-semibold" : "fill-foreground")}><tspan className="fill-muted-foreground">#{c.usdRank}</tspan> {c.id} <tspan className="fill-muted-foreground text-[11px]">{c.currency}</tspan></text>
            <rect x={0} width={W} y={Math.min(y(left, c), y(right, c)) - 6} height={12} fill="transparent" />
          </g>
        );
      })}
    </svg>
  );
}

function Mix({ label, mix }: { label: string; mix: { ccy: string; pct: number }[] }) {
  return (
    <div>
      <div className="eyebrow mb-2">{label}</div>
      <div className="flex h-7 overflow-hidden rounded-md border border-border">
        {mix.filter((m) => m.pct > 0).map((m) => <div key={m.ccy} className={CCY_STYLE[m.ccy]} style={{ width: `${m.pct}%` }} title={`${m.ccy} ${m.pct.toFixed(0)}%`} />)}
      </div>
      <div className="mt-2 grid grid-cols-5 gap-1 text-[12px] tnum">
        {mix.map((m) => <div key={m.ccy}><span className="font-semibold text-foreground">{m.ccy}</span> <span className="text-muted-foreground">{m.pct.toFixed(0)}%</span></div>)}
      </div>
    </div>
  );
}

function RankTable({ title, sub, list, mode, other, search }: { title: string; sub: string; list: Customer[]; mode: "raw" | "usd"; other: Set<string>; search: string }) {
  const { s, set, open } = useSignal();
  const filtered = search ? list.filter((c) => c.id.toLowerCase().includes(search.toLowerCase())) : list;
  const pages = Math.ceil(filtered.length / 20);
  const page = Math.min(s.auditPage, Math.max(0, pages - 1));
  const rows = filtered.slice(page * 20, page * 20 + 20);
  return (
    <Panel title={title} sub={sub} className="min-w-0">
      <table className="w-full text-[14px]">
        <thead><tr className="border-b border-border text-left"><th className="eyebrow py-2 w-14">Rank</th><th className="eyebrow py-2">Customer</th><th className="eyebrow py-2 text-right">{mode === "raw" ? "Native amount" : "USD equivalent"}</th><th className="eyebrow py-2 text-right w-20">{mode === "raw" ? "USD rank" : "Change"}</th></tr></thead>
        <tbody>
          {rows.map((c) => {
            const sel = c.id === s.selected;
            return (
              <tr key={c.id} onClick={() => open(c.id)} className={cn("cursor-pointer border-b border-border/70 last:border-0 hover:bg-accent", sel && "bg-gold-soft")}>
                <td className="py-2 tnum text-muted-foreground">{mode === "raw" ? c.rawRank : c.usdRank}</td>
                <td className="py-2"><button className={cn("font-medium tnum hover:underline", sel && "text-gold-ink")} onClick={(e) => { e.stopPropagation(); set({ selected: c.id }); open(c.id); }}>{c.id}</button>
                  {other.has(c.id) ? <span className="ml-2 text-[11px] font-medium text-primary" title="In both top-K lists">● common</span> : <span className="ml-2 text-[11px] text-muted-foreground">{mode === "raw" ? "drops out" : "enters"}</span>}</td>
                <td className="py-2 text-right tnum">{mode === "raw" ? <>{fmt(c.rawValue)} <CcyChip c={c.currency} /></> : <>${fmt(c.usdValue)}</>}</td>
                <td className="py-2 text-right">{mode === "raw" ? <span className="tnum">#{c.usdRank}</span> : <Move d={c.rawRank - c.usdRank} />}</td>
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={4} className="py-6 text-center text-muted-foreground">No customer in this top-K list matches the search.</td></tr>}
        </tbody>
      </table>
      <Pager page={page} pages={pages} onChange={(p) => set({ auditPage: p })} label={<>Showing {rows.length} of {filtered.length} top-K entries</>} />
    </Panel>
  );
}

export function AuditView() {
  const { s, set } = useSignal();
  const t = useMemo(() => topK(s.k), [s.k]);
  const setK = (k: number) => set({ k, auditPage: 0 });
  const ex = FX_EXCEPTIONS[0]!;
  const exCust = BY_ID.get(ex.id.split("-T")[0]!)!;
  const reversals = ALL_TXNS.filter((x) => x.type === "Reversal").length;
  const checks = [
    { check: "Example rate available for every transaction currency", result: `1 row in MZN has no example rate (${exCust.id})`, rows: FX_EXCEPTIONS.length, status: "fail" },
    { check: "Rate direction is native units per 1 USD", result: "All 5 example rates > 0; USD = 1.00", rows: 0, status: "pass" },
    { check: "Reversal rows netted against activity", result: "Negative amounts retained and netted, not dropped", rows: reversals, status: "warn" },
    { check: "Duplicate transaction identifiers", result: "No duplicates found", rows: 0, status: "pass" },
    { check: "Transactions dated after extract cutoff", result: "None after 30 Oct 2026", rows: 0, status: "pass" },
  ];
  const Icon = { pass: CheckCircle2, warn: AlertTriangle, fail: XCircle } as const;
  const tone = { pass: "text-success", warn: "text-warning", fail: "text-destructive" } as const;
  return (
    <div className="space-y-6">
      <PageHead num="01 · Currency normalisation audit" title="Currency correction changes who appears in the top-value list." sub="Ranking customers by unadjusted native amounts mixes currencies. Converting to a USD equivalent makes activity comparable — it says nothing about wealth or profit." />
      <KpiStrip footer={<div className="flex justify-between"><Illustrative /><span className="text-[12px] text-muted-foreground">Synthetic dataset · 1 Jan – 30 Oct 2026</span></div>}>
        <Kpi label="Customers compared" value={fmt(CUSTOMERS.length)} note="Fictional pseudonyms" />
        <Kpi label={`Common in top ${s.k}`} value={fmt(t.common)} note={`of ${s.k} in both lists`} tip="Customers who appear in the top-K list under both the unadjusted and USD-equivalent ranking." />
        <Kpi label="Top-K membership replaced" value={`${t.replacedPct.toFixed(1)}%`} note={`${s.k - t.common} customers swapped`} tip="Share of the unadjusted top-K list that is replaced after USD conversion." />
        <Kpi label="FX exceptions" value={FX_EXCEPTIONS.length} note="Excluded from USD totals" />
      </KpiStrip>

      <section className="panel flex flex-wrap items-center gap-6 px-6 py-4">
        <div className="min-w-[180px]"><div className="eyebrow flex items-center gap-1.5">Review capacity · Top K <Tip text="K is how many customers a team can review. Every count, mix and list on this page uses this K." /></div><div className="text-[22px] font-semibold text-primary tnum">{s.k}</div></div>
        <Slider aria-label="Top K" min={20} max={500} step={10} value={[s.k]} onValueChange={([v]) => setK(v ?? 20)} className="flex-1 min-w-[240px]" />
        <div className="flex gap-1.5">{[20, 50, 100, 500].map((k) => <button key={k} onClick={() => setK(k)} className={cn("rounded-md border px-3 py-1.5 text-[13px] font-medium tnum", s.k === k ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent")}>{k}</button>)}</div>
      </section>

      <div className="grid grid-cols-3 gap-6">
        <Panel className="col-span-2" title="Rank shift" sub={`${slopeSet(s.k, s.selected).length} largest movers and anchors from the top ${s.k}. Click a line to open evidence.`}
          right={<div className="flex gap-4 text-[12px] text-muted-foreground"><span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-chart-2" />Enters</span><span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-line-muted" />Drops out</span><span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-navy" />Stays</span><span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-gold" />Selected</span></div>}>
          <Slope k={s.k} />
        </Panel>
        <Panel title="Currency composition" sub={`Primary currency of the top ${s.k}`}>
          <div className="space-y-6">
            <Mix label="Unadjusted native" mix={t.rawMix} />
            <Mix label="USD-equivalent" mix={t.usdMix} />
            <p className="text-[13px] leading-relaxed text-muted-foreground">High-denomination currencies (ZWG, ZAR) inflate native totals, so they dominate the unadjusted list.</p>
            <Illustrative />
          </div>
        </Panel>
      </div>

      <div className="flex items-center gap-3">
        <div className="relative"><Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" /><input aria-label="Search customer" value={s.auditSearch} onChange={(e) => set({ auditSearch: e.target.value, auditPage: 0 })} placeholder="Search customer ID, e.g. C-12407" className="h-9 w-72 rounded-md border border-input bg-card pl-8 pr-3 text-[14px]" /></div>
        <span className="text-[13px] text-muted-foreground">Both tables page together, 20 rows per page.</span>
      </div>
      <div className="grid grid-cols-2 gap-6">
        <RankTable title="Unadjusted native amounts" sub="Comparison baseline" list={t.raw} mode="raw" other={t.usdSet} search={s.auditSearch} />
        <RankTable title="USD-equivalent transaction activity" sub="Native amount ÷ synthetic example rate" list={t.usd} mode="usd" other={t.rawSet} search={s.auditSearch} />
      </div>
      <p className="text-[13px] text-muted-foreground border-t border-border pt-3">Method: sum of transaction amounts, 1 Jan – 30 Oct 2026. <b className="text-foreground">Measures transaction activity, not wealth or profit.</b> Ties broken by customer ID for stable ordering.</p>

      <Panel title="Conversion method & data-quality audit">
        <div className="mb-4 grid grid-cols-[1fr_auto] gap-6 rounded-lg bg-muted p-4">
          <div>
            <div className="eyebrow">Conversion formula</div>
            <div className="mt-1 font-mono text-[14px]">USD equivalent = native amount ÷ example rate (native units per 1 USD)</div>
            <div className="mt-1 text-[13px] text-muted-foreground">Synthetic example rates dated {RATE_DATE}. Not market rates.</div>
          </div>
          <div className="flex gap-4 text-[13px] tnum">{CURRENCIES.map((c) => <div key={c}><div className="eyebrow">{c}</div>{RATES[c].toFixed(2)}</div>)}</div>
        </div>
        <Accordion type="single" collapsible defaultValue="dq">
          <AccordionItem value="dq">
            <AccordionTrigger className="text-[14px]">Data-quality checks · 1 failure, 1 warning</AccordionTrigger>
            <AccordionContent>
              <table className="w-full text-[14px]">
                <thead><tr className="border-b border-border text-left"><th className="eyebrow py-2">Check</th><th className="eyebrow py-2">Result</th><th className="eyebrow py-2 text-right">Affected rows</th><th className="eyebrow py-2 pl-6">Status</th></tr></thead>
                <tbody>{checks.map((c) => { const I = Icon[c.status as keyof typeof Icon]; return (
                  <tr key={c.check} className="border-b border-border/70 last:border-0"><td className="py-2.5">{c.check}</td><td className="py-2.5 text-muted-foreground">{c.result}</td><td className="py-2.5 text-right tnum">{c.rows}</td>
                    <td className={cn("py-2.5 pl-6 font-medium", tone[c.status as keyof typeof tone])}><span className="inline-flex items-center gap-1.5"><I className="size-4" />{c.status === "pass" ? "Pass" : c.status === "warn" ? "Review" : "Excluded"}</span></td></tr>); })}</tbody>
              </table>
              <div className="mt-4 rounded-lg border border-destructive/30 bg-danger-soft p-4 text-[13px]">
                <b>Excluded row {ex.id}</b> — {fmt(ex.native, 2)} MZN on {new Date(Date.UTC(2026, 0, 1) + ex.day * 864e5).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })}. No synthetic example rate exists for MZN, so the row is kept in the native baseline but excluded from the USD total for {exCust.id}. It is not guessed or defaulted to 1.
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </Panel>
    </div>
  );
}
