import meta from "@/data/meta.json";
import audit from "@/data/audit.json";
import evaluation from "@/data/evaluation.json";
import worklist from "@/data/worklist.json";
export { meta, audit, evaluation, worklist };
export type Ccy = "USD" | "EUR" | "GBP" | "ZAR" | "ZWG";
export type Evidence = "Adequate" | "Limited" | "Insufficient";
export type ActionKind = "Help" | "Sell" | "Investigate" | "Wait";
export type Priority = "High" | "Elevated" | "Watch" | "Normal";
export interface Txn {
  id: string;
  day: number;
  type: string;
  currency: string;
  native: number;
  rate: number | null;
  usd: number | null;
}
export interface Customer {
  id: string;
  branch: string;
  segment: string;
  currency: Ccy;
  txns: Txn[];
  rawValue: number;
  usdValue: number;
  rawRank: number;
  usdRank: number;
  tier: string;
  placeholder?: boolean;
}
export interface Rhythm {
  events: number[];
  count: number;
  last: number | null;
  first: number | null;
  recency: number | null;
  median: number | null;
  sd: number | null;
  iqr: number | null;
  span: number;
  cv: number | null;
  evidence: Evidence;
  model: null;
  windowStart: number;
  riskBand: Priority;
}
export interface ActionRow {
  c: Customer;
  rh: Rhythm;
  action: ActionKind;
  priority: Priority;
  reason: string;
  rule: string;
  ratio: number | null;
}
export const CURRENCIES = meta.currencies as Ccy[];
export const BRANCHES = meta.branches;
export const SEGMENTS = meta.segments;
export const CUTOFF = meta.cutoffDay;
export const FEATURED_ID = meta.featuredId;
export const ABSTAIN_ID = meta.abstainId;
export const ACTION_KINDS = meta.actionKinds as ActionKind[];
const customer = (row: Partial<Customer> & { id: string }): Customer => ({
  branch: BRANCHES[0] ?? "",
  segment: SEGMENTS[0] ?? "",
  currency: "ZWG",
  txns: [],
  rawValue: 0,
  usdValue: 0,
  rawRank: 0,
  usdRank: 0,
  tier: "Medium",
  ...row,
});
export const BY_RAW = audit.raw.map((r) => customer({ ...r, currency: r.currency as Ccy }));
export const BY_USD = audit.usd.map((r) => customer({ ...r, currency: r.currency as Ccy }));
const map = new Map<string, Customer>();
BY_RAW.forEach((c) => map.set(c.id, c));
BY_USD.forEach((c) => map.set(c.id, c));
worklist.rows.forEach((r, i) =>
  map.set(
    r.id,
    customer({
      ...r,
      currency: r.currency as Ccy,
      rawRank: i + 1,
      usdRank: i + 1,
      txns: (worklist.transactions as Record<string, Txn[]>)[r.id] ?? [],
    }),
  ),
);
export const BY_ID = map;
export const CUSTOMERS = [...map.values()];
export const PERIODS = evaluation.periods;
export type Period = (typeof PERIODS)[number];
export const fmtDay = (d: number) =>
  new Date(new Date(meta.day0 + "T00:00:00Z").getTime() + d * 864e5).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
export const fmtEnd = (p: Period) => (p.complete ? fmtDay(p.end) : "—");
export const fmt = (n: number, dp = 0) =>
  n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const fmtPct = (n: number | null, dp = 1) =>
  n === null ? "Unavailable" : `${(n * 100).toFixed(dp)}%`;
export function topK(k: number) {
  const raw = BY_RAW.slice(0, k),
    usd = BY_USD.slice(0, k);
  const key = String(k) as keyof typeof audit.overlap;
  const summary = audit.overlap[key];
  const mixKey = k === 20 ? "20" : "500";
  const mixes = audit.mix[mixKey];
  const mix = (counts: Record<string, number>) =>
    CURRENCIES.map((ccy) => ({
      ccy,
      pct: ((counts[ccy] ?? 0) / (mixKey === "20" ? 20 : 500)) * 100,
    }));
  return {
    raw,
    usd,
    rawSet: new Set(raw.map((c) => c.id)),
    usdSet: new Set(usd.map((c) => c.id)),
    common: summary?.common ?? 0,
    replacedPct: summary?.pct ?? 0,
    rawMix: mix(mixes.raw),
    usdMix: mix(mixes.usd),
  };
}
export function slopeSet(k: number, selected?: string | null) {
  const { raw, usd } = topK(k);
  const pool = [...new Map([...raw, ...usd].map((c) => [c.id, c])).values()];
  const chosen = pool
    .sort((a, b) => Math.abs(b.rawRank - b.usdRank) - Math.abs(a.rawRank - a.usdRank))
    .slice(0, 9);
  const anchor = usd.slice(0, 3);
  const c = selected ? map.get(selected) : undefined;
  return [...new Map([...chosen, ...anchor, ...(c ? [c] : [])].map((c) => [c.id, c])).values()];
}
const rowMap = new Map(worklist.rows.map((r) => [r.id, r]));
export function rhythmAt(c: Customer, score: number): Rhythm {
  const row = rowMap.get(c.id);
  const profile =
    row?.profile === "insufficient"
      ? evaluation.profiles.insufficient
      : evaluation.profiles.adequate;
  const recency = row?.silent ?? evaluation.profiles.adequate.median;
  const last = score - recency;
  const events = profile.events.map((d) => last - (profile.events.at(-1) ?? 0) + d);
  return {
    events,
    count: profile.count,
    last,
    first: events[0] ?? null,
    recency,
    median: row?.median ?? profile.median,
    sd: profile.iqr,
    iqr: profile.iqr,
    span: profile.span,
    cv: null,
    evidence: profile.evidence as Evidence,
    model: null,
    windowStart: score - evaluation.timeline.beforeDays,
    riskBand: (row?.priority ?? "Normal") as Priority,
  };
}
export const ACTIONS: ActionRow[] = worklist.rows.map((r) => {
  const c = map.get(r.id);
  if (!c) throw new Error("Missing worklist customer");
  const rh = rhythmAt(c, PERIODS.find((p) => p.key === "test")?.score ?? 0);
  return {
    c,
    rh,
    action: r.action as ActionKind,
    priority: r.priority as Priority,
    reason: r.reason,
    rule: worklist.rules[r.action as ActionKind],
    ratio: rh.median && rh.recency !== null ? rh.recency / rh.median : null,
  };
});
export const ACTION_BY_ID = new Map(ACTIONS.map((a) => [a.c.id, a]));
export const POLICY_USD = ACTIONS;
export const POLICY_RAW = [...ACTIONS].sort(
  (a, b) =>
    meta.priorities.indexOf(a.priority) - meta.priorities.indexOf(b.priority) ||
    b.c.rawValue - a.c.rawValue,
);
export const POS_RAW = new Map(POLICY_RAW.map((a, i) => [a.c.id, i + 1]));
export const POS_USD = new Map(POLICY_USD.map((a, i) => [a.c.id, i + 1]));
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
