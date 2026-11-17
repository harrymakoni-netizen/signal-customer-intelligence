import { Button } from "@/components/ui/button";
import { useEffect, type ReactNode } from "react";
import {
  ArrowLeftRight,
  Activity,
  ListChecks,
  CalendarDays,
  FlaskConical,
  Building2,
} from "lucide-react";
import { useSignal, type Tab } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { fmtIso, meta } from "@/lib/signal/data";
import { useIndex, useMe, useSummary } from "@/lib/signal/api-client";
import { UserMenu } from "./Auth";

const ROLE_LABEL: Record<string, string> = {
  test: "Test",
  validation: "Validation",
  train: "Training",
  evidence_demo: "Evidence demo",
};
const ROLE_PERIOD: Record<string, string> = { evidence_demo: "demo" };

/** Header selectors: dataset and scoring date. Every view reads them. */
function ScopeSelectors() {
  const { s, set } = useSignal();
  const { data: idx } = useIndex();
  const ds = idx?.datasets.find((d) => d.name === s.dataset);
  const sel = "h-8 rounded-md border border-input bg-card px-2 text-[13px] text-foreground";
  return (
    <div className="flex items-center gap-2 text-[13px]">
      <label className="flex items-center gap-1.5">
        <span className="whitespace-nowrap text-muted-foreground">Dataset</span>
        <select
          aria-label="Dataset"
          className={sel}
          value={s.dataset}
          onChange={(e) => {
            const next = idx?.datasets.find((d) => d.name === e.target.value);
            if (!next) return;
            const role = next.dates.find((d) => d.as_of === next.default_as_of)?.role ?? "test";
            set({
              dataset: next.name,
              asOf: next.default_as_of,
              period: ROLE_PERIOD[role] ?? role,
              actionPage: 0,
              auditPage: 0,
              drawer: false,
            });
          }}
        >
          {(idx?.datasets ?? [{ name: s.dataset }]).map((d) => (
            <option key={d.name} value={d.name}>
              {"uploaded" in d && d.uploaded
                ? `Uploaded: ${d.name} · not validated by SIGNAL team`
                : d.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5">
        <span className="whitespace-nowrap text-muted-foreground">Scoring date</span>
        <select
          aria-label="Scoring date"
          className={sel}
          value={s.asOf}
          onChange={(e) => {
            const role = ds?.dates.find((d) => d.as_of === e.target.value)?.role ?? "test";
            set({ asOf: e.target.value, period: ROLE_PERIOD[role] ?? role, actionPage: 0 });
          }}
        >
          {(ds?.dates ?? [{ as_of: s.asOf, role: "test" }]).map((d) => (
            <option key={d.as_of} value={d.as_of}>
              {fmtIso(d.as_of)} · {ROLE_LABEL[d.role] ?? d.role}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** After a dataset switch, select a customer that exists in that dataset. */
function KeepSelectionInDataset() {
  const { s, set } = useSignal();
  const { data } = useSummary({ dataset: s.dataset, asOf: s.asOf });
  useEffect(() => {
    if (!data || data.meta.dataset !== s.dataset || s.selectedDataset === s.dataset) return;
    const pick = data.named_examples[0] ?? data.display_customers[0];
    set({ selectedDataset: s.dataset, ...(pick ? { selected: pick } : {}) });
  }, [data, s.dataset, s.selectedDataset, set]);
  return null;
}

/** Header badge: what kind of data is on screen. */
function DatasetBadge() {
  const { s } = useSignal();
  const { data: idx } = useIndex();
  const eng = idx?.datasets.find((d) => d.name === s.dataset)?.engineering_test_only;
  return <>{eng ? "Synthetic engineering-test data · Pseudonymised IDs" : meta.badge}</>;
}

/** Permanent amber banner on engineering-test datasets (synthetic data). */
function EngineeringBanner() {
  const { s } = useSignal();
  const { data: idx } = useIndex();
  const ds = idx?.datasets.find((d) => d.name === s.dataset);
  if (ds?.uploaded)
    return (
      <div
        role="status"
        data-testid="uploaded-banner"
        className="mb-4 rounded-lg border border-warning bg-warning-soft px-4 py-2.5 text-[14px] font-medium text-warning"
      >
        Uploaded dataset, not validated by the SIGNAL team. Thresholds are the engine defaults and
        uncalibrated for this data until its validation results (Tab 2) are reviewed.
      </div>
    );
  if (!ds?.engineering_test_only) return null;
  return (
    <div
      role="status"
      data-testid="engineering-banner"
      className="mb-4 rounded-lg border border-warning bg-warning-soft px-4 py-2.5 text-[14px] font-medium text-warning"
    >
      Engineering test dataset: proves SIGNAL runs on a differently shaped bank file. Not evidence
      of model performance.
    </div>
  );
}

/** "Dataset · Scoring date · Engine vX", shown on every screen. */
export function ScopeLine() {
  const { s } = useSignal();
  const { data } = useSummary({ dataset: s.dataset, asOf: s.asOf });
  return (
    <p className="mb-4 text-[12px] text-muted-foreground" data-testid="scope-line">
      {s.dataset} · Scoring date {fmtIso(s.asOf)} · Engine v{data?.meta.engine_version ?? "…"}
    </p>
  );
}

function DataAsOf() {
  const { s } = useSignal();
  const { data } = useSummary({ dataset: s.dataset, asOf: s.asOf });
  const end = data?.dates["data_end"];
  return <>{end ? fmtIso(end) : "…"}</>;
}

const ICONS = {
  audit: ArrowLeftRight,
  rhythm: Activity,
  actions: ListChecks,
  management: Building2,
};
/** Tab 4 (Management) is for viewers and supervisors only; the server enforces the same rule. */
const MANAGEMENT_ROLES = new Set(["viewer", "supervisor"]);
function useNav() {
  const role = useMe().data?.user.role;
  return NAV.filter((n) => n.key !== "management" || (role && MANAGEMENT_ROLES.has(role)));
}
export const NAV = meta.nav.map((n) => ({
  ...n,
  key: n.key as Tab,
  icon: ICONS[n.key as keyof typeof ICONS],
}));

export function Shell({ children }: { children: ReactNode }) {
  const { s, set } = useSignal();
  const nav = useNav();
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
          {nav.map((n) => (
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
            <div className="text-[13px] tnum">
              <DataAsOf />
            </div>
            <div className="mt-4 space-y-1 text-[12px] text-navy-muted">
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
          <nav
            aria-label={meta.labels.Shell_8}
            className="hidden whitespace-nowrap text-[13px] text-muted-foreground 2xl:block"
          >
            {meta.labels.Shell_9} <span className="mx-1.5">{meta.labels.Shell_10}</span>
            <span className="text-foreground font-medium">{meta.labels.Shell_11}</span>
          </nav>
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-gold/50 bg-gold-soft px-2 py-0.5 text-[12px] font-medium text-gold-ink">
            <FlaskConical className="size-3.5" />
            <DatasetBadge />
          </span>
          <div className="ml-auto flex items-center gap-3">
            <ScopeSelectors />
            <span className="hidden items-center gap-2 whitespace-nowrap rounded-md border border-border px-2.5 py-1.5 text-[13px] text-secondary-foreground 2xl:inline-flex">
              <CalendarDays className="size-4 text-muted-foreground" />
              {meta.labels.Shell_12}{" "}
              <b className="font-semibold tnum">
                <DataAsOf />
              </b>
            </span>
            <UserMenu />
          </div>
        </header>
        <div className="border-b border-border bg-card px-8">
          <div role="tablist" aria-label={meta.labels.Shell_13} className="flex gap-8">
            {nav.map((n) => (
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
          <KeepSelectionInDataset />
          <EngineeringBanner />
          <ScopeLine />
          {children}
        </main>
      </div>
    </div>
  );
}
