// Adapts the pipeline-output JSON in src/data (built by scripts/build_data.py from outputs/).
// Every customer row shown in the app comes from these files; nothing is generated here.
import meta from "@/data/meta.json";
import audit from "@/data/audit.json";
import auditRankings from "@/data/audit_rankings.json";
import evaluation from "@/data/evaluation.json";
import worklist from "@/data/worklist.json";
import transactions from "@/data/transactions.json";
import snapshots from "@/data/snapshots.json";
export { meta, audit, evaluation, worklist };

export type Ccy = "USD" | "EUR" | "GBP" | "ZAR" | "ZWG";
export type Evidence = "Adequate" | "Limited" | "Insufficient";
export type ActionKind = "Help" | "Service first" | "Sell" | "Investigate" | "Wait";
export type Priority = "High" | "Elevated" | "Watch" | "Normal";

export const CURRENCIES = meta.currencies as Ccy[];
export const CUTOFF = meta.cutoffDay;
export const FEATURED_ID = meta.featuredId;
export const ABSTAIN_ID = meta.abstainId;
export const ACTION_KINDS = meta.actionKinds as ActionKind[];

// ---------- Tab 1: audit_rankings.json ----------
export interface AuditRow {
  pid: string;
  currency: Ccy;
  native_total: number;
  raw_rank: number;
  usd_total: number;
  usd_rank: number;
}
export const AUDIT_BY_RAW = (auditRankings as AuditRow[])
  .slice()
  .sort((a, b) => a.raw_rank - b.raw_rank);
export const AUDIT_BY_USD = AUDIT_BY_RAW.slice().sort((a, b) => a.usd_rank - b.usd_rank);
export const AUDIT_BY_ID = new Map(AUDIT_BY_RAW.map((r) => [r.pid, r]));
export const SLOPE_MOVERS = 12;

const mixOf = (rows: AuditRow[]) =>
  CURRENCIES.map((ccy) => {
    const n = rows.filter((r) => r.currency === ccy).length;
    return { ccy, n, pct: rows.length ? (n / rows.length) * 100 : 0 };
  });

export function topK(k: number) {
  const raw = AUDIT_BY_RAW.slice(0, k),
    usd = AUDIT_BY_USD.slice(0, k);
  const rawSet = new Set(raw.map((r) => r.pid)),
    usdSet = new Set(usd.map((r) => r.pid));
  const common = raw.filter((r) => usdSet.has(r.pid)).length;
  return {
    raw,
    usd,
    rawSet,
    usdSet,
    common,
    replaced: k - common,
    replacedPct: ((k - common) / k) * 100,
    rawMix: mixOf(raw),
    usdMix: mixOf(usd),
  };
}

// Tab 1 caption: the share of top-K membership replaced, from the same overlap figures as the KPIs.
export function membershipCaption(k: number) {
  const t = topK(k);
  return `${t.replaced} of ${k} (${Math.round(t.replacedPct)}%) is the share of top-${k} list membership replaced after USD conversion, not an accuracy figure.`;
}

// Rank-shift movers: the customers with the largest |raw_rank − usd_rank| among the
// union of both top-K lists. Ties go to the lower pseudonym so the set is stable.
export function slopeSet(k: number) {
  const { raw, usd } = topK(k);
  const pool = [...new Map([...raw, ...usd].map((r) => [r.pid, r])).values()];
  return pool
    .sort(
      (a, b) =>
        Math.abs(b.raw_rank - b.usd_rank) - Math.abs(a.raw_rank - a.usd_rank) ||
        a.pid.localeCompare(b.pid),
    )
    .slice(0, SLOPE_MOVERS);
}

// ---------- Tab 3: worklist.json (worklist_test.csv as exported) ----------
export interface WorkRow {
  pid: string;
  rankUsd: number;
  rankRaw: number;
  action: ActionKind;
  reason: string;
  riskBand: Priority;
  recency: number;
  medGap: number | null;
  iqrGap: number | null;
  gapExcess: number;
  overdueRatio: number;
  nTotal: number;
  span: number;
  evidence: Evidence;
  tier: string;
  usdValue: number;
  rawValue: number;
  segment: string;
  branch: string;
  province: string;
}
type WTables = Record<keyof typeof worklist.tables, string[]>;
const wt = worklist.tables as WTables;
const tbl = (name: keyof WTables, i: unknown) => wt[name][i as number] ?? "";
export const WORK: WorkRow[] = (worklist.rows as unknown[][]).map((r) => ({
  pid: r[0] as string,
  rankUsd: r[1] as number,
  rankRaw: r[2] as number,
  action: tbl("action", r[3]) as ActionKind,
  reason: tbl("reason", r[4]),
  riskBand: tbl("risk_band", r[5]) as Priority,
  recency: r[6] as number,
  medGap: r[7] as number | null,
  iqrGap: r[8] as number | null,
  gapExcess: r[9] as number,
  overdueRatio: r[10] as number,
  nTotal: r[11] as number,
  span: r[12] as number,
  evidence: tbl("evidence", r[13]) as Evidence,
  tier: tbl("usd_tier", r[14]),
  usdValue: r[15] as number,
  rawValue: r[16] as number,
  segment: tbl("segment", r[17]),
  branch: tbl("branch", r[18]),
  province: tbl("province", r[19]),
}));
export const WORK_BY_USD = WORK.slice().sort((a, b) => a.rankUsd - b.rankUsd);
export const WORK_BY_RAW = WORK.slice().sort((a, b) => a.rankRaw - b.rankRaw);
export const WORK_BY_ID = new Map(WORK.map((w) => [w.pid, w]));
export const BRANCHES = [...wt.branch].sort();
export const SEGMENTS = [...wt.segment].sort();
export const TIERS = meta.tiers.filter((t) => wt.usd_tier.includes(t));
export const EVIDENCE_LEVELS = meta.evidence.filter((e) => wt.evidence.includes(e));
export const ruleFor = (a: ActionKind) => worklist.rules[a];

