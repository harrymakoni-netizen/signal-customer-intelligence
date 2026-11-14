import { Button } from "@/components/ui/button";
import type { ReactNode } from "react";
import { ArrowLeftRight, Activity, ListChecks, CalendarDays, FlaskConical } from "lucide-react";
import { useSignal, type Tab } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { meta } from "@/lib/signal/data";

const ICONS = { audit: ArrowLeftRight, rhythm: Activity, actions: ListChecks };
export const NAV = meta.nav.map((n) => ({ ...n, key: n.key as Tab, icon: ICONS[n.key as Tab] }));

export function Shell({ children }: { children: ReactNode }) {
  const { s, set } = useSignal();
  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 flex w-[72px] flex-col bg-navy text-navy-foreground xl:w-[232px]">
        <div className="px-5 pt-6 pb-5 max-xl:px-3">
          <img
            src="/brand/SIGNAL_Logo_White.svg"
            alt="SIGNAL — Adaptive Customer Intelligence"
            className="hidden w-[190px] max-w-full aspect-[4/1] xl:block"
          />
          <img src="/favicon.svg" alt="SIGNAL" className="mx-auto size-10 xl:hidden" />
          <div className="mt-1 hidden text-[11px] font-medium tracking-wide text-navy-muted xl:block">
            {meta.labels.Shell_1}
            {meta.labels.Shell_101}
          </div>
        </div>
        <div className="mx-5 border-t border-navy-line max-xl:mx-3" />
        <div className="hidden px-5 pt-4 pb-2 text-[11px] font-semibold tracking-[0.1em] text-navy-muted xl:block">
          {meta.labels.Shell_2}
          {meta.labels.Shell_102}
        </div>
        <nav className="mt-2 flex flex-col gap-1 px-3" aria-label={meta.labels.Shell_3}>
          {NAV.map((n) => (
            <Button
              variant="unstyled"
              size="unstyled"
              key={n.key}
              onClick={() => set({ tab: n.key })}
              aria-current={s.tab === n.key ? "page" : undefined}
              title={n.label}
              className={cn(
                "group flex items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] font-medium transition-colors max-xl:justify-center",
                s.tab === n.key
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-navy-muted hover:bg-sidebar-accent/60 hover:text-navy-foreground",
              )}
            >
              <n.icon className={cn("size-[18px] shrink-0", s.tab === n.key && "text-gold")} />
              <span className="hidden xl:inline">{n.label}</span>
              <span className="ml-auto hidden text-[11px] tnum text-navy-muted xl:inline">
                {n.num}
              </span>
            </Button>
          ))}
        </nav>
        <div className="mt-auto hidden px-5 pb-6 xl:block">
          <div className="border-t border-navy-line pt-4">
            <div className="text-[13px] font-semibold">{meta.labels.Shell_4}</div>
            <div className="mt-3 text-[11px] uppercase tracking-[0.08em] text-navy-muted">
              {meta.labels.Shell_5}
              {meta.labels.Shell_103}
            </div>
            <div className="text-[13px] tnum">{meta.cutoff}</div>
            <div className="mt-4 space-y-1 text-[12px] text-navy-muted">
              <div className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-navy-foreground" />
                {meta.labels.Shell_6}
                {meta.labels.Shell_104}
              </div>
              <div className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-navy-muted" />
                {meta.labels.Shell_7}
                {meta.labels.Shell_105}
              </div>
            </div>
          </div>
        </div>
      </aside>
      <div className="pl-[72px] xl:pl-[232px]">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-4 border-b border-border bg-card px-8">
          <nav aria-label={meta.labels.Shell_8} className="text-[13px] text-muted-foreground">
            {meta.labels.Shell_9} <span className="mx-1.5">{meta.labels.Shell_10}</span>
            <span className="text-foreground font-medium">{meta.labels.Shell_11}</span>
          </nav>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-gold/50 bg-gold-soft px-2 py-0.5 text-[12px] font-medium text-gold-ink">
            <FlaskConical className="size-3.5" />
            {meta.badge}
          </span>
          <div className="ml-auto flex items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-[13px] text-secondary-foreground">
              <CalendarDays className="size-4 text-muted-foreground" />
              {meta.labels.Shell_12} <b className="font-semibold tnum">{meta.cutoff}</b>
            </span>
          </div>
        </header>
        <div className="border-b border-border bg-card px-8">
          <div role="tablist" aria-label={meta.labels.Shell_13} className="flex gap-8">
            {NAV.map((n) => (
              <Button
                variant="unstyled"
                size="unstyled"
                key={n.key}
                role="tab"
                aria-selected={s.tab === n.key}
                onClick={() => set({ tab: n.key })}
                className={cn(
                  "-mb-px border-b-2 py-3 text-[14px] font-medium",
                  s.tab === n.key
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="mr-2 tnum text-[12px]">{n.num}</span>
                {n.label}
              </Button>
            ))}
          </div>
        </div>
        <main className="mx-auto max-w-[1360px] px-8 py-8">
          <p className="mb-4 text-[11px] text-muted-foreground">{meta.detailNote}</p>
          {children}
        </main>
      </div>
    </div>
  );
}
