// Browser-side client for SIGNAL API v1 (src/server/api-v1.ts), via React Query.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  ApiMeta,
  AuditApi,
  Capability,
  DecisionApi as DecisionCore,
  EvaluationApi,
  Evidence,
  RhythmApi,
  TimelineApi,
} from "./data";

export interface GateTrace {
  name: string;
  passed: boolean | null;
  detail: string;
}
export interface WorkRowApi extends DecisionCore {
  pid: string;
  rank_usd: number;
  rank_raw: number;
  action: string;
  reason: string;
  rule_id: string;
  suggested_product: string | null;
  early_warning: boolean;
  gap_excess: number;
  overdue_ratio: number;
  evidence: Evidence;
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
  meta: ApiMeta;
  total: number;
  page: number;
  size: number;
  rows: WorkRowApi[];
}
export interface SummaryApi {
  meta: ApiMeta;
  engine_version: string;
  as_of: string;
  role: string;
  engineering_test_only: boolean;
  eligible: number;
  reactivation_group: number;
  actions: Record<string, number>;
  early_warning: number;
  sell_products: Record<string, number>;
  evidence_mix: Record<string, number>;
  capabilities: Record<string, Capability>;
  dates: Record<string, string | null>;
  display_customers: string[];
  named_examples: string[];
  segments: string[];
  tiers: string[];
  decision_store?: "sqlite" | "memory";
}
export interface IndexApi {
  meta: { engine_version: string; generated_at: string };
  default_dataset: string;
  datasets: {
    name: string;
    engineering_test_only: boolean;
    engine_version: string;
    capabilities: Record<string, Capability>;
    default_as_of: string;
    dates: { as_of: string; role: string }[];
  }[];
}
export interface CustomerApi {
  meta: ApiMeta;
  pid: string;
  info: { segment: string | null; branch: string | null; currency: string | null };
  decision: WorkRowApi | null;
  rhythm: RhythmApi | null;
  timeline: TimelineApi[] | null;
  audit: {
    pid: string;
    currency: string;
    native_total: number;
    raw_rank: number;
    usd_total: number;
    usd_rank: number;
  } | null;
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
  tier?: string;
  early_warning?: string;
  q?: string;
  order: "usd" | "raw";
  page: number;
  size: number;
}
export interface Scope {
  dataset: string;
  asOf: string;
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
const base = (s: Scope) => `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}`;

export const useIndex = () =>
  useQuery({
    queryKey: ["index"],
    queryFn: () => getJson<IndexApi>("/api/v1/datasets"),
    staleTime: Infinity,
  });

export const useSummary = (s: Scope) =>
  useQuery({
    queryKey: ["summary", s],
    queryFn: () => getJson<SummaryApi>(`${base(s)}/summary`),
    staleTime: 60_000,
  });

export const useAudit = (s: Scope, k: number) =>
  useQuery({
    queryKey: ["audit", s, k],
    queryFn: () => getJson<AuditApi>(`${base(s)}/audit?k=${k}`),
    placeholderData: (prev) => prev,
    staleTime: Infinity,
  });

export const useEvaluation = (s: Scope) =>
  useQuery({
    queryKey: ["evaluation", s],
    queryFn: () => getJson<EvaluationApi>(`${base(s)}/evaluation`),
    staleTime: Infinity,
  });

export const useWorklist = (s: Scope, p: WorklistParams) =>
  useQuery({
    queryKey: ["worklist", s, p],
    queryFn: () => getJson<WorklistPage>(`${base(s)}/worklist?${qs({ ...p })}`),
    placeholderData: (prev) => prev,
  });

/** Everything about one customer at a scoring date: decision trace, rhythm, timeline, audit row. */
export const useCustomer = (s: Scope, pid: string) =>
  useQuery({
    queryKey: ["customer", s, pid],
    queryFn: async () => {
      const r = await fetch(`${base(s)}/customer/${encodeURIComponent(pid)}`);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`customer ${pid}: ${r.status}`);
      return (await r.json()) as CustomerApi;
    },
    enabled: /^C-\d{5}$/.test(pid),
    placeholderData: (prev) => prev,
    staleTime: Infinity,
  });

/** Decision-store mode (decisions are still recorded on the unversioned API until roles land). */
export const useStoreMode = () =>
  useQuery({
    queryKey: ["store-mode"],
    queryFn: async () =>
      (await getJson<{ decision_store: "sqlite" | "memory" }>("/api/summary")).decision_store,
    staleTime: 60_000,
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
