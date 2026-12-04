// Run 3: campaign lists. The Marketing Head defines a campaign by criteria only (segment, branch, value tier,
// alert stage); the Marketing Head never sees the customers. Relationship and Branch Managers see the matching
// customers in their own portfolio as leads, with the campaign name, on their home screen and worklist.
// SIGNAL never contacts anyone: a lead is a suggestion for staff.
import { measureReturns } from "./contact-outcomes";
import { createHash } from "node:crypto";
import { z } from "zod";

import { fail, json, scope, type Allowed } from "./api-v1";
import {
  getAlerts,
  getDirectory,
  getIndex,
  getOffers,
  getRevenue,
  getWorklist,
  type Person,
} from "./engine-data";
import { listFollowUps, OUTCOME_LABEL } from "./followups";
import { ipHash, type Auth } from "./security/session";
import type { SignalStore } from "./security/store";

const text = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{N} &/().,'-]+$/u);
export const criteriaSchema = z
  .object({
    segment: text.optional(),
    branch: text.optional(),
    tier: z.enum(["High", "Mid", "Standard"]).optional(),
    stage: z.enum(["Early warning", "At risk", "Dormant"]).optional(),
    product: text.optional(), // customers who fit this product (engine offers.json); the offer still needs approval
  })
  .strict()
  .refine((c) => Object.keys(c).length > 0, "pick at least one criterion");
