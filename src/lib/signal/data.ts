// View helpers over API v1 responses. All data comes from the engine through the API
// (src/server/api-v1.ts); only UI text and configuration live in meta.json.
import meta from "@/data/meta.json";
export { meta };

export type Ccy = "USD" | "EUR" | "GBP" | "ZAR" | "ZWG";
export type Evidence = "Adequate" | "Limited" | "Insufficient";
export type ActionKind = "Help" | "Service first" | "Sell" | "Investigate" | "Wait";
export type Priority = "High" | "Elevated" | "Watch" | "Normal";

export const CURRENCIES = meta.currencies as Ccy[];
export const FEATURED_ID = meta.featuredId;
export const ABSTAIN_ID = meta.abstainId;
export const ACTION_KINDS = meta.actionKinds as ActionKind[];
export const DEFAULT_DATASET = "bancabc_2026";
export const DEFAULT_AS_OF = "2026-08-01";
export const SLOPE_MOVERS = 12;

// ---------- dates and formatting ----------
export const dayOf = (iso: string) =>
  Math.round((Date.parse(iso + "T00:00:00Z") - Date.parse(meta.day0 + "T00:00:00Z")) / 864e5);
export const fmtDay = (d: number) =>
  new Date(new Date(meta.day0 + "T00:00:00Z").getTime() + d * 864e5).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
export const fmtIso = (iso: string) => fmtDay(dayOf(iso));
export const fmt = (n: number, dp = 0) =>
  n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const fmtPct = (n: number | null, dp = 1) =>
  n === null ? "Unavailable" : `${(n * 100).toFixed(dp)}%`;

// ---------- Tab 1 ----------
export interface AuditRow {
  pid: string;
  currency: Ccy;
  native_total: number;
  raw_rank: number;
  usd_total: number;
  usd_rank: number;
}
export interface MixEntry {
  ccy: string;
  n: number;
  pct: number;
}
export interface AuditApi {
  meta: ApiMeta;
  enabled: boolean;
  reason?: string;
  window: [string, string];
  customers: number;
  exceptions: number;
  checks: { check: string; result: string; rows: number; status: string }[];
  quality_note: string;
  tie_break: string;
  k: number;
  topk: {
    common: number;
    replaced: number;
    replaced_pct: number;
    raw_mix: MixEntry[];
    usd_mix: MixEntry[];
  };
  raw: AuditRow[];
  usd: AuditRow[];
  movers: AuditRow[];
}
/** Tab 1 caption: the share of top-K membership replaced, from the same overlap figures as the KPIs. */
export function membershipCaption(k: number, replaced: number, replacedPct: number) {
  return `${replaced} of ${k} (${Math.round(replacedPct)}%) is the share of top-${k} list membership replaced after USD conversion, not an accuracy figure.`;
}

// ---------- API meta ----------
export interface Capability {
  enabled: boolean;
  detail: string;
}
export interface ApiMeta {
  engine_version: string;
  dataset: string;
  as_of: string;
  generated_at: string;
  capabilities: Record<string, Capability>;
  engineering_test_only?: boolean;
}

// ---------- Tab 2: evaluation ----------
interface PeriodApi {
  role: string;
  as_of: string;
  window_end: string;
  evaluated: boolean;
  eligible: number;
  evaluated_n: number;
  prevalence: number | null;
  evidence: Record<Evidence, number>;
  abstention: number | null;
  reactivation_group: number;
}
interface RankingApi {
  key: string;
  ranking: string;
  source: "engine" | "published";
  pr_auc: number;
  evaluated: number;
  coverage: number;
  abstention_rate: number;
  values: Record<
    string,
    { precision: number; ci_low: number; ci_high: number; lift: number } | null
  >;
}
export interface EvaluationApi {
  meta: ApiMeta;
  periods: PeriodApi[];
  precision_k: number[];
  rule_rankings: RankingApi[];
  published_models: {
    source: string;
    models: RankingApi[];
    calibration_bins: { bin: number; mean_pred: number; observed: number; n: number }[];
    brier: number;
    gate1: { recency_only_xgb: number; recency_plus_personal_timing_xgb: number };
  } | null;
}

