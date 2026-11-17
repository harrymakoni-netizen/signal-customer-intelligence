// J2 built-in pilot (randomised holdout). A supervisor starts a pilot for a dataset and scoring date: actions in
// scope and a holdout share. Each in-scope customer is assigned by a seeded hash (seed generated, recorded and
// audited), so the assignment is reproducible. Holdout customers are hidden from the worklist and the plan and
// get normal service. Measures come only from what actually happened: staff decisions now, and 90-day activity
// once it accrues. The historical replay assigns at the train date and reads the engine's recorded outcomes;
// SIGNAL was not applied then, so it is labelled a mechanics demonstration and no uplift is expected or shown
// as one. Nothing here invents an outcome.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

import { getIndex, getWorklist, isKnown } from "./engine-data";
import { ipHash, type Auth } from "./security/session";
import type { Decision, SignalStore } from "./security/store";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
const fail = (status: number, error: string, issues?: unknown) =>
  json({ error, ...(issues ? { issues } : {}) }, status);
const ACTIONS = ["Help", "Service first", "Sell", "Investigate"] as const;
export const REPLAY_LABEL =
  "Mechanics demonstration: no intervention took place, so no uplift is expected";

export interface Pilot {
  id: string;
  dataset: string;
  as_of: string;
  actions: string[];
  holdout_share: number;
  seed: string;
  started_by: string;
  started_name: string;
  started_at: string;
  status: "active" | "stopped";
  stopped_at?: string;
  assigned: { treatment: number; holdout: number };
}

/** Deterministic assignment: holdout iff the first 32 bits of sha256(seed:pid) / 2^32 < share. */
export function isHoldout(seed: string, pid: string, share: number): boolean {
  const h = createHash("sha256").update(`${seed}:${pid}`).digest();
  return h.readUInt32BE(0) / 2 ** 32 < share;
}

const key = (ds: string) => `pilots:${ds}`;
/** The stored pilot list plus the raw value it came from (for compare-and-set writes). */
async function load(s: SignalStore, ds: string): Promise<{ raw: string | null; pilots: Pilot[] }> {
  const raw = await s.getSetting(key(ds));
  return { raw, pilots: JSON.parse(raw ?? "[]") as Pilot[] };
}
const all = async (s: SignalStore, ds: string) => (await load(s, ds)).pilots;
export const activePilot = async (s: SignalStore, ds: string, asOf: string) =>
  (await all(s, ds)).find((p) => p.status === "active" && p.as_of === asOf) ?? null;

/** pids hidden from the worklist and the plan while a pilot is active at this date. */
export async function holdoutSet(s: SignalStore, ds: string, asOf: string): Promise<Set<string>> {
  const p = await activePilot(s, ds, asOf);
  if (!p) return new Set();
  const w = await getWorklist(ds, asOf);
  return new Set(
    (w?.rows ?? [])
      .filter((r) => p.actions.includes(r.action) && isHoldout(p.seed, r.pid, p.holdout_share))
      .map((r) => r.pid),
  );
}

async function audit(store: SignalStore, req: Request, a: Auth, event: string, details: unknown) {
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event,
    pid: null,
    details: JSON.stringify(details),
  });
}

const startBody = z
  .object({
    actions: z.array(z.enum(ACTIONS)).min(1),
    holdout_share: z.number().min(0.05).max(0.5).default(0.2),
  })
  .strict();

async function body(req: Request) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

