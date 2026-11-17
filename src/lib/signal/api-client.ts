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
  what_would_change?: string[];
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
  decision_store?: "sqlite" | "memory" | "postgres";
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
    uploaded?: boolean;
  }[];
}
export interface CustomerApi {
  meta: ApiMeta;
  pid: string;
  info: { segment: string | null; branch: string | null; currency: string | null };
  decision: WorkRowApi | null;
  rhythm: RhythmApi | null;
  timeline: TimelineApi[] | null;
  module_evidence?: string[];
  audit: {
    pid: string;
    currency: string;
    native_total: number;
    raw_rank: number;
    usd_total: number;
    usd_rank: number;
  } | null;
}
export type Role = "viewer" | "rm" | "supervisor" | "admin";
export interface Me {
  user: { id: string; username: string; display_name: string; role: Role };
  store: "sqlite" | "memory" | "postgres";
  users_source?: "sqlite" | "env" | "none" | "postgres";
}
export interface DecisionApi {
  id: number;
  ts: string;
  dataset: string;
  as_of: string;
  pid: string;
  action_shown: string;
  decision: "approve" | "reject" | "defer" | "propose";
  reason: string;
  status: "final" | "pending_approval" | "approved" | "rejected";
  user_id: string;
  username: string;
  display_name: string;
  role: Role;
  reviewed_by: string | null;
  reviewed_name: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
  rule_id: string;
  engine_version: string;
}
export interface AuditEventApi {
  id: number;
  ts: string;
  user_id: string | null;
  username: string | null;
  role: string | null;
  ip_hash: string;
  event: string;
  pid: string | null;
  details: string;
}
export interface UserApi {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  active: boolean;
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

/** Signals the app that the session ended (401): the login page is shown again. */
export const SESSION_ENDED = "signal:session-ended";
function checkAuth(r: Response) {
  if (r.status === 401 && typeof window !== "undefined")
    window.dispatchEvent(new Event(SESSION_ENDED));
}
async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "same-origin" });
  checkAuth(r);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return (await r.json()) as T;
}
function csrfToken(): string {
  if (typeof document === "undefined") return "";
  const m = /(?:^|;\s*)signal_csrf=([^;]+)/.exec(document.cookie);
  return m ? decodeURIComponent(m[1]!) : "";
}
/** State-changing request: JSON body plus the X-CSRF-Token header (double submit). */
export async function send<T>(url: string, body: unknown = {}): Promise<T> {
  const r = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "x-csrf-token": csrfToken() },
    body: JSON.stringify(body),
  });
  if (r.status === 401 && !url.endsWith("/auth/login")) checkAuth(r);
  const j = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new Error(j.error ?? `failed (${r.status})`);
  return j as T;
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

export interface IntakeApi {
  meta: ApiMeta;
  dataset: string;
  description: string;
  engineering_test_only: boolean;
  validation: {
    status: string;
    errors: string[];
    warnings: string[];
    rows: number;
    customers: number;
    customers_in_customer_file?: number;
    date_range: [string, string];
    duplicate_txn_ids: number;
    missing_or_nonpositive_fx_rates?: number;
    rate_date_mismatches?: number;
    usd_reconciliation?: { max_abs_diff: number; rows_over_0_01: number } | string | null;
    activity_rows: number;
    bank_initiated_rows: number;
    unknown_type_rows: number;
    unknown_codes: Record<string, Record<string, number>>;
  } | null;
  capabilities: Record<string, Capability>;
  dates: Record<string, string | null>;
  date_sources: Record<string, string>;
  mapping: {
    transactions_file: string;
    customers_file: string | null;
    transaction_columns: { canonical: string; source: string }[];
    customer_columns: { canonical: string; source: string }[];
  };
}
export const useIntake = (s: Scope) =>
  useQuery({
    queryKey: ["intake", s],
    queryFn: () => getJson<IntakeApi>(`${base(s)}/intake`),
    staleTime: Infinity,
  });