const PERIOD_KEY: Record<string, string> = {
  train: "train",
  validation: "validation",
  test: "test",
  evidence_demo: "demo",
};
const PERIOD_LABEL: Record<string, string> = {
  train: "Training",
  validation: "Validation",
  test: "Test",
  evidence_demo: "Evidence demo",
};
const METHOD_LABEL: Record<string, string> = {
  recency: "Recency rule (primary)",
  raw: "Raw native value priority",
  usd: "USD value priority",
  rhythm: "Personal rhythm rule (gap excess)",
  model: "XGBoost with rhythm features (chosen on validation)",
  ablation: "Logistic regression without rhythm features (ablation)",
};

export interface Period {
  key: string;
  label: string;
  role: string;
  score: number;
  end: number;
  cutoff: string;
  windowEnd: string;
  evaluated: boolean;
  eligible: number;
  prevalence: number | null;
  evidence: Record<Evidence, number>;
  abstention: number;
  reactivation: number;
}
export interface Method {
  key: string;
  label: string;
  ranking: string;
  prAuc: number;
  evaluated: number;
  coverage: number;
  values: Record<string, { precision: number; ciLow: number; ciHigh: number; lift: number } | null>;
}

export function evaluationView(e: EvaluationApi) {
  const periods: Period[] = e.periods.map((p) => ({
    key: PERIOD_KEY[p.role] ?? p.role,
    label: PERIOD_LABEL[p.role] ?? p.role,
    role: p.role,
    score: dayOf(p.as_of),
    end: dayOf(p.window_end),
    cutoff: p.as_of,
    windowEnd: p.window_end,
    evaluated: p.evaluated,
    eligible: p.eligible,
    prevalence: p.prevalence,
    evidence: p.evidence,
    abstention: p.abstention ?? 0,
    reactivation: p.reactivation_group,
  }));
  const toMethod = (r: RankingApi): Method => ({
    key: r.key,
    label: METHOD_LABEL[r.key] ?? r.ranking,
    ranking: r.ranking,
    prAuc: r.pr_auc,
    evaluated: r.evaluated,
    coverage: r.coverage,
    values: Object.fromEntries(
      Object.entries(r.values).map(([k, v]) => [
        k,
        v && { precision: v.precision, ciLow: v.ci_low, ciHigh: v.ci_high, lift: v.lift },
      ]),
    ),
  });
  const pm = e.published_models;
  const methods = [...e.rule_rankings.map(toMethod), ...(pm?.models ?? []).map(toMethod)];
  const test = periods.find((p) => p.role === "test");
  const g = pm?.gate1;
  const gain = g ? g.recency_plus_personal_timing_xgb - g.recency_only_xgb : null;
  return {
    periods,
    methods,
    metricK: e.precision_k,
    calibration: (pm?.calibration_bins ?? []).map((b) => ({
      bin: b.bin,
      meanPred: b.mean_pred,
      observed: b.observed,
      n: b.n,
    })),
    brier: pm?.brier ?? null,
    modelSource: pm?.source ?? null,
    gate:
      g && gain !== null
        ? `Gate 1 (published, full cohort) not passed. On the untouched test date, personal timing added ${gain >= 0 ? "+" : ""}${gain.toFixed(3)} PR-AUC over recency (${g.recency_only_xgb.toFixed(3)} → ${g.recency_plus_personal_timing_xgb.toFixed(3)}). The worklist ranks risk by recency; personal timing is shown as evidence.`
        : null,
    reactivation: test
      ? `${fmt(test.reactivation)} customers already silent 90+ days at the test scoring date are reported separately as a reactivation group.`
      : null,
    footnote: `Value rankings optimise transaction value, not inactivity.${
      pm
        ? ` The XGBoost gain is treated as unproven: recent-count features partly reflect fixed transaction totals in this extract. Probabilities are hidden until recalibrated (Brier ${pm.brier.toFixed(3)}).`
        : ""
    }`,
    missingNote:
      "Outcome metrics were supplied for the test scoring date only (metrics_table.csv); other periods show them as unavailable.",
    abstentionLabel: "Abstention (shown as 'Insufficient evidence', never as zero risk)",
    legend: [
      "Qualifying event",
      "Observed after scoring date (not used by model)",
      "Usual gap (median ± IQR)",
      "Elapsed silence",
    ],
    timeline: { beforeDays: 274, afterDays: 90, ticks: 6 },
  };
}
export type EvaluationView = ReturnType<typeof evaluationView>;
export const metricAt = (m: Method, k: number) => m.values[String(k)] ?? null;

