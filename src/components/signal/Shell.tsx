import { Button } from "@/components/ui/button";
import { useEffect, type ReactNode } from "react";
import { BookOpen, KeyRound } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Building2,
  Home,
  Upload,
  Settings,
  Users,
  Database,
  FileText,
  ScrollText,
  Sparkles,
} from "lucide-react";
import { consumeOpenedOnScreen, useSignal, type Tab } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { fmtIso, meta } from "@/lib/signal/data";
import { send, useIndex, useMe, useSummary, type Me, type Role } from "@/lib/signal/api-client";
import { ROLE_LABEL as ROLE_NAME } from "@/lib/signal/labels";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { UserMenu } from "./Auth";
import { AssistantWidget } from "./AssistantWidget";

const ROLE_PERIOD: Record<string, string> = { evidence_demo: "demo" };
const DEMO_BANK = "demo_bank";

/** Friendly names for the datasets business users choose between. */
const DATA_NAMES: Record<string, string> = {
  bancabc_2026: "BancABC data",
  [DEMO_BANK]: "Demo bank",
};
/**
 * The data being looked at, in plain words: the BancABC data or the demo bank (plus any dataset IT uploaded), and
 * the date the figures are as of. Engineering test datasets and the evaluation dates stay out of business screens.
 */
