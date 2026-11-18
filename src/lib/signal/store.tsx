import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { DEFAULT_AS_OF, DEFAULT_DATASET, FEATURED_ID, meta, type ActionKind } from "./data";

/** The three tabs, plus the audit log (supervisor) and data intake screens (not tabs). */
export type Tab =
  "audit" | "rhythm" | "actions" | "management" | "unlocks" | "auditlog" | "intake" | "upload";
export interface ActionFilters {
  action: ActionKind | "all";
  risk_band: string;
  segment: string;
  tier: string;
  early_warning: "all" | "true";
  behaviour_segment: string;
  search: string;
}
export const EMPTY_FILTERS: ActionFilters = {
  action: "all",
  risk_band: "all",
  segment: "all",
  tier: "all",
  early_warning: "all",
  behaviour_segment: "all",
  search: "",
};

// View state lives in memory only. Staff decisions are stored server-side through the API
// (SQLite locally, in-memory in demo mode) under the signed-in identity; the browser stores nothing.
function initial() {
  return {
    tab: "audit" as Tab,
    dataset: DEFAULT_DATASET as string, // header selectors; every view reads this dataset and date
    asOf: DEFAULT_AS_OF as string,
    selected: FEATURED_ID as string,
    selectedDataset: DEFAULT_DATASET as string, // the dataset `selected` belongs to
    drawer: false,
    k: meta.initial.k,
    auditSearch: "",
    auditPage: 0,
    period: meta.initial.period,
    metricK: meta.initial.metricK,
    filters: EMPTY_FILTERS,
    valueMode: "usd" as "raw" | "usd",
    actionPage: 0,
    actionsView: "worklist" as "worklist" | "plan" | "winback" | "pilot" | "sandbox" | "log",
  };
}
type State = ReturnType<typeof initial>;
const Ctx = createContext<{
  s: State;
  set: (p: Partial<State>) => void;
  reset: () => void;
  open: (id: string) => void;
} | null>(null);

export function SignalProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState(initial);
  const set = useCallback((p: Partial<State>) => setS((o) => ({ ...o, ...p })), []);
  return (
    <Ctx.Provider
      value={{
        s,
        set,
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
