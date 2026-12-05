// Server-only access to the engine's data layer (outputs/engine, written by `python -m engine build`).
// Every file is loaded lazily and cached, so nothing here enters the browser bundle.
import type { GateTrace } from "./types";

export interface EngineRow {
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
  n_total: number;
  span: number;
  evidence: string;
  segment: string | null;
  branch: string | null;
  tier_segment: string | null;
  consistency: string;
  n_products: number | null;
  usd_value_90: number | null;
  raw_value_90: number;
  gates: GateTrace[];
  experimental: string[];
  /** J3: rule-derived "what would change this decision" sentences (engine). */
  what_would_change: string[];
}

export interface Capability {
  enabled: boolean;
  detail: string;
}
export interface IndexFile {
  engine_version: string;
  generated_at: string;
  default_dataset: string | null;
  datasets: {
    name: string;
    engineering_test_only: boolean;
    engine_version: string;
    capabilities: Record<string, Capability>;
    default_as_of: string;
    dates: { as_of: string; role: string }[];
    /** D2: a dataset uploaded through the wizard (served from $SIGNAL_DATA_DIR/engine, never committed). */
    uploaded?: boolean;
    description?: string;
  }[];
}
export interface SummaryFile {
  dataset: string;
  engine_version: string;
  as_of: string;
  role: string;
  engineering_test_only: boolean;
  eligible: number;
  reactivation_group: number;
  actions: Record<string, number>;
  investigate: string;
  sell_products: Record<string, number>;
  early_warning: number;
  evidence_mix: Record<string, number>;
  activity_types: string[];
  capabilities: Record<string, Capability>;
  dates: Record<string, unknown>;
  display_customers: string[];
  named_examples: string[];
}
export interface AuditRowApi {
  pid: string;
  currency: string;
  native_total: number;
  raw_rank: number;
  usd_total: number;
  usd_rank: number;
}
export interface AuditFile {
  enabled: boolean;
  reason?: string;
  window?: [string, string];
  customers?: number;
  multi_currency_customers?: number;
  exceptions?: number;
  checks?: { check: string; result: string; rows: number; status: string }[];
  quality_note?: string;
  tie_break?: string;
  topk?: unknown[];
  columns?: string[];
  rows?: (string | number)[][];
}
export interface TimelineRow {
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
export type RhythmRow = {
  last: string;
  first: string;
  n_total: number;
  recency: number;
  span: number;
  med_gap: number | null;
  iqr_gap: number | null;
  gap_excess: number;
  overdue_ratio: number;
  eligible: boolean;
  evidence: string;
  inactive_90: number | null;
  segment: string | null;
  branch: string | null;
};

const DIR = "../../outputs/engine";
// Engine files are read from disk (outputs/engine next to the server, as in the Docker image) with JSON.parse.
// The bundled copies below are only the fallback for serverless hosts without the files on disk: the bundler
// turns them into JavaScript modules, and compiling multi-megabyte object literals costs several times more
// memory than the data (it ran a 512 MB Render Starter instance out of heap).
const indexFile = import.meta.glob("../../outputs/engine/index.json", { import: "default" });
const datasetFiles = import.meta.glob(
  "../../outputs/engine/*/{audit,evaluation,timelines,validation_v2,intake,drift,segments,trends,directory,service}.json",
  { import: "default" },
);
const dateFiles = import.meta.glob(
  "../../outputs/engine/*/*/{worklist,summary,rhythm,management,plan,consistency,modules,revenue,alerts,profiles,offers,merchants}.json",
  { import: "default" },
);

const cache = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!cache.has(key)) cache.set(key, load());
  return cache.get(key) as Promise<T>;
}
/**
 * Like once(), for large decoded files (worklists, rhythm, timelines): only the most recently used few stay in
 * memory, so browsing many datasets and dates cannot exhaust a small server (512 MB on Render Starter).
 */