export async function start(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
) {
  if (!p.dataset || !p.asOf || !(await isKnown(p.dataset, p.asOf)))
    return fail(404, "unknown dataset or scoring date");
  if (await activePilot(store, p.dataset, p.asOf))
    return fail(409, "a pilot is already active for this dataset and date");
  const b = startBody.safeParse(await body(req));
  if (!b.success)
    return fail(
      400,
      "choose the actions in scope and a holdout share between 5% and 50%",
      b.error.issues,
    );
  const w = await getWorklist(p.dataset, p.asOf);
  const seed = randomBytes(8).toString("hex");
  const inScope = (w?.rows ?? []).filter((r) =>
    b.data.actions.includes(r.action as (typeof ACTIONS)[number]),
  );
  const holdout = inScope.filter((r) => isHoldout(seed, r.pid, b.data.holdout_share)).length;
  const { raw, pilots } = await load(store, p.dataset);
  if (pilots.some((x) => x.status === "active" && x.as_of === p.asOf))
    return fail(409, "a pilot is already active for this dataset and date");
  const pilot: Pilot = {
    id: `pl${pilots.length + 1}`,
    dataset: p.dataset,
    as_of: p.asOf,
    actions: b.data.actions,
    holdout_share: b.data.holdout_share,
    seed,
    started_by: a.user.id,
    started_name: a.user.display_name,
    started_at: new Date().toISOString(),
    status: "active",
    assigned: { treatment: inScope.length - holdout, holdout },
  };
  // compare-and-set: a concurrent start or stop makes this one fail instead of overwriting it
  if (!(await store.casSetting(key(p.dataset), raw, JSON.stringify([...pilots, pilot]))))
    return fail(409, "the pilot list changed at the same time; reload and try again");
  await audit(store, req, a, "pilot_started", {
    pilot: pilot.id,
    dataset: pilot.dataset,
    as_of: pilot.as_of,
    actions: pilot.actions,
    holdout_share: pilot.holdout_share,
    seed,
    assigned: pilot.assigned,
  });
  return json({ pilot }, 201);
}

export async function stop(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
) {
  if (!p.dataset || !p.asOf) return fail(404, "unknown dataset or scoring date");
  const { raw, pilots } = await load(store, p.dataset);
  const cur = pilots.find((x) => x.status === "active" && x.as_of === p.asOf);
  if (!cur) return fail(409, "no active pilot");
  cur.status = "stopped";
  cur.stopped_at = new Date().toISOString();
  if (!(await store.casSetting(key(p.dataset), raw, JSON.stringify(pilots))))
    return fail(409, "the pilot list changed at the same time; reload and try again");
  await audit(store, req, a, "pilot_stopped", { pilot: cur.id });
  return json({ pilot: cur });
}

/** Difference in proportions (treatment − holdout) with a normal-approximation 95% CI. */
export function diffCI(t: { n: number; k: number }, h: { n: number; k: number }) {
  if (!t.n || !h.n) return null;
  const pt = t.k / t.n;
  const ph = h.k / h.n;
  const se = Math.sqrt((pt * (1 - pt)) / t.n + (ph * (1 - ph)) / h.n);
  const d = pt - ph;
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  return {
    treatment: r(pt),
    holdout: r(ph),
    difference: r(d),
    ci95: [r(d - 1.96 * se), r(d + 1.96 * se)],
  };
}

function liveMeasures(p: Pilot, decisions: Decision[], holdout: Set<string>) {
  const since = decisions.filter(
    (d) =>
      d.ts >= p.started_at && d.dataset === p.dataset && d.as_of === p.as_of && !holdout.has(d.pid),
  );
  const contacts = since.filter((d) => d.decision !== "propose");
  const unsuitable = contacts.filter((d) => d.decision === "reject");
  const sell = since.filter((d) => d.decision === "propose");
  const approved = sell.filter((d) => d.status === "approved");
  const byUser = new Map<string, string[]>();
  for (const d of since) byUser.set(d.user_id, [...(byUser.get(d.user_id) ?? []), d.ts]);
  const gaps: number[] = [];
  for (const ts of byUser.values()) {
    const s = [...ts].sort();
    for (let i = 1; i < s.length; i++) {
      const m = (Date.parse(s[i]!) - Date.parse(s[i - 1]!)) / 60000;
      if (m > 0 && m < 120) gaps.push(m); // gaps over 2 hours are breaks, not review time
    }
  }
  gaps.sort((x, y) => x - y);
  return {
    decisions: since.length,
    unsuitable_contact_rate: contacts.length
      ? Math.round((unsuitable.length / contacts.length) * 1e4) / 1e4
      : null,
    unsuitable_definition:
      "share of treatment decisions recorded as 'reject' (with the staff member's reason)",
    sell_take_up: sell.length ? { proposed: sell.length, approved: approved.length } : null,
    staff_minutes_per_decision_median: gaps.length
      ? Math.round(gaps[Math.floor(gaps.length / 2)]! * 10) / 10
      : null,
    retained_activity_90d: null,
    retained_note:
      "Measured 90 days after the pilot starts, from new transaction data. No outcome is available yet, and none is estimated.",
  };
}

