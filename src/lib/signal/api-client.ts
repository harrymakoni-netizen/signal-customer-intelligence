// Browser-side client for the SIGNAL API (src/server/api.ts), via React Query.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export interface GateTrace {
  name: string;
  passed: boolean | null;
  detail: string;
}
export interface WorkRowApi {
  pid: string;
  rank_usd: number;
  rank_raw: number;
  action: string;
  reason: string;
  rule_id: string;
  suggested_product: string | null;
  risk_band: string;
  early_warning: boolean;
  recency: number;
  med_gap: number | null;
  iqr_gap: number | null;
  gap_excess: number;
  overdue_ratio: number;
  evidence: "Adequate" | "Limited" | "Insufficient";
  segment: string | null;
  branch: string | null;
  tier_segment: string | null;
  consistency: string;
  n_products: number | null;
  usd_value_90: number | null;
  raw_value_90: number;
  gates: GateTrace[];
  experimental: string[];
}
export interface WorklistPage {
  total: number;
  page: number;
  size: number;
  rows: WorkRowApi[];
}
export interface SummaryApi {
  engine_version: string;
  as_of: string;
  eligible: number;
  actions: Record<string, number>;
  early_warning: number;
  decision_store: "sqlite" | "memory";
}
export interface DecisionApi {
  id: number;
  ts: string;
  pid: string;
  action_shown: string;
  decision: "approve" | "reject" | "defer";
  reason: string;
  staff_name: string;
  rule_id: string;
  engine_version: string;
}
export interface WorklistParams {
  action?: string;
  risk_band?: string;
  segment?: string;
  early_warning?: string;
  q?: string;
  order: "usd" | "raw";
  page: number;
  size: number;
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return (await r.json()) as T;
}

const qs = (o: Record<string, string | number | undefined>) =>
  new URLSearchParams(
    Object.entries(o)
      .filter(([, v]) => v !== undefined && v !== "" && v !== "all")
      .map(([k, v]) => [k, String(v)]),
  ).toString();

export const useSummary = () =>
  useQuery({
    queryKey: ["summary"],
    queryFn: () => getJson<SummaryApi>("/api/summary"),
    staleTime: 60_000,
  });

export const useWorklist = (p: WorklistParams) =>
  useQuery({
    queryKey: ["worklist", p],
    queryFn: () => getJson<WorklistPage>(`/api/worklist?${qs({ ...p })}`),
    placeholderData: (prev) => prev,
  });

/** The engine row for one customer (null when not on the worklist). */
export const useWorkRow = (pid: string) =>
  useQuery({
    queryKey: ["workrow", pid],
    queryFn: async () => {
      const page = await getJson<WorklistPage>(`/api/worklist?${qs({ q: pid, size: 200 })}`);
      return page.rows.find((r) => r.pid === pid) ?? null;
    },
    enabled: /^C-\d{5}$/.test(pid),
  });

export const useDecisions = (pid?: string, limit = 200) =>
  useQuery({
    queryKey: ["decisions", pid ?? "all", limit],
    queryFn: () =>
      getJson<{ store: string; decisions: DecisionApi[] }>(`/api/decisions?${qs({ pid, limit })}`),
  });

export function useRecordDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      pid: string;
      action_shown: string;
      decision: DecisionApi["decision"];
      reason: string;
      staff_name: string;
    }) => {
      const r = await fetch("/api/decisions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `failed (${r.status})`);
      return j as { decision: DecisionApi; store: string };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["decisions"] }),
  });
}

const STAFF_KEY = "signal-staff-name";
export function loadStaffName(): string {
  try {
    return localStorage.getItem(STAFF_KEY) ?? "";
  } catch {
    return "";
  }
}
export function saveStaffName(name: string) {
  try {
    localStorage.setItem(STAFF_KEY, name);
  } catch {
    /* storage unavailable: the name just isn't remembered */
  }
}
