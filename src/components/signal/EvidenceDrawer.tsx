import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Activity, ListChecks, ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { useSignal, type Decision } from "@/lib/signal/store";
import { ACTION_BY_ID, ACTION_KINDS, BY_ID, CUTOFF, POS_RAW, POS_USD, RATE_DATE, fmt, fmtDay, type ActionKind } from "@/lib/signal/data";
import { ActionTag, CcyChip, EvidenceTag, Illustrative, selectCls } from "./bits";
import { cn } from "@/lib/utils";

const Sec = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="border-t border-border pt-4"><h3 className="eyebrow mb-3">{title}</h3>{children}</section>;

export function EvidenceDrawer() {
  const { s, set } = useSignal();
  const c = BY_ID.get(s.selected)!;
  const a = ACTION_BY_ID.get(c.id)!;
  const [decision, setDecision] = useState<Decision["decision"]>("Accepted");
  const [alt, setAlt] = useState<ActionKind>("Wait");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState(false);
  useEffect(() => { setDecision("Accepted"); setReason(""); setErr(false); setAlt(a.action === "Wait" ? "Help" : "Wait"); }, [c.id, a.action]);
  const txns = [...c.txns].sort((x, y) => y.day - x.day).slice(0, 10);
  const save = () => {
    if (!reason.trim()) { setErr(true); return; }
    const ts = new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    set({ decisions: [{ ts, customer: c.id, decision, action: decision === "Revised" ? alt : a.action, reason: reason.trim() }, ...s.decisions] });
    toast.success("Decision recorded locally. No customer contacted.");
    setReason("");
  };
  const go = (tab: "rhythm" | "actions") => set({ tab, drawer: false });
  return (
    <Sheet open={s.drawer} onOpenChange={(o) => set({ drawer: o })}>
      <SheetContent side="right" className="w-[600px] max-w-[92vw] sm:max-w-[600px] overflow-y-auto p-0">
        <SheetHeader className="border-b border-border px-6 py-5 text-left">
          <div className="eyebrow">Evidence · synthetic customer</div>
          <SheetTitle className="text-[24px] font-semibold tnum text-gold-ink">{c.id}</SheetTitle>
          <SheetDescription className="text-[13px]">{c.segment} · {c.branch} · {c.currency} account · data as of {fmtDay(CUTOFF)}</SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-6 py-5">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-lg border border-border p-3"><div className="eyebrow">Unadjusted rank</div><div className="mt-1 text-[22px] font-semibold tnum">#{c.rawRank}</div><div className="text-[12px] text-muted-foreground tnum">{fmt(c.rawValue)} {c.currency}</div></div>
            <div className="flex items-center justify-center text-muted-foreground"><ArrowRight className="size-5" /></div>
            <div className="rounded-lg border border-gold/60 bg-gold-soft p-3"><div className="eyebrow">USD-equivalent rank</div><div className="mt-1 text-[22px] font-semibold tnum text-primary">#{c.usdRank}</div><div className="text-[12px] text-muted-foreground tnum">${fmt(c.usdValue)}</div></div>
          </div>
          <div className="flex gap-2">
            <button onClick={() => go("rhythm")} className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"><Activity className="size-4" />View activity evidence</button>
            <button onClick={() => go("actions")} className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"><ListChecks className="size-4" />View next action</button>
          </div>

          <Sec title="Why flagged">
            <div className="flex items-center gap-3"><ActionTag a={a.action} /><span className="text-[13px] text-muted-foreground">Recency priority: <b className="text-foreground">{a.priority}</b></span><EvidenceTag e={a.rh.evidence} /></div>
            <p className="mt-2 text-[14px] leading-relaxed">{a.reason}</p>
            <div className="mt-2 rounded-md bg-muted px-3 py-2 font-mono text-[12px]">Rule {a.rule}</div>
          </Sec>

          <Sec title="Scores — kept separate">
            <div className="grid grid-cols-2 gap-3 text-[14px]">
              <div className="rounded-lg border border-border p-3"><div className="eyebrow">Recency priority (used)</div><div className="mt-1 font-semibold">{a.priority}</div><div className="text-[12px] text-muted-foreground">{a.rh.recency ?? "—"} days silent{a.ratio !== null && ` · ${a.ratio.toFixed(1)}× usual gap`}</div></div>
              <div className="rounded-lg border border-dashed border-border p-3"><div className="eyebrow">Illustrative model (unvalidated)</div><div className="mt-1 font-semibold">{a.rh.model === null ? "Not estimated" : `${(a.rh.model * 100).toFixed(0)}%`}</div><div className="text-[12px] text-muted-foreground">Synthetic score; not used for the worklist</div></div>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2 text-[13px] tnum">
              {[["Events", a.rh.count], ["Median gap", a.rh.median !== null ? `${a.rh.median.toFixed(0)} d` : "—"], ["Gap variability", a.rh.cv !== null ? `CV ${a.rh.cv.toFixed(2)}` : "—"], ["Worklist position", `${POS_RAW.get(c.id)} → ${POS_USD.get(c.id)}`]].map(([l, v]) => <div key={String(l)}><div className="eyebrow">{l}</div>{v}</div>)}
            </div>
          </Sec>

          <Sec title="Conversion evidence · recent transactions">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-border text-left"><th className="eyebrow py-1.5">Date</th><th className="eyebrow py-1.5">Type</th><th className="eyebrow py-1.5 text-right">Native</th><th className="eyebrow py-1.5 text-right">Rate</th><th className="eyebrow py-1.5 text-right">USD</th></tr></thead>
              <tbody>{txns.map((t) => <tr key={t.id} className={cn("border-b border-border/70 last:border-0", t.rate === null && "bg-danger-soft")}>
                <td className="py-1.5 tnum">{fmtDay(t.day)}</td><td className="py-1.5">{t.type}</td><td className="py-1.5 text-right tnum">{fmt(t.native, 2)} <CcyChip c={t.currency} /></td>
                <td className="py-1.5 text-right tnum">{t.rate === null ? "Missing" : t.rate.toFixed(2)}</td><td className="py-1.5 text-right tnum">{t.usd === null ? <span className="text-destructive">Excluded</span> : fmt(t.usd, 2)}</td></tr>)}</tbody>
            </table>
            <p className="mt-2 text-[12px] text-muted-foreground">USD = native ÷ synthetic example rate (native per USD, {RATE_DATE}). Showing latest {txns.length} of {c.txns.length} rows.</p>
          </Sec>

          <Sec title="Record a decision">
            <div role="radiogroup" aria-label="Decision" className="flex gap-2">
              {(["Accepted", "Revised", "Dismissed"] as const).map((d) => <button key={d} role="radio" aria-checked={decision === d} onClick={() => setDecision(d)} className={cn("rounded-md border px-3 py-1.5 text-[13px] font-medium", decision === d ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent")}>{d === "Accepted" ? "Accept recommendation" : d === "Revised" ? "Revise" : "Dismiss"}</button>)}
            </div>
            {decision === "Revised" && <label className="mt-3 flex items-center gap-2 text-[13px]"><span className="eyebrow">New next action</span><select className={selectCls} value={alt} onChange={(e) => setAlt(e.target.value as ActionKind)}>{ACTION_KINDS.filter((k) => k !== a.action).map((k) => <option key={k}>{k}</option>)}</select></label>}
            <label className="mt-3 block"><span className="eyebrow">Reason (required)</span>
              <textarea value={reason} onChange={(e) => { setReason(e.target.value); setErr(false); }} rows={3} aria-invalid={err} className={cn("mt-1 w-full rounded-md border bg-card px-3 py-2 text-[14px]", err ? "border-destructive" : "border-input")} placeholder="e.g. Silence consistent with seasonal pattern noted by RM" /></label>
            {err && <p className="mt-1 text-[12px] text-destructive">Add a reason before saving.</p>}
            <div className="mt-3 flex items-center justify-between"><Illustrative /><button onClick={save} className="rounded-md bg-primary px-4 py-2 text-[14px] font-medium text-primary-foreground hover:bg-primary/90">Save decision</button></div>
          </Sec>
        </div>
      </SheetContent>
    </Sheet>
  );
}