/** Everything about one customer at a scoring date: decision trace, rhythm, timeline, audit row. */
export const useCustomer = (s: Scope, pid: string) =>
  useQuery({
    queryKey: ["customer", s, pid],
    queryFn: async () => {
      const r = await fetch(`${base(s)}/customer/${encodeURIComponent(pid)}`);
      checkAuth(r);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`customer ${pid}: ${r.status}`);
      return (await r.json()) as CustomerApi;
    },
    enabled: /^C-\d{5}$/.test(pid),
    placeholderData: (prev) => prev,
    staleTime: Infinity,
  });

/** The signed-in user, or null when signed out. */
export const useMe = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const r = await fetch("/api/v1/auth/me", { credentials: "same-origin" });
      if (r.status === 401) return null;
      if (!r.ok) throw new Error(`me: ${r.status}`);
      return (await r.json()) as Me;
    },
    staleTime: 60_000,
    retry: false,
  });

/** Drop every cached response, keep the "me" query (observed by the auth gate) and mark it signed out. */
export function endSession(qc: ReturnType<typeof useQueryClient>) {
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
  qc.setQueryData(["me"], null);
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { username: string; password: string }) => send<Me>("/api/v1/auth/login", b),
    onSuccess: (me) => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      qc.setQueryData(["me"], me);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => send<{ ok: true }>("/api/v1/auth/logout"),
    onSettled: () => endSession(qc),
  });
}

/** Decision-store mode: "memory" means demo mode (decisions are not saved). */
export const useStoreMode = () => {
  const me = useMe();
  return { ...me, data: me.data?.store };
};

export const useDecisions = (s: Scope, f: { pid?: string; status?: string; limit?: number } = {}) =>
  useQuery({
    queryKey: ["decisions", s, f],
    queryFn: () =>
      getJson<{ store: string; decisions: DecisionApi[] }>(
        `${base(s)}/decisions?${qs({ ...f, limit: f.limit ?? 200 })}`,
      ),
  });

export function useRecordDecision(s: Scope) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      pid: string;
      action_shown: string;
      decision: DecisionApi["decision"];
      reason: string;
    }) => send<{ decision: DecisionApi; store: string }>(`${base(s)}/decisions`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["decisions"] }),
  });
}

export function useReviewDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { id: number; decision: "approve" | "reject"; reason: string }) =>
      send<{ decision: DecisionApi }>(`/api/v1/decisions/${b.id}/review`, {
        decision: b.decision,
        reason: b.reason,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["decisions"] }),
  });
}

export const useAuditLog = (f: { event?: string; username?: string; limit?: number }) =>
  useQuery({
    queryKey: ["audit-log", f],
    queryFn: () =>
      getJson<{ store: string; events: AuditEventApi[] }>(`/api/v1/audit-log?${qs({ ...f })}`),
  });

export const useUsers = () =>
  useQuery({
    queryKey: ["users"],
    queryFn: () => getJson<{ users_source: string; users: UserApi[] }>("/api/v1/admin/users"),
  });

export function useUserAdmin() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["users"] });
  return {
    create: useMutation({
      mutationFn: (b: { username: string; display_name: string; role: Role }) =>
        send<{ user: UserApi; generated_password?: string }>("/api/v1/admin/users", b),
      onSuccess: done,
    }),
    setActive: useMutation({
      mutationFn: (b: { id: string; active: boolean }) =>
        send<{ user: UserApi }>(
          `/api/v1/admin/users/${encodeURIComponent(b.id)}/${b.active ? "reactivate" : "deactivate"}`,
        ),
      onSuccess: done,
    }),
    reset: useMutation({
      mutationFn: (id: string) =>
        send<{ user: UserApi; generated_password?: string }>(
          `/api/v1/admin/users/${encodeURIComponent(id)}/reset-password`,
        ),
      onSuccess: done,
    }),
  };
}
