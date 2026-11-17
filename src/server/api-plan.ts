// J1 weekly capacity plan. The engine sets each customer's action and the worklist order; this module only
// allocates that ordered list to branches within each branch's weekly review capacity. It never changes an
// action. Capacities are set by supervisors (audited) and stored in the SIGNAL store.
import { z } from "zod";

import { getIndex, getPlanFile, getWorklist, isKnown, type EngineRow } from "./engine-data";
import { ipHash } from "./security/session";
import type { Auth } from "./security/session";
import type { SignalStore } from "./security/store";
import planDefaults from "../../engine/config.yaml?raw";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
const fail = (status: number, error: string, issues?: unknown) =>
  json({ error, ...(issues ? { issues } : {}) }, status);

/** Defaults read from engine/config.yaml (`plan:` block), so the engine stays the single source. */
function defaults(): { capacity: number; actions: string[] } {
  const block = /^plan:[^\n]*\n((?:[ \t]+[^\n]*\n)+)/m.exec(planDefaults)?.[1] ?? "";
  const cap = Number(/capacity_per_branch:\s*(\d+)/.exec(block)?.[1] ?? 25);
  const acts =
    /actions:\s*\[([^\]]*)\]/.exec(block)?.[1] ?? "Help, Service first, Sell, Investigate";
  return {
    capacity: cap,
    actions: acts
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean),
  };
}

export const NOT_RECORDED = "Not recorded";
export interface PlanRow {
  pid: string;
  action: string;
  rank_usd: number;
  risk_band: string;
  early_warning: boolean;
  reason: string;
}
export interface BranchPlan {
  branch: string;
  capacity: number;
  planned: PlanRow[];
  below_line: Record<string, number>;
  help_uncovered: number;
}

/** Allocate the ordered worklist: per branch, the first `capacity` customers whose action is in scope. */
export function allocate(
  rows: EngineRow[],
  actions: string[],
  capacities: Record<string, number>,
  def: number,
) {
  const scope = new Set(actions);
  const ordered = rows.filter((r) => scope.has(r.action)).sort((a, b) => a.rank_usd - b.rank_usd);
  const by = new Map<string, BranchPlan>();
  for (const r of ordered) {
    const b = r.branch ?? NOT_RECORDED;
    let p = by.get(b);
    if (!p) {
      p = {
        branch: b,
        capacity: capacities[b] ?? def,
        planned: [],
        below_line: {},
        help_uncovered: 0,
      };
      by.set(b, p);
    }
    if (p.planned.length < p.capacity)
      p.planned.push({
        pid: r.pid,
        action: r.action,
        rank_usd: r.rank_usd,
        risk_band: r.risk_band,
        early_warning: r.early_warning,
        reason: r.reason,
      });
    else {
      p.below_line[r.action] = (p.below_line[r.action] ?? 0) + 1;
      if (r.action === "Help") p.help_uncovered += 1;
    }
  }
  return [...by.values()].sort((a, b) => a.branch.localeCompare(b.branch));
}

const capKey = (ds: string) => `plan_capacity:${ds}`;
const readCaps = async (store: SignalStore, ds: string): Promise<Record<string, number>> => {
  try {
    return JSON.parse((await store.getSetting(capKey(ds))) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
};

export async function plan(
  p: { dataset?: string; asOf?: string },
  store: SignalStore,
  hidden: Set<string> = new Set(), // J2: pilot holdout customers are not planned
): Promise<Response> {
  if (!p.dataset || !p.asOf || !(await isKnown(p.dataset, p.asOf)))
    return fail(404, "unknown dataset or scoring date");
  const w = await getWorklist(p.dataset, p.asOf);
  const d = defaults();
  const caps = await readCaps(store, p.dataset);
  const branches = allocate(
    (w?.rows ?? []).filter((r) => !hidden.has(r.pid)),
    d.actions,
    caps,
    d.capacity,
  );
  const totalCap = branches.reduce((a, b) => a + b.capacity, 0);
  const planned = branches.reduce((a, b) => a + b.planned.length, 0);
  const idx = await getIndex();
  const pf = await getPlanFile(p.dataset, p.asOf);
  const curve = pf?.precision_at_capacity;
  // largest grid K not above the total capacity (the curve is for the global worklist order)
  let hist: { k: number; precision: number } | null = null;
  if (curve) {
    for (let i = 0; i < curve.k.length; i++)
      if (curve.k[i]! <= totalCap) hist = { k: curve.k[i]!, precision: curve.precision[i]! };
  }
  return json({
    historical_precision: hist && {
      ...hist,
      note: "Historical precision of the worklist ordering at this scoring date for the top K customers (K = total weekly capacity): the share who went inactive within 90 days. A property of past data, not a forecast.",
    },
    meta: { dataset: p.dataset, as_of: p.asOf, engine_version: idx.engine_version },
    actions: d.actions,
    default_capacity_per_branch: d.capacity,
    capacities: caps,
    totals: {
      capacity: totalCap,
      planned,
      below_line: branches.reduce(
        (a, b) => a + Object.values(b.below_line).reduce((x, y) => x + y, 0),
        0,
      ),
      help_uncovered: branches.reduce((a, b) => a + b.help_uncovered, 0),
      in_scope: (w?.rows ?? []).filter((r) => d.actions.includes(r.action) && !hidden.has(r.pid))
        .length,
      pilot_holdout_hidden: hidden.size,
    },
    branches,
    note: "The engine sets every action and the order; the plan only fills each branch's weekly capacity in that order.",
  });
}

const capBody = z
  .object({
    branch: z.string().trim().min(1).max(100),
    capacity: z.number().int().min(0).max(1000),
  })
  .strict();

export async function setCapacity(
  req: Request,
  store: SignalStore,
  a: Auth,
  dataset: string | undefined,
) {
  if (!dataset || !(await isKnown(dataset))) return fail(404, "unknown dataset");
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "body must be JSON");
  }
  const b = capBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid capacity (whole number 0-1000)", b.error.issues);
  const caps = await readCaps(store, dataset);
  const before = caps[b.data.branch] ?? defaults().capacity;
  caps[b.data.branch] = b.data.capacity;
  await store.putSetting(capKey(dataset), JSON.stringify(caps));
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event: "capacity_changed",
    pid: null,
    details: JSON.stringify({ dataset, branch: b.data.branch, from: before, to: b.data.capacity }),
  });
  return json({ capacities: caps });
}