const HEAVY_MAX = Number(process.env["SIGNAL_ENGINE_CACHE"] ?? 6);
const heavyKeys: string[] = [];
function heavy<T>(key: string, load: () => Promise<T>): Promise<T> {
  const at = heavyKeys.indexOf(key);
  if (at >= 0) heavyKeys.splice(at, 1);
  heavyKeys.push(key);
  while (heavyKeys.length > HEAVY_MAX) cache.delete(heavyKeys.shift()!);
  return once(key, load);
}
// ---- D2: uploaded datasets live outside the bundle, in $SIGNAL_DATA_DIR/engine (read from disk at run time)
export const runtimeEngineDir = () => `${process.env["SIGNAL_DATA_DIR"] ?? "data"}/engine`;
let runtimeIndex: { mtime: number; idx: IndexFile | null } = { mtime: -1, idx: null };
async function readRuntimeIndex(): Promise<IndexFile | null> {
  if (typeof process === "undefined" || !process.versions?.node) return null;
  try {
    const fs = await import("node:fs");
    const p = `${runtimeEngineDir()}/index.json`;
    if (!fs.existsSync(p)) return (runtimeIndex = { mtime: -1, idx: null }).idx;
    const m = fs.statSync(p).mtimeMs;
    if (m !== runtimeIndex.mtime)
      runtimeIndex = { mtime: m, idx: JSON.parse(fs.readFileSync(p, "utf8")) as IndexFile };
    return runtimeIndex.idx;
  } catch {
    return null;
  }
}
const runtimeNames = new Set<string>();
/** Drop cached files of a dataset (after an upload is rebuilt or deleted). */
export function invalidateDataset(ds: string) {
  for (const k of [...cache.keys()])
    if (k.includes(`/${ds}/`) || k.endsWith(`:${ds}`) || k.includes(`:${ds}/`)) cache.delete(k);
}

const parseRaw = (v: unknown) => (typeof v === "string" ? (JSON.parse(v) as unknown) : v);

/** outputs/engine on disk (SIGNAL_OUTPUTS_DIR overrides), or null where there is no filesystem copy. */
let diskRoot: string | null | undefined;
async function engineDiskRoot(): Promise<string | null> {
  if (diskRoot !== undefined) return diskRoot;
  diskRoot = null;
  if (typeof process === "undefined" || !process.versions?.node) return diskRoot;
  try {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = path.resolve(process.env["SIGNAL_OUTPUTS_DIR"] ?? "outputs/engine");
    if (fs.existsSync(path.join(root, "index.json"))) diskRoot = root;
  } catch {
    diskRoot = null;
  }
  return diskRoot;
}
async function fromDisk(path: string): Promise<unknown> {
  const root = await engineDiskRoot();
  if (!root || !path.startsWith(`${DIR}/`)) return undefined;
  const fs = await import("node:fs");
  const full = `${root}/${path.slice(DIR.length + 1)}`;
  return fs.existsSync(full) ? (JSON.parse(fs.readFileSync(full, "utf8")) as unknown) : undefined;
}

/**
 * One engine file. `keep: false` is for large files that the caller decodes and caches itself (worklist,
 * rhythm, timelines, audit): the parsed encoded form is then not cached, so only one copy stays in memory.
 */
async function file<T>(
  table: Record<string, () => Promise<unknown>>,
  path: string,
  keep = true,
): Promise<T | null> {
  const bundled = table[path];
  if (bundled) {
    // disk first (cheap JSON.parse); the bundled module only where there is no disk copy
    const load = async () => (await fromDisk(path)) ?? parseRaw(await bundled());
    return (keep ? await once(path, load) : await load()) as T;
  }
  // not bundled: an uploaded dataset? (the name was validated against the merged index by the caller)
  const m = /^\.\.\/\.\.\/outputs\/engine\/([a-z0-9_]{1,64})\/(.+\.json)$/.exec(path);
  if (!m || !runtimeNames.has(m[1]!)) return null;
  const rel = `${runtimeEngineDir()}/${m[1]}/${m[2]}`;
  const read = async () => {
    const fs = await import("node:fs");
    return fs.existsSync(rel) ? (JSON.parse(fs.readFileSync(rel, "utf8")) as unknown) : null;
  };
  return (keep ? await once(`runtime:${rel}`, read) : await read()) as T | null;
}