function DataSwitch() {
  const { s, set } = useSignal();
  const { data: idx } = useIndex();
  const choices = (idx?.datasets ?? []).filter((d) => d.uploaded || d.name in DATA_NAMES);
  const open = (name: string) => {
    const next = idx?.datasets.find((d) => d.name === name);
    if (!next) return;
    const role = next.dates.find((d) => d.as_of === next.default_as_of)?.role ?? "test";
    set({
      dataset: next.name,
      asOf: next.default_as_of,
      period: ROLE_PERIOD[role] ?? role,
      actionPage: 0,
      auditPage: 0,
      drawer: false,
      profilePid: "",
      ...(s.tab === "profile" ? { tab: "home" as Tab } : {}),
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      {choices.length > 1 && (
        <div
          role="radiogroup"
          aria-label="Data"
          className="inline-flex rounded-lg border border-border bg-muted p-0.5"
        >
          {choices.map((d) => (
            <button
              key={d.name}
              type="button"
              role="radio"
              aria-checked={s.dataset === d.name}
              data-testid={d.name === DEMO_BANK ? "load-demo-bank" : `data-${d.name}`}
              onClick={() => open(d.name)}
              className={cn(
                "rounded-md px-3 py-1 font-medium whitespace-nowrap",
                s.dataset === d.name
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {DATA_NAMES[d.name] ?? d.name}
            </button>
          ))}
        </div>
      )}
      <span
        className="hidden whitespace-nowrap text-muted-foreground sm:inline"
        data-testid="data-as-of"
      >
        Data as of <b className="font-semibold text-foreground">{fmtIso(s.asOf)}</b>
      </span>
    </div>
  );
}

/**
 * Demo role switch (only when the server has SIGNAL_DEMO_SWITCH=true and a demo account is signed in): the server
 * issues a session for the chosen role's demo account, so every role rule and portfolio still applies.
 */
function RoleSwitch() {
  const me = useMe().data;
  const qc = useQueryClient();
  const { set } = useSignal();
  const roles = me?.demo_switch;
  if (!me || !roles?.length) return null;
  const change = async (role: Role) => {
    try {
      const r = await send<Me>("/api/v1/auth/switch-role", { role });
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      qc.setQueryData(["me"], r);
      await qc.invalidateQueries({ queryKey: ["me"] });
      set({ drawer: false, profilePid: "" });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <label
      className="flex items-center gap-1.5 rounded-md border border-gold/60 bg-gold-soft px-2 py-1 text-[12px] font-medium text-gold-ink"
      title="Demo: switch roles without signing in again"
    >
      View as
      <select
        aria-label="View as role"
        data-testid="role-switch"
        className="h-7 rounded border border-input bg-card px-1.5 text-[13px] text-foreground"
        value={me.user.role}
        onChange={(e) => void change(e.target.value as Role)}
      >
        {roles.map((r) => (
          <option key={r} value={r}>
            {ROLE_NAME[r]}
          </option>
        ))}
      </select>
    </label>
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

/**
 * The menu for each role (view state only; the server enforces the same rules on every route).
 * Relationship Manager: customers. Branch Manager: branch and approvals. Marketing Head: aggregates.
 * IT Administrator: data, settings and users; never a customer.
 */
type NavItem = { key: Tab; label: string; icon: typeof Home };
const NAV_BY_ROLE: Record<string, NavItem[]> = {
  rm: [
    { key: "home", label: "My customers", icon: Home },
    { key: "reports", label: "Reports", icon: FileText },
    { key: "scenarios", label: "Demo scenarios", icon: Sparkles },
  ],
  supervisor: [
    { key: "home", label: "Branch overview", icon: Home },
    { key: "reports", label: "Reports", icon: FileText },
    { key: "scenarios", label: "Demo scenarios", icon: Sparkles },
    { key: "auditlog", label: "Audit log", icon: ScrollText },
  ],
  viewer: [
    { key: "home", label: "Overview", icon: Home },
    { key: "reports", label: "Reports", icon: FileText },
  ],
  executive: [
    { key: "home", label: "Portfolio", icon: Building2 },
    { key: "reports", label: "Reports", icon: FileText },
  ],
  admin: [
    { key: "upload", label: "Upload data", icon: Upload },
    { key: "intake", label: "Data health", icon: Database },
    { key: "unlocks", label: "Data unlocks", icon: KeyRound },
    { key: "settings", label: "Settings", icon: Settings },
    { key: "users", label: "Users", icon: Users },
  ],
};
export function useNav(): NavItem[] {
  const role = useMe().data?.user.role;
  return role ? (NAV_BY_ROLE[role] ?? []) : [];
}

/** Plain-language definitions of the terms used on every screen (text in meta.json). */
function GlossaryButton() {
  const terms = Object.entries(meta.glossary as Record<string, string>);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-[13px] text-secondary-foreground hover:bg-accent"
          aria-label="Glossary"
        >
          <BookOpen className="size-4" />
          <span className="hidden 2xl:inline">Glossary</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Glossary</DialogTitle>
          <DialogDescription>What the terms on these screens mean.</DialogDescription>
        </DialogHeader>
        <dl className="space-y-3 text-[14px]" data-testid="glossary">
          {terms.map(([t, d]) => (
            <div key={t}>
              <dt className="font-semibold">{t}</dt>
              <dd className="text-muted-foreground">{d}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

/** Where each role starts after signing in. */
const HOME: Record<string, { tab: Tab }> = {
  rm: { tab: "home" },
  supervisor: { tab: "home" },
  viewer: { tab: "home" },
  executive: { tab: "home" },
  admin: { tab: "upload" },
};
function useRoleHome() {
  const me = useMe().data;
  const { s, set } = useSignal();
  const nav = useNav();
  const userId = me?.user.id;
  const role = me?.user.role;
  useEffect(() => {
    const home = role ? HOME[role] : undefined;
    // not when the page was reloaded on a screen: the user stays where they were
    if (userId && home && !consumeOpenedOnScreen()) set(home);
    // once per signed-in user, not on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);
  // a screen outside this role's menu (for example a restored address) goes back to the role's home
  const allowed =
    nav.some((n) => n.key === s.tab) ||
    (s.tab === "profile" && (role === "rm" || role === "supervisor"));
  useEffect(() => {
    const home = role ? HOME[role] : undefined;
    if (home && nav.length && !allowed) set(home);
  }, [allowed, role, nav.length, set]);
}

export function Shell({ children }: { children: ReactNode }) {
  const { s, set } = useSignal();
  const nav = useNav();
  const role = useMe().data?.user.role;
  const customerData = role !== "admin"; // the IT Administrator has no customer or summary data
  useRoleHome();
  const go = (t: Tab) => {
    set({ tab: t, drawer: false });
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  };
  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[72px] print:!hidden flex-col bg-navy text-navy-foreground md:flex xl:w-[232px]">
        <div className="px-5 pt-6 pb-5 max-xl:px-3">
          <img
            src="/brand/bancabc-logo-white-ring.png"
            alt="BancABC"
            className="hidden w-[168px] max-w-full xl:block"
          />
          <img
            src="/brand/bancabc-symbol.png"
            alt="BancABC"
            className="mx-auto size-10 xl:hidden"
          />
          <div className="mt-2 hidden text-[12px] font-medium tracking-wide text-navy-muted xl:block">
            SIGNAL customer intelligence
          </div>
        </div>
        <div className="mx-5 border-t border-navy-line max-xl:mx-3" />
        <nav className="mt-2 flex flex-col gap-1 px-3" aria-label={meta.labels.Shell_3}>
          {nav.map((n) => (
            <Button
              variant="unstyled"
              size="unstyled"
              key={n.key}
              onClick={() => go(n.key)}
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
            </Button>
          ))}
        </nav>
      </aside>
      <div className="md:pl-[72px] xl:pl-[232px] print:!pl-0">
        <header className="z-20 border-b md:sticky md:top-0 border-border bg-card print:hidden">
          <div className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 md:px-8">
            <img src="/brand/bancabc-symbol.png" alt="BancABC" className="size-8 md:hidden" />
            <div className="ml-auto flex flex-wrap items-center gap-2 md:gap-3">
              <RoleSwitch />
              <DataSwitch />
              <GlossaryButton />
              <UserMenu />
            </div>
          </div>
          <nav
            aria-label="Menu"
            className="flex gap-1 overflow-x-auto border-t border-border px-2 py-1.5 md:hidden"
            data-testid="mobile-nav"
          >
            {nav.map((n) => (
              <button
                type="button"
                key={n.key}
                onClick={() => go(n.key)}
                aria-current={s.tab === n.key ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium",
                  s.tab === n.key
                    ? "bg-primary text-primary-foreground"
                    : "text-secondary-foreground",
                )}
              >
                <n.icon className="size-4" />
                {n.label}
              </button>
            ))}
          </nav>
        </header>
        <main className="mx-auto max-w-[1360px] px-4 pt-6 pb-28 md:px-8 md:pt-8">
          {customerData && <KeepSelectionInDataset />}
          {children}
        </main>
        <AssistantWidget />
      </div>
    </div>
  );
}
