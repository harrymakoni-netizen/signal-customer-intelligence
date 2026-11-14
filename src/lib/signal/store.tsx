import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { FEATURED_ID, meta, type ActionKind } from "./data";

export type Tab = "audit" | "rhythm" | "actions";
export interface Decision {
  ts: string;
  customer: string;
  decision: "Accepted" | "Revised" | "Dismissed";
  action: ActionKind;
  reason: string;
}
export interface ActionFilters {
  action: ActionKind | "all";
  priority: string;
  tier: string;
  evidence: string;
  branch: string;
  segment: string;
  search: string;
}
export const EMPTY_FILTERS: ActionFilters = {
  action: "all",
  priority: "all",
  tier: "all",
  evidence: "all",
  branch: "all",
  segment: "all",
  search: "",
};

function initial() {
  return {
    tab: "audit" as Tab,
    selected: FEATURED_ID as string,
    drawer: false,
    k: meta.initial.k,
    auditSearch: "",
    auditPage: 0,
    period: meta.initial.period,
    metricK: meta.initial.metricK,
    filters: EMPTY_FILTERS,
    valueMode: "usd" as "raw" | "usd",
    sort: { key: "policy", dir: 1 } as { key: string; dir: 1 | -1 },
    actionPage: 0,
    decisions: [] as Decision[],
  };
}
type State = ReturnType<typeof initial>;
const Ctx = createContext<{
  s: State;
  set: (p: Partial<State>) => void;
  reset: () => void;
  open: (id: string) => void;
  storageError: boolean;
} | null>(null);

export function SignalProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState(initial);
  const [loaded, setLoaded] = useState(false);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(meta.storageKey) ?? "[]");
      if (Array.isArray(stored)) {
        const decisions = stored.filter(
          (d): d is Decision =>
            !!d &&
            typeof d.ts === "string" &&
            typeof d.customer === "string" &&
            typeof d.reason === "string" &&
            meta.decisionOptions.some((o) => o.value === d.decision) &&
            meta.actionKinds.includes(d.action),
        );
        setS((o) => ({ ...o, decisions }));
      }
    } catch {
      setStorageError(true);
    }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(meta.storageKey, JSON.stringify(s.decisions));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [s.decisions, loaded]);
  const set = (p: Partial<State>) => setS((o) => ({ ...o, ...p }));
  return (
    <Ctx.Provider
      value={{
        s,
        set,
        storageError,
        reset: () => setS(initial()),
        open: (id) => set({ selected: id, drawer: true }),
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
export function useSignal() {
  const c = useContext(Ctx);
  if (!c) throw new Error("SignalProvider missing");
  return c;
}
