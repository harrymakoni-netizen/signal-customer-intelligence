import type { ReactNode } from "react";
import { ArrowLeftRight, Activity, ListChecks, RotateCcw, CalendarDays, FlaskConical } from "lucide-react";
import { useSignal, type Tab } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export const NAV: { key: Tab; num: string; label: string; icon: typeof Activity }[] = [
  { key: "audit", num: "01", label: "Currency audit", icon: ArrowLeftRight },
  { key: "rhythm", num: "02", label: "Rhythm & risk", icon: Activity },
  { key: "actions", num: "03", label: "Next actions", icon: ListChecks },
];

export function Shell({ children }: { children: ReactNode }) {
  const { s, set, reset } = useSignal();
  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 flex w-[72px] flex-col bg-navy text-navy-foreground xl:w-[232px]">
        <div className="px-5 pt-6 pb-5 max-xl:px-3">
          <img src="/brand/SIGNAL_Logo_White.svg" alt="SIGNAL — Adaptive Customer Intelligence" className="hidden w-[190px] max-w-full aspect-[4/1] xl:block" />
          <img src="/favicon.svg" alt="SIGNAL" className="mx-auto size-10 xl:hidden" />
          <div className="mt-1 hidden text-[11px] font-medium tracking-wide text-navy-muted xl:block">Adaptive Customer Intelligence</div>
        </div>
        <div className="mx-5 border-t border-navy-line max-xl:mx-3" />
        <div className="hidden px-5 pt-4 pb-2 text-[11px] font-semibold tracking-[0.1em] text-navy-muted xl:block">BANCABC / CUSTOMER INTELLIGENCE</div>
        <nav className="mt-2 flex flex-col gap-1 px-3" aria-label="Main">
          {NAV.map((n) => (
            <button key={n.key} onClick={() => set({ tab: n.key })} aria-current={s.tab === n.key ? "page" : undefined} title={n.label}
              className={cn("group flex items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] font-medium transition-colors max-xl:justify-center",
                s.tab === n.key ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-navy-muted hover:bg-sidebar-accent/60 hover:text-navy-foreground")}>
              <n.icon className={cn("size-[18px] shrink-0", s.tab === n.key && "text-gold")} />
              <span className="hidden xl:inline">{n.label}</span>
              <span className="ml-auto hidden text-[11px] tnum text-navy-muted xl:inline">{n.num}</span>
            </button>
          ))}
        </nav>
        <div className="mt-auto hidden px-5 pb-6 xl:block">
          <div className="border-t border-navy-line pt-4">
            <div className="text-[13px] font-semibold">Team OutlierX</div>
            <div className="mt-3 text-[11px] uppercase tracking-[0.08em] text-navy-muted">Simulated data cutoff</div>
            <div className="text-[13px] tnum">30 Oct 2026</div>
            <div className="mt-4 space-y-1 text-[12px] text-navy-muted">
              <div className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-navy-foreground" />Features implemented</div>
              <div className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-navy-muted" />Analytics illustrative</div>
            </div>
          </div>
        </div>
      </aside>
      <div className="pl-[72px] xl:pl-[232px]">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-4 border-b border-border bg-card px-8">
          <nav aria-label="Breadcrumb" className="text-[13px] text-muted-foreground">Workspace <span className="mx-1.5">/</span><span className="text-foreground font-medium">Customer intelligence</span></nav>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-gold/50 bg-gold-soft px-2 py-0.5 text-[12px] font-medium text-gold-ink"><FlaskConical className="size-3.5" />Design demo · Synthetic data</span>
          <div className="ml-auto flex items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-[13px] text-secondary-foreground"><CalendarDays className="size-4 text-muted-foreground" />Data as of <b className="font-semibold tnum">30 Oct 2026</b></span>
            <button onClick={() => { reset(); toast("Demo reset. Filters, selections and the local decision log were cleared."); }} className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"><RotateCcw className="size-4" />Reset demo</button>
          </div>
        </header>
        <div className="border-b border-border bg-card px-8">
          <div role="tablist" aria-label="Views" className="flex gap-8">
            {NAV.map((n) => (
              <button key={n.key} role="tab" aria-selected={s.tab === n.key} onClick={() => set({ tab: n.key })}
                className={cn("-mb-px border-b-2 py-3 text-[14px] font-medium", s.tab === n.key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
                <span className="mr-2 tnum text-[12px]">{n.num}</span>{n.label}
              </button>
            ))}
          </div>
        </div>
        <main className="mx-auto max-w-[1360px] px-8 py-8">{children}</main>
      </div>
    </div>
  );
}