export const getIndex = async (): Promise<IndexFile> => {
  const base = (await file<IndexFile>(indexFile, `${DIR}/index.json`))!;
  const rt = await readRuntimeIndex();
  runtimeNames.clear();
  if (!rt) return base;
  const bundled = new Set(base.datasets.map((d) => d.name));
  const extra = rt.datasets
    .filter((d) => !bundled.has(d.name))
    .map((d) => ({ ...d, uploaded: true }));
  for (const d of extra) runtimeNames.add(d.name);
  return { ...base, datasets: [...base.datasets, ...extra] };
};

/** The dataset and date exist in index.json (the only way user input reaches a file path). */
export async function isKnown(dataset: string, asOf?: string): Promise<boolean> {
  const ds = (await getIndex()).datasets.find((d) => d.name === dataset);
  return !!ds && (asOf === undefined || ds.dates.some((d) => d.as_of === asOf));
}

export type MerchantCustomersFile = {
  available: boolean;
  synthetic?: true;
  gap_days?: number;
  merchants?: {
    id: string;
    label: string;
    rows: { pid: string; last_purchase: string; purchases: number }[];
  }[];
};

export const getMerchantCustomers = (ds: string, asOf: string) =>
  file<MerchantCustomersFile>(dateFiles, `${DIR}/${ds}/${asOf}/merchants.json`);

export const getSummary = (ds: string, asOf: string) =>
  file<SummaryFile>(dateFiles, `${DIR}/${ds}/${asOf}/summary.json`);
/** Management aggregates (suppressed and rounded by the engine; no pseudonyms). */
export const getManagement = (ds: string, asOf: string) =>
  file<Record<string, unknown>>(dateFiles, `${DIR}/${ds}/${asOf}/management.json`);
/** J1: historical precision of the worklist ordering at each capacity K (engine plan.json). */
export const getPlanFile = (ds: string, asOf: string) =>
  file<{
    n_actionable: number;
    precision_at_capacity: { k: number[]; precision: number[] } | null;
    note: string;
  }>(dateFiles, `${DIR}/${ds}/${asOf}/plan.json`);
export const getEvaluation = (ds: string) =>
  file<Record<string, unknown>>(datasetFiles, `${DIR}/${ds}/evaluation.json`);
/** Pre-registered validation programme (E1–E4); null if `engine evaluate --suite all` has not run. */
export const getValidation = (ds: string) =>
  file<Record<string, unknown>>(datasetFiles, `${DIR}/${ds}/validation_v2.json`);
/** Stage I data-ready modules: status, win-back track, per-customer evidence. */
export interface ModulesFile {
  as_of: string;
  modules: {
    id: string;
    title: string;
    enabled: boolean;
    requirement: string;
    detail: string;
    adds: string;
    customer_count?: number;
    blocker_kind?: "data_quality";
    consistency_rate?: number | null;
  }[];
  winback: {
    silent: number;
    mode: string;
    note?: string;
    ordering?: string;
    validation: unknown;
    rows: { pid: string }[];
  };
  onboarding: { recent: number; enabled: boolean };
  evidence: Record<string, string[]>;
  label: string | null;
}
export const getModules = (ds: string, asOf: string) =>
  file<ModulesFile>(dateFiles, `${DIR}/${ds}/${asOf}/modules.json`);
/** J6 consistency review (suppressed rates by segment, province, branch). */
export const getConsistency = (ds: string, asOf: string) =>
  file<Record<string, unknown>>(dateFiles, `${DIR}/${ds}/${asOf}/consistency.json`);