export async function dashboard(store: SignalStore, p: { dataset?: string; asOf?: string }) {
  if (!p.dataset || !p.asOf || !(await isKnown(p.dataset, p.asOf)))
    return fail(404, "unknown dataset or scoring date");
  const pilots = (await all(store, p.dataset)).filter((x) => x.as_of === p.asOf);
  const decisions = await store.listDecisions({ dataset: p.dataset });
  const out = [];
  for (const pl of pilots) {
    const w = await getWorklist(p.dataset, pl.as_of);
    const hold = new Set(
      (w?.rows ?? [])
        .filter((r) => pl.actions.includes(r.action) && isHoldout(pl.seed, r.pid, pl.holdout_share))
        .map((r) => r.pid),
    );
    out.push({ ...pl, measures: liveMeasures(pl, decisions, hold) });
  }
  return json({ pilots: out.reverse(), actions: ACTIONS });
}

const replayBody = z
  .object({
    actions: z.array(z.enum(ACTIONS)).min(1),
    holdout_share: z.number().min(0.05).max(0.5).default(0.2),
    seed: z
      .string()
      .regex(/^[0-9a-f]{4,32}$/)
      .optional(),
  })
  .strict();

/** Historical replay: assign at the dataset's train date; outcomes are the engine's recorded 90-day activity. */
export async function replay(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
) {
  if (!p.dataset || !(await isKnown(p.dataset))) return fail(404, "unknown dataset");
  const b = replayBody.safeParse(await body(req));
  if (!b.success) return fail(400, "invalid replay settings", b.error.issues);
  const ds = (await getIndex()).datasets.find((d) => d.name === p.dataset)!;
  const train = ds.dates.find((d) => d.role === "train")?.as_of;
  if (!train) return fail(409, "this dataset has no train date to replay");
  const w = await getWorklist(p.dataset, train);
  if (!w) return fail(404, "no worklist at the train date");
  const seed = b.data.seed ?? randomBytes(8).toString("hex");
  const t = { n: 0, k: 0 };
  const h = { n: 0, k: 0 };
  let unknown = 0;
  for (const r of w.rows) {
    if (!b.data.actions.includes(r.action as (typeof ACTIONS)[number])) continue;
    const o = w.outcomes.get(r.pid);
    if (o === null || o === undefined) {
      unknown += 1;
      continue;
    }
    const g = isHoldout(seed, r.pid, b.data.holdout_share) ? h : t;
    g.n += 1;
    g.k += o === 0 ? 1 : 0; // retained = any customer-initiated activity in the 90 days after the date
  }
  const res = diffCI(t, h);
  await audit(store, req, a, "pilot_replay_run", {
    dataset: p.dataset,
    train,
    seed,
    actions: b.data.actions,
    holdout_share: b.data.holdout_share,
  });
  return json({
    label: REPLAY_LABEL,
    dataset: p.dataset,
    assigned_at: train,
    outcome_at: "90 days after the assignment date (engine outcome, recorded in the extract)",
    seed,
    actions: b.data.actions,
    holdout_share: b.data.holdout_share,
    treatment: t,
    holdout: h,
    unknown_outcome: unknown,
    retained_activity_90d: res,
    interpretation:
      "Both groups received the same (normal) service in the historical data, so any difference is chance. A CI that includes 0 is the expected result; it is not evidence about SIGNAL's effect.",
  });
}
