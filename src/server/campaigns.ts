// Run 3: campaign lists. The Marketing Head defines a campaign by criteria only (segment, branch, value tier,
// alert stage); the Marketing Head never sees the customers. Relationship and Branch Managers see the matching
// customers in their own portfolio as leads, with the campaign name, on their home screen and worklist.
// SIGNAL never contacts anyone: a lead is a suggestion for staff.
import { z } from "zod";

import { fail, json, scope, type Allowed } from "./api-v1";
import { getAlerts, getDirectory, getOffers, getRevenue, type Person } from "./engine-data";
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
}
const key = (ds: string) => `campaigns:${ds}`;
async function list(store: SignalStore, ds: string): Promise<Campaign[]> {
  const v = await store.getSetting(key(ds));
  return v ? (JSON.parse(v) as Campaign[]) : [];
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
  const [rev, al, dir, offers] = await Promise.all([
    getRevenue(ds, asOf),
    getAlerts(ds, asOf),
    getDirectory(ds),
    campaigns.some((c) => c.criteria.product) ? getOffers(ds, asOf) : null,
  ]);
  const fitsProduct = (pid: string, product: string) => {
    const ix = offers?.products.indexOf(product) ?? -1;
    return ix >= 0 && (offers?.byPid[pid]?.[0] ?? []).some((r) => Number(r[0]) === ix);
  };
  const pids = new Set<string>([...(rev?.byPid.keys() ?? []), ...(al?.byPid.keys() ?? [])]);
  for (const pid of pids) {
    const p: Person | null = dir.byPid.get(pid) ?? null;
    if (allowed && !allowed(pid, p)) continue;
    const m = rev?.byPid.get(pid);
    const a = al?.byPid.get(pid);
    for (const c of campaigns) {
      const k = c.criteria;
      if (k.segment && p?.segment !== k.segment) continue;
      if (k.branch && p?.branch !== k.branch) continue;
      if (k.tier && m?.tier !== k.tier) continue;
      if (k.stage && a?.stage !== k.stage) continue;
      if (k.product && !fitsProduct(pid, k.product)) continue;
      byPid.set(pid, [...(byPid.get(pid) ?? []), c.name]);
      counts.set(c.id, (counts.get(c.id) ?? 0) + 1);
    }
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
  const c: Campaign = {
    id: `cmp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: b.data.name,
    note: b.data.note,
    criteria: b.data.criteria,
    created_by: a.user.display_name,
    created_at: new Date().toISOString(),
    active: true,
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