/** J5 monitoring: PSI between consecutive scoring dates, action-mix and capability changes. */
export const getDrift = (ds: string) =>
  file<Record<string, unknown>>(datasetFiles, `${DIR}/${ds}/drift.json`);
/** Monthly dormancy trend (engine trends.py): dormant = 90 days with no customer-initiated transaction. */
export interface TrendCell {
  value: number | null;
  suppressed: boolean;
  secondary?: boolean;
}
export interface TrendCounts {
  base: TrendCell;
  dormant: TrendCell;
  newly_dormant: TrendCell;
  returned: TrendCell;
  dormancy_rate: number | null;
}
export interface TrendsFile {
  label: string;
  definition: string;
  dormant_after_days: number;
  base_window_days: number;
  dimensions: string[];
  attributes_note: string;
  points: {
    as_of: string;
    partial: boolean;
    all: TrendCounts;
    by: Record<string, Record<string, TrendCounts>>;
  }[];
}
export const getTrends = (ds: string) => file<TrendsFile>(datasetFiles, `${DIR}/${ds}/trends.json`);
/** Behavioural k-means segments (engine segments.py): profiles per date, compact labels, stability. */
export interface SegmentsFile {
  label: string;
  method: string;
  features: string[];
  value_basis: string;
  k: number;
  silhouette_by_k: Record<string, number>;
  seed: number;
  train_date: string;
  stability: { adjusted_rand_index: number; method: string } | null;
  dates: Record<
    string,
    {
      role: string;
      customers: { value: number | null; suppressed: boolean };
      profiles: {
        segment: number;
        size: { value: number | null; suppressed: boolean };
        median: Record<string, number | null>;
        value_90_median: number | null;
        action_mix: Record<string, { value: number | null; suppressed: boolean }>;
      }[];
      labels: string;
    }
  >;
}
export const getSegments = (ds: string) =>
  file<SegmentsFile>(datasetFiles, `${DIR}/${ds}/segments.json`);
/** Segment number (1..k) of a pseudonym at a date, or null. */
export async function segmentOf(ds: string, asOf: string, pid: string): Promise<number | null> {
  const s = await getSegments(ds);
  const ch = s?.dates[asOf]?.labels[Number(pid.slice(2)) - 1];
  return ch && ch !== "." ? Number(ch) : null;
}
/** AI quality evaluation results (written by the live eval run; absent = not run). */
const aiEvalFile = import.meta.glob("../../outputs/engine/ai_eval.json", { import: "default" });
export const getAiEval = () => file<Record<string, unknown>>(aiEvalFile, `${DIR}/ai_eval.json`);
/** Data intake: validation report (aggregates), capabilities, derived dates, column mapping. */
export const getIntake = (ds: string) =>
  file<Record<string, unknown>>(datasetFiles, `${DIR}/${ds}/intake.json`);
export const getAuditFile = (ds: string) =>
  file<AuditFile>(datasetFiles, `${DIR}/${ds}/audit.json`);

export function getAudit(ds: string) {
  return once(`audit-decoded:${ds}`, async () => {
    const a = await getAuditFile(ds);
    if (!a?.enabled)
      return {
        file: a,
        byRaw: [] as AuditRowApi[],
        byUsd: [] as AuditRowApi[],
        byPid: new Map<string, AuditRowApi>(),
      };
    const rows = (a.rows ?? []).map(
      (r) =>
        Object.fromEntries((a.columns ?? []).map((c, i) => [c, r[i]])) as unknown as AuditRowApi,
    );
    const byRaw = [...rows].sort((x, y) => x.raw_rank - y.raw_rank);
    const byUsd = [...rows].sort((x, y) => x.usd_rank - y.usd_rank);
    return { file: a, byRaw, byUsd, byPid: new Map(rows.map((r) => [r.pid, r])) };
  });
}

interface EncodedWorklist {
  columns: string[];
  dict_columns: string[];
  gate_names: string[];
  dicts: Record<string, unknown[]>;
  rows: unknown[][];
}