// ---------- transactions.json (transactions_selected.csv) ----------
export interface Txn {
  day: number;
  type: string;
  currency: string;
  amount: number;
  usd: number;
  rate: number;
  channel: string;
  qualifying: boolean;
  afterTestCutoff: boolean;
}
const tt = transactions.tables;
export const TX_BY_ID = new Map<string, Txn[]>(
  Object.entries(transactions.byPid as Record<string, number[][]>).map(([pid, rows]) => [
    pid,
    rows.map((r) => ({
      day: r[0] ?? 0,
      type: tt.type[r[1] ?? 0] ?? "",
      currency: tt.currency[r[2] ?? 0] ?? "",
      amount: r[3] ?? 0,
      usd: r[4] ?? 0,
      rate: r[5] ?? 0,
      channel: tt.channel[r[6] ?? 0] ?? "",
      qualifying: r[7] === 1,
      afterTestCutoff: r[8] === 1,
    })),
  ]),
);
// Customers with exported transactions, the only ones whose timeline can be drawn.
export const TIMELINE_IDS = [...TX_BY_ID.keys()].sort();

// ---------- evaluation.json + snapshots.json ----------
export const PERIODS = evaluation.periods;
export type Period = (typeof PERIODS)[number];
export const METHODS = evaluation.methods;
export type Method = (typeof METHODS)[number];
export const METRIC_K = evaluation.metricK;
export const metricAt = (m: Method, k: number) =>
  (
    m.values as Record<
      string,
      { precision: number; ciLow: number; ciHigh: number; lift: number } | undefined
    >
  )[String(k)] ?? null;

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
  riskBand: Priority | null; // only the test worklist assigns recency priority
}
type SnapRow = [
  number,
  number,
  number,
  number,
  number,
  number | null,
  number | null,
  number,
  number,
  boolean,
  string,
  number,
  string,
  string,
];
const snap = (pid: string, period: string) =>
  ((snapshots.byPeriod as unknown as Record<string, Record<string, SnapRow>>)[period] ?? {})[pid] ??
  null;

export function rhythmAt(pid: string, period: Period): Rhythm | null {
  const w = period.key === "test" ? WORK_BY_ID.get(pid) : undefined;
  const s = snap(pid, period.key);
  if (s)
    return {
      source: "snapshot",
      last: s[0],
      first: s[1],
      count: s[2],
      recency: s[3],
      span: s[4],
      median: s[5],
      iqr: s[6],
      eligible: s[9],
      evidence: s[10] as Evidence,
      riskBand: w?.riskBand ?? null,
    };
  if (w)
    return {
      source: "worklist",
      last: period.score - w.recency,
      first: null,
      count: w.nTotal,
      recency: w.recency,
      span: w.span,
      median: w.medGap,
      iqr: w.iqrGap,
      eligible: true,
      evidence: w.evidence,
      riskBand: w.riskBand,
    };
  return null;
}

// ---------- any known customer ----------
export interface CustomerInfo {
  id: string;
  segment: string | null;
  branch: string | null;
  currency: string | null;
}
export function customerInfo(pid: string): CustomerInfo | null {
  const w = WORK_BY_ID.get(pid),
    a = AUDIT_BY_ID.get(pid),
    s = snap(pid, "test"),
    t = TX_BY_ID.get(pid);
  if (!w && !a && !s && !t) return null;
  return {
    id: pid,
    segment: w?.segment ?? s?.[12] ?? null,
    branch: w?.branch ?? s?.[13] ?? null,
    currency: a?.currency ?? t?.find((x) => x.qualifying)?.currency ?? null,
  };
}

export const fmtDay = (d: number) =>
  new Date(new Date(meta.day0 + "T00:00:00Z").getTime() + d * 864e5).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
export const dayOf = (iso: string) =>
  Math.round((Date.parse(iso + "T00:00:00Z") - Date.parse(meta.day0 + "T00:00:00Z")) / 864e5);
export const fmt = (n: number, dp = 0) =>
  n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const fmtPct = (n: number | null, dp = 1) =>
  n === null ? "Unavailable" : `${(n * 100).toFixed(dp)}%`;

export const TEST_PERIOD = PERIODS.find((p) => p.key === "test") ?? PERIODS[0]!;
export const TEST_SCORING_LABEL = fmtDay(TEST_PERIOD.score);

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
