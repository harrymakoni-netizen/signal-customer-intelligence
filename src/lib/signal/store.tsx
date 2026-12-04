import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { DEFAULT_AS_OF, DEFAULT_DATASET, FEATURED_ID, meta, type ActionKind } from "./data";

/** The three tabs, plus the audit log (supervisor) and data intake screens (not tabs). */
export type Tab =
  | "home"
  | "profile"
  | "audit"
  | "rhythm"
  | "actions"
  | "management"
  | "unlocks"
  | "auditlog"
  | "intake"
  | "upload"
  | "settings"
  | "users"
  | "reports"
  | "scenarios"
  | "winback"
  | "wabot";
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
    tab: "home" as Tab, // each role's home screen; screens outside the role's menu redirect there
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
    profilePid: "" as string, // the customer profile page (Relationship and Branch Managers)
    profileBack: "home" as Tab, // where "Back" returns to
    profileAuto: "" as "" | "case" | "draft", // a demo scenario can open the profile with the case note or a draft ready
    profileList: [] as string[], // customers in the list the profile was opened from (Previous / Next)
  };
}
type State = ReturnType<typeof initial>;
const Ctx = createContext<{
  s: State;
  set: (p: Partial<State>) => void;
  reset: () => void;
  open: (id: string) => void;
} | null>(null);

/**
 * The current screen is kept in the address (#rhythm), so a reload or a browser restart after a crash returns
 * to the same screen instead of the sign-in home. Navigation state only: no identity, no data. Screens that
 * depend on the role (Management, audit log, upload) are not restored from the address.
 */
const RESTORABLE: Tab[] = ["home", "audit", "rhythm", "actions", "unlocks", "intake"];
const startTab = ((): Tab | null => {
  if (typeof window === "undefined") return null;
  const t = window.location.hash.slice(1) as Tab;
  return RESTORABLE.includes(t) ? t : null;
})();
let restorePending = startTab !== null;
/**
 * True once, for the first sign-in after the page was opened (or reloaded) on a specific screen: the role home
 * screen must not override it. Later sign-ins on the same page go to their home screen as usual.
 */
export const consumeOpenedOnScreen = () => {
  const was = restorePending;
  restorePending = false;
  return was;
};

export function SignalProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState(initial);
  const set = useCallback((p: Partial<State>) => setS((o) => ({ ...o, ...p })), []);
  useEffect(() => {
    if (startTab) setS((o) => ({ ...o, tab: startTab }));
  }, []);
  useEffect(() => {
    if (RESTORABLE.includes(s.tab)) window.history.replaceState(null, "", `#${s.tab}`);
    else if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
  }, [s.tab]);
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