/**
 * A row's gate trace, built when read. Defined at module level so the getter keeps only that row's flags and
 * detail indexes (plus the shared name and detail tables), not the whole parsed worklist file.
 */
function gatesGetter(names: string[], detail: string[], flags: string, details: number[]) {
  return () => {
    let j = 0;
    const gates: GateTrace[] = [];
    names.forEach((name, i) => {
      if (flags[i] === "x") return;
      gates.push({
        name,
        passed: flags[i] === "n" ? null : flags[i] === "1",
        detail: detail[details[j++]!]!,
      });
    });
    return gates;
  };
}

export function getWorklist(ds: string, asOf: string) {
  return heavy(`worklist-decoded:${ds}/${asOf}`, async () => {
    const w = await file<EncodedWorklist>(dateFiles, `${DIR}/${ds}/${asOf}/worklist.json`, false);
    if (!w) return null;
    const dictCols = new Set(w.dict_columns);
    const gateNames = w.gate_names;
    const gateDetail = w.dicts["gate_detail"] as string[];
    const n = w.columns.length;
    // Memory: identical counterfactual lists are shared between rows (read-only).
    const wwcCache = new Map<string, string[]>();
    const rows: EngineRow[] = w.rows.map((r) => {
      const o: Record<string, unknown> = {};
      for (let i = 0; i < n; i++) {
        const c = w.columns[i]!;
        const v = r[i];
        o[c] = dictCols.has(c) && v !== null ? w.dicts[c]![v as number] : v;
      }
      o["early_warning"] = o["early_warning"] === 1;
      o["experimental"] = (o["experimental"] as string[] | null) ?? [];
      const flags = r[n] as string;
      const details = r[n + 1] as number[];
      const wwcIdx = (r[n + 2] as number[] | undefined) ?? [];
      const wwcKey = wwcIdx.join(",");
      let wwc = wwcCache.get(wwcKey);
      if (!wwc) {
        wwc = Object.freeze(
          wwcIdx.map((i) => w.dicts["what_would_change"]![i] as string),
        ) as string[];
        wwcCache.set(wwcKey, wwc);
      }
      o["what_would_change"] = wwc;
      // 'x' marks a gate that is not part of this row's trace (e.g. account_restriction). Gates are built on
      // demand (an own enumerable getter, so JSON responses and spreads still include them): most gate details
      // are unique per customer, and materialising them for every row cost ~50 MB on a 40,000-row date.
      Object.defineProperty(o, "gates", {
        enumerable: true,
        configurable: true,
        get: gatesGetter(gateNames, gateDetail, flags, details),
      });
      return o as unknown as EngineRow;
    });
    // 90-day outcome (evaluation only): kept OUT of the rows so no API response can carry it by accident.
    const outcomes = new Map<string, number | null>(
      w.rows.map((r) => [r[0] as string, (r[n + 3] as number | null | undefined) ?? null]),
    );
    return { rows, byPid: new Map(rows.map((r) => [r.pid, r])), outcomes };
  });
}

export function getRhythm(ds: string, asOf: string) {
  return heavy(`rhythm-decoded:${ds}/${asOf}`, async () => {
    const r = await file<{ columns: string[]; rows: Record<string, unknown[]> }>(
      dateFiles,
      `${DIR}/${ds}/${asOf}/rhythm.json`,
      false,
    );
    const m = new Map<string, RhythmRow>();
    for (const [pid, row] of Object.entries(r?.rows ?? {}))
      m.set(pid, Object.fromEntries(r!.columns.map((c, i) => [c, row[i]])) as unknown as RhythmRow);
    return m;
  });
}