// ---------- customers ----------
export interface Txn {
  day: number;
  type: string;
  currency: string;
  amount: number;
  usd: number | null;
  rate: number | null;
  channel: string | null;
  qualifying: boolean;
  afterTestCutoff: boolean;
}
export interface TimelineApi {
  date: string;
  type: string;
  currency: string;
  amount_native: number;
  usd: number | null;
  rate: number | null;
  channel: string | null;
  qualifying: boolean;
  after_test_cutoff: boolean;
}
export const toTxns = (t: TimelineApi[] | null): Txn[] | null =>
  t
    ? t.map((x) => ({
        day: dayOf(x.date),
        type: x.type,
        currency: x.currency,
        amount: x.amount_native,
        usd: x.usd,
        rate: x.rate,
        channel: x.channel,
        qualifying: x.qualifying,
        afterTestCutoff: x.after_test_cutoff,
      }))
    : null;

export interface RhythmApi {
  last: string;
  first: string;
  n_total: number;
  recency: number;
  span: number;
  med_gap: number | null;
  iqr_gap: number | null;
  eligible: boolean;
  evidence: Evidence;
  segment: string | null;
  branch: string | null;
}
export interface DecisionApi {
  recency: number;
  med_gap: number | null;
  iqr_gap: number | null;
  n_total: number;
  span: number;
  evidence: Evidence;
  risk_band: string;
}
export interface Rhythm {
  source: "snapshot" | "worklist";
  last: number;
  first: number | null;
  count: number;
  recency: number;
  span: number;
  median: number | null;
  iqr: number | null;
  evidence: Evidence;
  eligible: boolean;
  riskBand: Priority | null; // only the test-date worklist assigns recency priority
}
/** Rhythm at a scoring date: the engine's snapshot when exported, else the worklist row (test date only). */
export function rhythmOf(
  r: RhythmApi | null,
  d: DecisionApi | null,
  scoreDay: number,
  isTest: boolean,
): Rhythm | null {
  const w = isTest ? d : null;
  if (r)
    return {
      source: "snapshot",
      last: dayOf(r.last),
      first: dayOf(r.first),
      count: r.n_total,
      recency: r.recency,
      span: r.span,
      median: r.med_gap,
      iqr: r.iqr_gap,
      eligible: r.eligible,
      evidence: r.evidence,
      riskBand: (w?.risk_band as Priority) ?? null,
    };
  if (w)
    return {
      source: "worklist",
      last: scoreDay - w.recency,
      first: null,
      count: w.n_total,
      recency: w.recency,
      span: w.span,
      median: w.med_gap,
      iqr: w.iqr_gap,
      eligible: true,
      evidence: w.evidence,
      riskBand: w.risk_band as Priority,
    };
  return null;
}

export function downloadCsv(name: string, rows: (string | number)[][]) {
  const body = [
    `# ${meta.csvSource}`,
    ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")),
  ].join("\n");
  const url = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
