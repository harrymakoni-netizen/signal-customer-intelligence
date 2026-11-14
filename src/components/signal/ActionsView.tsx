import { useMemo } from "react";
import { Search, X, Download, ArrowUpDown } from "lucide-react";
import { useSignal, EMPTY_FILTERS } from "@/lib/signal/store";
import { ACTIONS, ACTION_KINDS, BRANCHES, SEGMENTS, POLICY_RAW, POLICY_USD, POS_RAW, POS_USD, downloadCsv, type ActionRow } from "@/lib/signal/data";
import { ACTION_ICON, ActionTag, EvidenceTag, PageHead, Pager, Panel, Seg, Tip, selectCls } from "./bits";
import { cn } from "@/lib/utils";

const CAP = 20;
export function ActionsView() {
  const { s, set, open } = useSignal();
  const f = s.filters;
  const setF = (p: Partial<typeof f>) => set({ filters: { ...f, ...p }, actionPage: 0 });
  const policy = s.valueMode === "usd" ? POLICY_USD : POLICY_RAW;
  const pos = s.valueMode === "usd" ? POS_USD : POS_RAW;
  const counts = Object.fromEntries(ACTION_KINDS.map((k) => [k, ACTIONS.filter((a) => a.action === k).length]));
  const rows = useMemo(() => {
    let r = policy.filter((a) => (f.action === "all" || a.action === f.action) && (f.priority === "all" || a.priority === f.priority) && (f.tier === "all" || a.c.tier === f.tier)
      && (f.evidence === "all" || a.rh.evidence === f.evidence) && (f.branch === "all" || a.c.branch === f.branch) && (f.segment === "all" || a.c.segment === f.segment) && (!f.search || a.c.id.toLowerCase().includes(f.search.toLowerCase())));
    const k = s.sort.key;
    if (k !== "policy") {
      const val = (a: ActionRow): number | string => k === "id" ? a.c.id : k === "silent" ? a.rh.recency ?? -1 : k === "gap" ? a.rh.median ?? -1 : k === "action" ? a.action : 0;
      r = [...r].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * s.sort.dir || pos.get(a.c.id)! - pos.get(b.c.id)!; });
    }
    return r;
  }, [policy, pos, f, s.sort]);
  const pages = Math.ceil(rows.length / 14);
  const page = Math.min(s.actionPage, Math.max(0, pages - 1));
  const view = rows.slice(page * 14, page * 14 + 14);
  const Th = ({ k, children, className }: { k: string; children: React.ReactNode; className?: string }) => (
    <th className={cn("eyebrow sticky top-0 z-10 bg-card py-2.5 px-3 text-left", className)} aria-sort={s.sort.key === k ? (s.sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button className="inline-flex items-center gap-1 uppercase hover:text-foreground" onClick={() => set({ sort: { key: k, dir: s.sort.key === k ? (-s.sort.dir as 1 | -1) : 1 } })}>{children}<ArrowUpDown className="size-3" /></button>
    </th>
  );
  const exportLog = () => downloadCsv("signal_synthetic_decision_log.csv", [["timestamp", "customer", "decision", "action", "reason", "data"], ...s.decisions.map((d) => [d.ts, d.customer, d.decision, d.action, d.reason, "synthetic"])]);
  const sel = (id: string, label: string, value: string, opts: string[], on: (v: string) => void) => (
    <label className="flex flex-col gap-1"><span className="eyebrow">{label}</span><select id={id} aria-label={label} className={selectCls} value={value} onChange={(e) => on(e.target.value)}><option value="all">All</option>{opts.map((o) => <option key={o}>{o}</option>)}</select></label>
  );
  return (
    <div className="space-y-6">
      <PageHead num="03 · Ranked next-action list" title="Next actions" sub="A clear reason for every recommendation." />
      <div className="flex flex-wrap items-center gap-2">
        {ACTION_KINDS.map((k) => { const I = ACTION_ICON[k]; const on = f.action === k; return (
          <button key={k} aria-pressed={on} onClick={() => setF({ action: on ? "all" : k })} className={cn("inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[14px] font-medium", on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-accent")}>
            <I className="size-4" />{k}<span className="tnum opacity-75">{counts[k]}</span></button>); })}
        <span className="ml-2 text-[13px] text-muted-foreground">Synthetic customers · scored at 30 Oct 2026</span>
      </div>
      <section className="panel flex flex-wrap items-end gap-4 px-5 py-4">
        {sel("fa", "Action", f.action, ACTION_KINDS, (v) => setF({ action: v as typeof f.action }))}
        {sel("fp", "Recency priority", f.priority, ["High", "Medium", "Low"], (v) => setF({ priority: v }))}
        {sel("ft", "USD activity tier", f.tier, ["High", "Medium", "Low"], (v) => setF({ tier: v }))}
        {sel("fe", "Evidence", f.evidence, ["Adequate", "Limited", "Insufficient"], (v) => setF({ evidence: v }))}
        {sel("fb", "Branch", f.branch, [...BRANCHES], (v) => setF({ branch: v }))}
        {sel("fs", "Segment", f.segment, [...SEGMENTS], (v) => setF({ segment: v }))}
        <label className="flex flex-col gap-1"><span className="eyebrow">Customer</span><span className="relative"><Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" /><input value={f.search} onChange={(e) => setF({ search: e.target.value })} placeholder="Search ID" className="h-9 w-40 rounded-md border border-input bg-card pl-8 pr-2 text-[14px]" /></span></label>
        <button onClick={() => set({ filters: EMPTY_FILTERS, sort: { key: "policy", dir: 1 }, actionPage: 0 })} className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium text-primary hover:bg-accent"><X className="size-4" />Clear filters</button>
        <div className="ml-auto">
          <div className="eyebrow mb-1">Value priority</div>
          <Seg label="Currency comparison" value={s.valueMode} onChange={(v) => set({ valueMode: v, sort: { key: "policy", dir: 1 } })} options={[{ v: "raw", l: "Unadjusted" }, { v: "usd", l: "USD-corrected" }]} />
          <div className="mt-1 text-[12px] text-muted-foreground">Action eligibility and evidence rules stay fixed.</div>
        </div>
      </section>

      <section className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3 text-[13px]">
          <span><b className="tnum">{rows.length}</b> customers · ordered by recency priority, then {s.valueMode === "usd" ? "USD-equivalent" : "unadjusted native"} value</span>
          <span className="flex items-center gap-2 text-muted-foreground"><i className="h-3 w-3 rounded-sm border border-gold bg-gold-soft" />Review capacity: top {CAP}</span>
        </div>
        <div className="max-h-[640px] overflow-auto">
          <table className="w-full text-[14px]">
            <thead className="border-b border-border"><tr>
              <Th k="policy" className="w-24">Rank</Th><Th k="id">Customer</Th><Th k="action">Action</Th>
              <th className="eyebrow sticky top-0 bg-card px-3 py-2.5 text-left"><span className="inline-flex items-center gap-1">Recency priority <Tip text="Rule-based priority from days silent relative to usual gap. Not a validated model risk." /></span></th>
              <Th k="silent" className="text-right">Days silent</Th><Th k="gap">Usual gap</Th>
              <th className="eyebrow sticky top-0 bg-card px-3 py-2.5 text-left">USD tier</th><th className="eyebrow sticky top-0 bg-card px-3 py-2.5 text-left">Evidence</th><th className="eyebrow sticky top-0 bg-card px-3 py-2.5 text-left">Reason</th>
            </tr></thead>
            <tbody>{view.map((a) => {
              const p = pos.get(a.c.id)!, before = POS_RAW.get(a.c.id)!, after = POS_USD.get(a.c.id)!;
              const inCap = p <= CAP, moved = before !== after;
              return (
                <tr key={a.c.id} tabIndex={0} onClick={() => open(a.c.id)} onKeyDown={(e) => e.key === "Enter" && open(a.c.id)}
                  className={cn("cursor-pointer border-b border-border/70 hover:bg-accent focus-visible:bg-accent", inCap && "bg-gold-soft/70", a.c.id === s.selected && "outline outline-2 -outline-offset-2 outline-gold")}>
                  <td className="px-3 py-2.5 tnum">{p}{inCap && moved && <div className="text-[11px] text-gold-ink font-medium">{before}→{after}</div>}</td>
                  <td className="px-3 py-2.5 font-medium tnum">{a.c.id}<div className="text-[12px] font-normal text-muted-foreground">{a.c.segment} · {a.c.branch}</div></td>
                  <td className="px-3 py-2.5"><ActionTag a={a.action} />{a.rh.evidence === "Insufficient" && <div className="text-[12px] text-muted-foreground">Insufficient evidence</div>}</td>
                  <td className="px-3 py-2.5">{a.priority}</td>
                  <td className="px-3 py-2.5 text-right tnum">{a.rh.recency ?? "—"}</td>
                  <td className="px-3 py-2.5 tnum">{a.rh.median !== null ? `${a.rh.median.toFixed(0)} d` : <span className="text-muted-foreground">Not estimated</span>}</td>
                  <td className="px-3 py-2.5">{a.c.tier}</td>
                  <td className="px-3 py-2.5"><EvidenceTag e={a.rh.evidence} /></td>
                  <td className="max-w-[260px] px-3 py-2.5"><Tip text={a.reason}><span className="block truncate text-muted-foreground" tabIndex={0}>{a.reason}</span></Tip></td>
                </tr>);
            })}
            {!view.length && <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">No customers match these filters.</td></tr>}</tbody>
          </table>
        </div>
        <div className="px-5 pb-3"><Pager page={page} pages={pages} onChange={(p) => set({ actionPage: p })} label={`Rows ${rows.length ? page * 14 + 1 : 0}–${page * 14 + view.length} of ${rows.length}`} /></div>
      </section>

      <Panel title="Local decision log" sub="Stored in this browser session only. No customer is contacted." right={<button disabled={!s.decisions.length} onClick={exportLog} className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent disabled:opacity-40"><Download className="size-4" />Export CSV (synthetic)</button>}>
        {s.decisions.length ? (
          <table className="w-full text-[14px]"><thead><tr className="border-b border-border text-left">{["Timestamp", "Customer", "Decision", "Action", "Reason"].map((h) => <th key={h} className="eyebrow py-2">{h}</th>)}</tr></thead>
            <tbody>{s.decisions.map((d, i) => <tr key={i} className="border-b border-border/70 last:border-0"><td className="py-2 tnum text-muted-foreground">{d.ts}</td><td className="py-2 font-medium tnum"><button className="hover:underline" onClick={() => open(d.customer)}>{d.customer}</button></td><td className="py-2">{d.decision}</td><td className="py-2"><ActionTag a={d.action} /></td><td className="py-2 text-muted-foreground">{d.reason}</td></tr>)}</tbody></table>
        ) : <div className="rounded-lg border border-dashed border-border py-8 text-center text-[14px] text-muted-foreground">No decisions recorded yet. Open a row to accept, revise or dismiss a recommendation.</div>}
      </Panel>
    </div>
  );
}