export function getTimelines(ds: string) {
  return heavy(`timelines-decoded:${ds}`, async () => {
    const t = await file<{
      columns: string[];
      tables: Record<string, string[]>;
      byPid: Record<string, unknown[][]>;
    }>(datasetFiles, `${DIR}/${ds}/timelines.json`, false);
    const m = new Map<string, TimelineRow[]>();
    for (const [pid, rows] of Object.entries(t?.byPid ?? {}))
      m.set(
        pid,
        rows.map((r) => ({
          date: r[0] as string,
          type: t!.tables["type"]![r[1] as number]!,
          currency: t!.tables["currency"]![r[2] as number]!,
          amount_native: r[3] as number,
          usd: r[4] as number | null,
          rate: r[5] as number | null,
          channel: r[6] === null ? null : t!.tables["channel"]![r[6] as number]!,
          qualifying: r[7] === 1,
          after_test_cutoff: r[8] === 1,
        })),
      );
    return m;
  });
}

// ---- Final round: revenue, alerts, directory, service issues (engine revenue.py / build.py) ------------------------
export interface Cell {
  value: number | null;
  suppressed: boolean;
  secondary?: boolean;
}
export interface RevenueAgg {
  active_customers: Cell;
  estimated_revenue_usd: Cell;
  actual_fees_usd: Cell;
  arpu_usd: number | null;
  revenue_at_risk_usd: Cell;
  lost_customers: Cell;
  revenue_lost_usd: Cell;
}
export interface CustomerMoney {
  estimated_revenue_usd: number | null;
  actual_fees_usd: number | null;
  tier: string | null;
  revenue_at_risk_usd: number | null;
  revenue_lost_usd: number | null;
  threshold_days: number;
  time_to_churn_share: number | null; // 90 more days
  time_to_churn_30: number | null;
  time_to_churn_60: number | null;
  risk_band: string | null;
}
interface RevenueFile {
  label: string;
  as_of: string;
  window_days: number;
  zig_rate: string;
  outcome_date_for_band_rates: string | null;
  actual_fees_plausible: boolean;
  actual_fees_note: string;
  totals: RevenueAgg;
  band_rates: Record<string, { rate: number; n: number }>;
  tiers: Record<string, Cell>;
  tariff_rules_applied: { id: string; transactions: number; estimated_usd: number }[];
  by: Record<string, Record<string, RevenueAgg>>;
  customers: { pids: string[] } & Record<string, (number | string | null)[]>;
}
export type RevenueSummary = Omit<RevenueFile, "customers">;
export function getRevenue(ds: string, asOf: string) {
  return heavy(`revenue:${ds}/${asOf}`, async () => {
    const f = await file<RevenueFile>(dateFiles, `${DIR}/${ds}/${asOf}/revenue.json`, false);
    if (!f) return null;
    const { customers: c, ...summary } = f;
    const byPid = new Map<string, CustomerMoney>();
    c.pids.forEach((pid, i) =>
      byPid.set(pid, {
        estimated_revenue_usd: c["estimated_revenue_usd"]![i] as number | null,
        actual_fees_usd: c["actual_fees_usd"]![i] as number | null,
        tier: c["tier"]![i] as string | null,
        revenue_at_risk_usd: c["revenue_at_risk_usd"]![i] as number | null,
        revenue_lost_usd: c["revenue_lost_usd"]![i] as number | null,
        threshold_days: c["threshold_days"]![i] as number,
        time_to_churn_share: c["time_to_churn_share"]![i] as number | null,
        time_to_churn_30: (c["time_to_churn_30"]?.[i] ?? null) as number | null,
        time_to_churn_60: (c["time_to_churn_60"]?.[i] ?? null) as number | null,
        risk_band: c["risk_band"]![i] as string | null,
      }),
    );
    return { summary: summary as RevenueSummary, byPid };
  });
}
export interface AlertRow {
  pid: string;
  monthly_revenue_at_risk_usd: number | null;
  stage: string;
  days_silent: number;
  threshold_days: number;
  days_to_dormancy: number;
  unusual: boolean;
  new: boolean;
  tier: string | null;
  estimated_revenue_usd: number | null;
  revenue_at_risk_usd: number | null;
}
interface AlertsFile {
  as_of: string;
  previous_date: string | null;
  stages: Record<string, Cell>;
  new: Cell;
  explain: Record<string, string>;
  quiet_this_month_pids?: string[];
  list: { pids: string[] } & Record<string, unknown[]>;
}
/** Customer profile facts (engine profiles.py): channels, products held, possible reasons for going quiet. */
export interface ProfilesFile {
  as_of: string;
  note: string;
  recent_days: number;
  before_days: number;
  channels: string[];
  digital: number[];
  highlight: number | null;
  products: string[];
  byPid: Record<
    string,
    [number[], number[], number[], (string | number)[][], (string | number | null)[]?]
  >;
}
export function getProfiles(ds: string, asOf: string) {
  return heavy(`profiles:${ds}/${asOf}`, () =>
    file<ProfilesFile>(dateFiles, `${DIR}/${ds}/${asOf}/profiles.json`, false),
  );
}

