// Server-only access to the decision engine's build output (outputs/engine, `python -m engine build`).
// Loaded lazily so the 24 MB worklist never enters the browser bundle.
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
}

export interface EngineSummary {
  engine_version: string;
  as_of: string;
  eligible: number;
  actions: Record<string, number>;
  [key: string]: unknown;
}

const files = import.meta.glob(
  ["../../outputs/engine/worklist.json", "../../outputs/engine/summary.json"],
  {
    import: "default",
  },
);
const customers = import.meta.glob("../../outputs/engine/customer/*.json", { import: "default" });

let cache:
  Promise<{ rows: EngineRow[]; byPid: Map<string, EngineRow>; summary: EngineSummary }> | undefined;

export function engineData() {
  cache ??= (async () => {
    const rows = (await files["../../outputs/engine/worklist.json"]!()) as EngineRow[];
    const summary = (await files["../../outputs/engine/summary.json"]!()) as EngineSummary;
    return { rows, byPid: new Map(rows.map((r) => [r.pid, r])), summary };
  })();
  return cache;
}

export async function customerFile(pid: string): Promise<unknown | null> {
  const load = customers[`../../outputs/engine/customer/${pid}.json`];
  return load ? await load() : null;
}