const createBody = z
  .object({
    name: z
      .string()
      .trim()
      .min(3)
      .max(80)
      .regex(/^[\p{L}\p{N} &/().,'!?:-]+$/u),
    note: z.string().trim().max(300).default(""),
    criteria: criteriaSchema,
    channel: z.enum(["call", "message", "email"]).optional(),
    message: z.string().trim().max(600).optional(),
    /** The data date the campaign started on (default: the date being viewed); must not be later than it. */
    launch_as_of: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict();
export type Criteria = z.infer<typeof criteriaSchema>;
export interface Campaign {
  id: string;
  name: string;
  note: string;
  criteria: Criteria;
  created_by: string;
  created_at: string;
  active: boolean;
  /** The data date the campaign was launched on: its customers are matched on this date for the results. */
  launch_as_of?: string;
  /** Share of the campaign's customers held back as a control group (not given to staff as leads), in %. */
  holdout_pct?: number;
  /** How Marketing suggests staff reach the customers, and the wording to use. Suggestions only: staff send. */
  channel?: "call" | "message" | "email";
  message?: string;
}
/** The control-group share for new campaigns: a random 10% of the matching customers, fixed per campaign. */
export const HOLDOUT_PCT = 10;
/** Deterministic random split: the same customer is always in or out of a campaign's control group. */
export const inHoldout = (c: Pick<Campaign, "id" | "holdout_pct">, pid: string) =>
  (c.holdout_pct ?? 0) > 0 &&
  parseInt(createHash("sha256").update(`${c.id}:${pid}`).digest("hex").slice(0, 8), 16) % 100 <
    (c.holdout_pct ?? 0);
const key = (ds: string) => `campaigns:${ds}`;
async function list(store: SignalStore, ds: string): Promise<Campaign[]> {
  const v = await store.getSetting(key(ds));
  return v ? (JSON.parse(v) as Campaign[]) : [];
}

/** The customers a set of criteria can match on one data date, and a test for one customer against criteria. */
async function matcher(ds: string, asOf: string, needProduct: boolean, allowed: Allowed) {
  const [rev, al, dir, offers] = await Promise.all([
    getRevenue(ds, asOf),
    getAlerts(ds, asOf),
    getDirectory(ds),
    needProduct ? getOffers(ds, asOf) : null,
  ]);
  const fitsProduct = (pid: string, product: string) => {
    const ix = offers?.products.indexOf(product) ?? -1;
    return ix >= 0 && (offers?.byPid[pid]?.[0] ?? []).some((r) => Number(r[0]) === ix);
  };
  const pids = [
    ...new Set<string>([...(rev?.byPid.keys() ?? []), ...(al?.byPid.keys() ?? [])]),
  ].filter((pid) => !allowed || allowed(pid, dir.byPid.get(pid) ?? null));
  const test = (pid: string, k: Criteria) => {
    const p: Person | null = dir.byPid.get(pid) ?? null;
    if (k.segment && p?.segment !== k.segment) return false;
    if (k.branch && p?.branch !== k.branch) return false;
    if (k.tier && rev?.byPid.get(pid)?.tier !== k.tier) return false;
    if (k.stage && al?.byPid.get(pid)?.stage !== k.stage) return false;
    if (k.product && !fitsProduct(pid, k.product)) return false;
    return true;
  };
  return { pids, test, rev, al };
}

/** pid → campaign names, for active campaigns, at this scoring date. */
export async function campaignMatches(
  store: SignalStore,
  ds: string,
  asOf: string,
  allowed: Allowed,
): Promise<{ campaigns: Campaign[]; byPid: Map<string, string[]>; counts: Map<string, number> }> {
  const campaigns = (await list(store, ds)).filter((c) => c.active);
  const byPid = new Map<string, string[]>();
  const counts = new Map<string, number>();
  if (!campaigns.length) return { campaigns, byPid, counts };
  const m = await matcher(
    ds,
    asOf,
    campaigns.some((c) => c.criteria.product),
    allowed,
  );
  for (const pid of m.pids)
    for (const c of campaigns) {
      if (!m.test(pid, c.criteria) || inHoldout(c, pid)) continue; // the control group is not a lead
      byPid.set(pid, [...(byPid.get(pid) ?? []), c.name]);
      counts.set(c.id, (counts.get(c.id) ?? 0) + 1);
    }
  return { campaigns, byPid, counts };
}

const rounded = (n: number) =>
  n < 10 ? { value: null, suppressed: true } : { value: 5 * Math.round(n / 5), suppressed: false };

/** GET: campaigns with their size (Marketing: rounded across the bank; staff: their own leads). */
export async function listCampaigns(
  store: SignalStore,
  p: { dataset?: string; asOf?: string },
  url: URL,
  allowed: Allowed,
  staff: boolean,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const all = await list(store, sc.dataset);
  const { byPid, counts } = await campaignMatches(store, sc.dataset, sc.asOf, allowed);
  const out: Record<string, unknown> = {
    campaigns: all.map((c) => ({
      ...c,
      size: !c.active
        ? null
        : staff
          ? { value: counts.get(c.id) ?? 0, suppressed: false }
          : rounded(counts.get(c.id) ?? 0),
    })),
  };
  if (staff && url.searchParams.get("leads") === "1") {
    const [rev, al, dir] = await Promise.all([
      getRevenue(sc.dataset, sc.asOf),
      getAlerts(sc.dataset, sc.asOf),
      getDirectory(sc.dataset),
    ]);
    out["leads"] = [...byPid.entries()]
      .map(([pid, names]) => ({
        pid,
        campaigns: names,
        person: dir.byPid.get(pid) ?? null,
        money: rev?.byPid.get(pid) ?? null,
        alert: al?.byPid.get(pid) ?? null,
      }))
      .sort((x, y) => (y.money?.estimated_revenue_usd ?? 0) - (x.money?.estimated_revenue_usd ?? 0))
      .slice(0, 200);
  }
  return json(out);
}

async function save(store: SignalStore, ds: string, f: (cs: Campaign[]) => Campaign[]) {
  for (let i = 0; i < 3; i++) {
    const before = await store.getSetting(key(ds));
    const next = f(before ? (JSON.parse(before) as Campaign[]) : []);
    if (await store.casSetting(key(ds), before, JSON.stringify(next))) return true;
  }
  return false;
}

export async function createCampaign(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid JSON");
  }
  const b = createBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid campaign", b.error.issues);
  const launch = b.data.launch_as_of ?? sc.asOf;
  const known = ((await getIndex()).datasets.find((d) => d.name === sc.dataset)?.dates ?? []).some(
    (d) => d.as_of === launch,
  );
  if (!known || launch > sc.asOf)
    return fail(
      400,
      "the start date must be one of this data's dates, not after the date being viewed",
    );
  const c: Campaign = {
    id: `cmp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: b.data.name,
    note: b.data.note,
    criteria: b.data.criteria,
    created_by: a.user.display_name,
    created_at: new Date().toISOString(),
    active: true,
    launch_as_of: launch,
    holdout_pct: HOLDOUT_PCT,
    ...(b.data.channel ? { channel: b.data.channel } : {}),
    ...(b.data.message ? { message: b.data.message } : {}),
  };
  if (!(await save(store, sc.dataset, (cs) => [...cs, c].slice(-50))))
    return fail(409, "someone else changed the campaigns; try again");
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event: "campaign_created",
    pid: null,
    details: JSON.stringify({ dataset: sc.dataset, id: c.id, name: c.name, criteria: c.criteria }),
  });
  return json({ campaign: c }, 201);
}

export async function closeCampaign(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string; id?: string },
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const all = await list(store, sc.dataset);
  if (!all.some((c) => c.id === p.id)) return fail(404, "unknown campaign");
  if (
    !(await save(store, sc.dataset, (cs) =>
      cs.map((c) => (c.id === p.id ? { ...c, active: false } : c)),
    ))
  )
    return fail(409, "someone else changed the campaigns; try again");
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event: "campaign_closed",
    pid: null,
    details: JSON.stringify({ dataset: sc.dataset, id: p.id }),
  });
  return json({ ok: true });
}

// ------------------------------------------------------------------------------------------ results
const STAGE_ORDER = ["Active", "Early warning", "At risk", "Dormant", "Silent longer"] as const;
const DAY = 86_400_000;

/**
 * GET campaigns/:id/results: what happened to a campaign's customers, measured on a later data date.
 * Customers are matched on the start date with the campaign's criteria; a random 10% of them is held back as a
 * control group (never given to staff as leads). "Transacted again" means the engine's days-silent at the results
 * date is shorter than the time since the start, i.e. a transaction the customer made after the start date. The
 * difference between the campaign group and the control group is the campaign's measured effect.
 * Marketing and Head Office see rounded counts (groups under 10 hidden); staff see their own scope.
 */
export async function campaignResults(
  store: SignalStore,
  p: { dataset?: string; asOf?: string; id?: string },
  allowed: Allowed,
  staff: boolean,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const c = (await list(store, sc.dataset)).find((x) => x.id === p.id);
  if (!c) return fail(404, "unknown campaign");
  const dates = ((await getIndex()).datasets.find((d) => d.name === sc.dataset)?.dates ?? []).map(
    (d) => d.as_of,
  );
  const base = {
    campaign: { id: c.id, name: c.name, criteria: c.criteria, created_at: c.created_at },
    holdout_pct: c.holdout_pct ?? 0,
  };
  if (!c.launch_as_of)
    return json({
      ...base,
      status: "no_launch_date",
      message:
        "This campaign was created before results were tracked. Create it again to see results.",
    });
  const A = c.launch_as_of;
  const later = dates.filter((d) => d > A);
  if (sc.asOf <= A)
    return json({
      ...base,
      status: "waiting",
      launch_as_of: A,
      later_dates: later,
      message: later.length
        ? `Results compare the start date (${A}) with a later data date (${later.at(-1)}).`
        : `Results appear once data newer than the start date (${A}) is uploaded.`,
    });
  const B = sc.asOf;
  const gap = Math.round((Date.parse(`${B}T00:00:00Z`) - Date.parse(`${A}T00:00:00Z`)) / DAY);
  const [mA, wA, revB, propRaw, logged] = await Promise.all([
    matcher(sc.dataset, A, Boolean(c.criteria.product), allowed),
    getWorklist(sc.dataset, A),
    getRevenue(sc.dataset, B),
    store.getSetting(`offer_proposals:${sc.dataset}`),
    listFollowUps(store, sc.dataset),
  ]);
  if (!revB)
    return fail(404, "results need engine outputs for the later date (run engine build)");
  const cohort = mA.pids.filter((pid) => mA.test(pid, c.criteria));
  const evidence = await measureReturns(sc.dataset, B, cohort.map((pid) => ({ id: pid, pid, start: A })));
  if (!evidence) return json({
    ...base, status: "unavailable", launch_as_of: A, results_as_of: B,
    message: "Return outcomes are unavailable until this dataset's engine outputs are rebuilt.",
  });
  const measuredDays = Math.round((Date.parse(evidence.observed_through) - Date.parse(A)) / DAY);
  if (measuredDays < evidence.window_days) return json({
    ...base, status: "waiting", launch_as_of: A, later_dates: later,
    message: `The ${evidence.window_days}-day return window is still open in this dataset.`,
  });
  const sinceLaunch = logged.filter((x) => x.created_at >= c.created_at);
  const contacted = new Set(sinceLaunch.map((x) => x.pid));
  type G = { n: number; back: number; usd: number | null };
  const g = (): G => ({ n: 0, back: 0, usd: 0 });
  const campStage = new Map<string, G>();
  const holdStage = new Map<string, G>();
  const camp = g();
  const hold = g();
  const reached = g();
  const notReached = g();
  let targeted = 0;
  let held = 0;
  const members = new Set<string>();
  for (const pid of cohort) {
    const control = inHoldout(c, pid);
    targeted++;
    if (control) held++;
    else members.add(pid);
    if (!revB.byPid.has(pid)) continue; // no longer in the data: not counted either way
    // not in the alerts: active if SIGNAL still watched them on the start date, else silent for longer
    const stage = mA.al?.byPid.get(pid)?.stage ?? (wA?.byPid.has(pid) ? "Active" : "Silent longer");
    const b = evidence.outcomes[pid]?.status === "returned";
    const usd = b ? (revB.byPid.get(pid)?.estimated_revenue_usd ?? null) : 0;
    const add = (y: G) => {
      y.n++;
      if (b) y.back++;
      y.usd = y.usd === null || usd === null ? null : y.usd + usd;
    };
    const m = control ? holdStage : campStage;
    const x = m.get(stage) ?? g();
    add(x);
    m.set(stage, x);
    if (control) add(hold);
    else {
      add(camp);
      add(contacted.has(pid) ? reached : notReached);
    }
  }
  const proposals = (
    propRaw
      ? (JSON.parse(propRaw) as {
          pid: string;
          product: string;
          status: string;
          proposed_at: string;
        }[])
      : []
  ).filter(
    (o) =>
      members.has(o.pid) &&
      o.proposed_at >= c.created_at &&
      (!c.criteria.product || o.product === c.criteria.product),
  );
  const cnt = (n: number) => (staff ? { value: n, suppressed: false } : rounded(n));
  // a rate needs 10 or more customers; for Marketing and Head Office it is not shown when it would reveal 1 to 9
  const small = (k: number) => !staff && k > 0 && k < 10;
  const rate = (y: G | undefined) =>
    y && y.n >= 10 && !small(y.back) && !small(y.n - y.back)
      ? Math.round((1000 * y.back) / y.n) / 10
      : null;
  const rc = rate(camp);
  const rh = rate(hold);
  const rows = STAGE_ORDER.filter((st) => campStage.has(st) || holdStage.has(st)).map((st) => ({
    stage: st,
    customers: cnt(campStage.get(st)?.n ?? 0),
    back: cnt(campStage.get(st)?.back ?? 0),
    rate: rate(campStage.get(st)),
    control_rate: rate(holdStage.get(st)),
  }));
  return json({
    ...base,
    status: "ok",
    launch_as_of: A,
    results_as_of: B,
    days: evidence.window_days,
    simulated: (await getIndex()).datasets.some((entry) => entry.name === sc.dataset && entry.engineering_test_only),
    targeted: cnt(targeted),
    control: cnt(held),
    tracked: cnt(camp.n),
    back: cnt(camp.back),
    rate: rc,
    control_tracked: cnt(hold.n),
    control_rate: rh,
    lift_points: rc !== null && rh !== null ? Math.round(10 * (rc - rh)) / 10 : null,
    revenue_back_usd: camp.back >= (staff ? 1 : 10) && camp.usd !== null ?
      (staff ? Math.round(camp.usd) : 1000 * Math.round(camp.usd / 1000)) : null,
    follow_up: {
      contacted: cnt(reached.n),
      contacted_rate: rate(reached),
      not_contacted: cnt(notReached.n),
      not_contacted_rate: rate(notReached),
      by_outcome: Object.entries(OUTCOME_LABEL).map(([k, label]) => ({
        outcome: k,
        label,
        customers: cnt(
          new Set(
            sinceLaunch.filter((x) => x.outcome === k && members.has(x.pid)).map((x) => x.pid),
          ).size,
        ),
      })),
      offers_proposed: cnt(proposals.length),
      offers_approved: cnt(proposals.filter((o) => o.status === "approved").length),
    },
    by_stage: rows,
    notes: [
      `Customers matched the campaign on ${A}; results are measured on ${B} (${gap} days later).`,
      `"Returned" means a completed customer-initiated transaction within ${evidence.window_days} days after ${A}.`,
      (c.holdout_pct ?? 0) > 0
        ? `Control group: a random ${c.holdout_pct}% of the matching customers, held back and never given to staff as leads. The comparison uses the same observation window for each group.`
        : "This campaign has no control group, so its effect cannot be measured; create it again to add one.",
      "Revenue from customers who returned: estimated yearly fees at the results date, excluding interest and balances.",
      ...(c.created_at.slice(0, 10) > B
        ? [
            `The results date (${B}) is before the campaign was created (${c.created_at.slice(0, 10)}), so staff could not have acted on it yet: the two groups should be about the same. Treat this as a historical comparison.`,
          ]
        : []),
      ...(staff
        ? []
        : ["Counts are rounded to the nearest 5; groups under 10 customers are not shown."]),
    ],
  });
}