/** Product offers per customer (engine offers.py): [product index, reason, would-fit reason?] for offers and held-back offers. */
export interface OffersFile {
  as_of: string;
  note: string;
  products: string[];
  assessed: Record<string, boolean>;
  byPid: Record<string, [(string | number)[][], (string | number)[][]]>;
}
export function getOffers(ds: string, asOf: string) {
  return heavy(`offers:${ds}/${asOf}`, () =>
    file<OffersFile>(dateFiles, `${DIR}/${ds}/${asOf}/offers.json`, false),
  );
}

export function getAlerts(ds: string, asOf: string) {
  return heavy(`alerts:${ds}/${asOf}`, async () => {
    const f = await file<AlertsFile>(dateFiles, `${DIR}/${ds}/${asOf}/alerts.json`, false);
    if (!f) return null;
    const L = f.list;
    const rows: AlertRow[] = L.pids.map((pid, i) => ({
      pid,
      monthly_revenue_at_risk_usd: (L["monthly_revenue_at_risk_usd"]?.[i] as number | null) ?? null,
      stage: L["stage"]![i] as string,
      days_silent: L["days_silent"]![i] as number,
      threshold_days: L["threshold_days"]![i] as number,
      days_to_dormancy: L["days_to_dormancy"]![i] as number,
      unusual: L["unusual"]![i] as boolean,
      new: L["new"]![i] as boolean,
      tier: L["tier"]![i] as string | null,
      estimated_revenue_usd: L["estimated_revenue_usd"]![i] as number | null,
      revenue_at_risk_usd: L["revenue_at_risk_usd"]![i] as number | null,
    }));
    const { list: _l, quiet_this_month_pids, ...meta } = f;
    void _l;
    return { meta, rows, quiet_this_month_pids, byPid: new Map(rows.map((r) => [r.pid, r])) };
  });
}
export interface Person {
  display_name?: string | null;
  branch?: string | null;
  relationship_officer?: string | null;
  account_type?: string | null;
  segment?: string | null;
}
interface DirectoryFile {
  synthetic_names: boolean;
  fields: string[];
  pids: string[];
  [k: string]: unknown;
}
export function getDirectory(ds: string) {
  return heavy(`directory:${ds}`, async () => {
    const f = await file<DirectoryFile>(datasetFiles, `${DIR}/${ds}/directory.json`, false);
    if (!f)
      return { synthetic_names: false, fields: [] as string[], byPid: new Map<string, Person>() };
    const byPid = new Map<string, Person>();
    f.pids.forEach((pid, i) => {
      const o: Record<string, string | null> = {};
      for (const k of f.fields) o[k] = (f[k] as (string | null)[])[i] ?? null;
      byPid.set(pid, o as Person);
    });
    return { synthetic_names: f.synthetic_names, fields: f.fields, byPid };
  });
}
export interface ServiceFile {
  available: boolean;
  detail?: string;
  columns?: string[];
  events?: number;
  open?: number;
  byPid?: Record<string, [string, string | null, string | null, boolean | null][]>;
}
export const getService = (ds: string) =>
  file<ServiceFile>(datasetFiles, `${DIR}/${ds}/service.json`);
