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
const indexFile = import.meta.glob("../../outputs/engine/index.json", { import: "default" });
const datasetFiles = import.meta.glob(
  "../../outputs/engine/*/{audit,evaluation,timelines,validation_v2,intake,drift,segments}.json",
  {
    import: "default",
  },
);
const dateFiles = import.meta.glob(
  "../../outputs/engine/*/*/{worklist,summary,rhythm,management,plan,consistency,modules}.json",
  {
    import: "default",
  },
);

const cache = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!cache.has(key)) cache.set(key, load());
  return cache.get(key) as Promise<T>;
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

async function file<T>(
  table: Record<string, () => Promise<unknown>>,
  path: string,
): Promise<T | null> {
  const load = table[path];
  if (load) return (await once(path, load)) as T;
  // not bundled: an uploaded dataset? (the name was validated against the merged index by the caller)
  const m = /^\.\.\/\.\.\/outputs\/engine\/([a-z0-9_]{1,64})\/(.+\.json)$/.exec(path);
  if (!m || !runtimeNames.has(m[1]!)) return null;
  const rel = `${runtimeEngineDir()}/${m[1]}/${m[2]}`;
  return (await once(`runtime:${rel}`, async () => {
    const fs = await import("node:fs");
    return fs.existsSync(rel) ? (JSON.parse(fs.readFileSync(rel, "utf8")) as unknown) : null;
  })) as T | null;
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

export function getWorklist(ds: string, asOf: string) {
  return once(`worklist-decoded:${ds}/${asOf}`, async () => {
    const w = await file<EncodedWorklist>(dateFiles, `${DIR}/${ds}/${asOf}/worklist.json`);
    if (!w) return null;
    const dictCols = new Set(w.dict_columns);
    const n = w.columns.length;
    const rows: EngineRow[] = w.rows.map((r) => {
      const o: Record<string, unknown> = {};
      w.columns.forEach((c, i) => {
        const v = r[i];
        o[c] = dictCols.has(c) && v !== null ? w.dicts[c]![v as number] : v;
      });
      o["early_warning"] = o["early_warning"] === 1;
      o["experimental"] = (o["experimental"] as string[] | null) ?? [];
      const flags = r[n] as string;
      const details = r[n + 1] as number[];
      o["what_would_change"] = ((r[n + 2] as number[] | undefined) ?? []).map(
        (i) => w.dicts["what_would_change"]![i] as string,
      );
      // 'x' marks a gate that is not part of this row's trace (e.g. account_restriction).
      let j = 0;
      const gates: GateTrace[] = [];
      w.gate_names.forEach((name, i) => {
        if (flags[i] === "x") return;
        gates.push({
          name,
          passed: flags[i] === "n" ? null : flags[i] === "1",
          detail: w.dicts["gate_detail"]![details[j++]!] as string,
        });
      });
      o["gates"] = gates;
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
  return once(`rhythm-decoded:${ds}/${asOf}`, async () => {
    const r = await file<{ columns: string[]; rows: Record<string, unknown[]> }>(
      dateFiles,
      `${DIR}/${ds}/${asOf}/rhythm.json`,
    );
    const m = new Map<string, RhythmRow>();
    for (const [pid, row] of Object.entries(r?.rows ?? {}))
      m.set(pid, Object.fromEntries(r!.columns.map((c, i) => [c, row[i]])) as unknown as RhythmRow);
    return m;
  });
}

export function getTimelines(ds: string) {
  return once(`timelines-decoded:${ds}`, async () => {
    const t = await file<{
      columns: string[];
      tables: Record<string, string[]>;
      byPid: Record<string, unknown[][]>;
    }>(datasetFiles, `${DIR}/${ds}/timelines.json`);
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
