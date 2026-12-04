// Product offers (Part C): the engine says which products fit each customer and why (offers.json, rules in
// engine/decide.py). Staff PROPOSE an offer, a Branch Manager APPROVES or DECLINES it (never their own), and SIGNAL
// contacts nobody. Proposals are kept in the settings store under offer_proposals:<dataset> (no new table).
// The money shown is the customer's estimated yearly fee revenue, not what the product would earn.
import { z } from "zod";

import { fail, json, scope, type Allowed } from "./api-v1";
import { effective } from "./definitions";
import { getDirectory, getOffers, getRevenue, getWorklist, type OffersFile } from "./engine-data";
import { ipHash, type Auth } from "./security/session";
import type { SignalStore } from "./security/store";

export type Status = "proposed" | "approved" | "declined";
export interface Proposal {
  id: string;
  as_of: string;
  pid: string;
  product: string;
  reason: string;
  status: Status;
  proposed_by: { id: string; username: string; name: string; role: string };
  proposed_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
}
const key = (ds: string) => `offer_proposals:${ds}`;
async function list(store: SignalStore, ds: string): Promise<Proposal[]> {
  const v = await store.getSetting(key(ds));
  return v ? (JSON.parse(v) as Proposal[]) : [];
}
async function save(store: SignalStore, ds: string, f: (xs: Proposal[]) => Proposal[]) {
  for (let i = 0; i < 3; i++) {
    const before = await store.getSetting(key(ds));
    const next = f(before ? (JSON.parse(before) as Proposal[]) : []);
    if (await store.casSetting(key(ds), before, JSON.stringify(next.slice(-5000)))) return true;
  }
  return false;
}
const audit = (
  store: SignalStore,
  req: Request,
  a: Auth,
  event: string,
  pid: string | null,
  details: Record<string, unknown>,
) =>
  store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event,
    pid,
    details: JSON.stringify(details),
  });

const NOTE =
  "Suggested only. A Branch Manager approves every offer and SIGNAL contacts nobody. The money is the customer's estimated yearly fee revenue, not what the product would earn.";

/** The catalogue as people read it, keyed by product name. */
async function catalogue(store: SignalStore) {
  const d = await effective(store);
  return new Map(d.products.catalogue.map((p) => [p.name, p]));
}
type Entry = Awaited<ReturnType<typeof catalogue>> extends Map<string, infer E> ? E : never;
const shape = (o: OffersFile, cat: Map<string, Entry>, rows: (string | number)[][]) =>
  rows
    .map((r) => {
      const name = o.products[Number(r[0])]!;
      const c = cat.get(name);
      return {
        product: name,
        display_name: c?.display_name ?? name,
        description: c?.description ?? "",
        reason: String(r[1]),
        would_fit: r[2] === undefined ? null : String(r[2]),
        active: c?.active ?? true,
      };
    })
    .filter((x) => x.active);

/** GET one customer's suggested offers, the held-back ones with the reason, and each offer's status. */
export async function forCustomer(
  store: SignalStore,
  p: { dataset?: string; asOf?: string; pid?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const pid = p.pid ?? "";
  const dir = await getDirectory(sc.dataset);
  if (allowed && !allowed(pid, dir.byPid.get(pid) ?? null)) return fail(404, "unknown customer");
  const [o, cat, rev, props] = await Promise.all([
    getOffers(sc.dataset, sc.asOf),
    catalogue(store),
    getRevenue(sc.dataset, sc.asOf),
    list(store, sc.dataset),
  ]);
  if (!o) return fail(404, "no offers for this date (run engine build)");
  const row = o.byPid[pid] ?? [[], []];
  const mine = props.filter((x) => x.pid === pid);
  const status = (product: string) => {
    const x = [...mine].reverse().find((y) => y.product === product);
    return x ? { status: x.status, proposal_id: x.id, review_reason: x.review_reason } : null;
  };
  return json({
    pid,
    as_of: sc.asOf,
    note: NOTE,
    estimated_revenue_usd: rev?.byPid.get(pid)?.estimated_revenue_usd ?? null,
    offers: shape(o, cat, row[0]).map((x) => ({
      ...x,
      ...(status(x.product) ?? { status: null }),
    })),
    blocked: shape(o, cat, row[1]),
  });
}

const proposeBody = z
  .object({
    pid: z.string().regex(/^C-\d{3,}$/),
    product: z.string().trim().min(1).max(80),
    reason: z.string().trim().max(500).default(""),
  })
  .strict();

/** POST: a Relationship or Branch Manager proposes one of the customer's suggested offers. */
export async function propose(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid JSON");
  }
  const b = proposeBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid proposal", b.error.issues);
  const dir = await getDirectory(sc.dataset);
  if (allowed && !allowed(b.data.pid, dir.byPid.get(b.data.pid) ?? null))
    return fail(404, "unknown customer");
  const [o, cat, wl] = await Promise.all([
    getOffers(sc.dataset, sc.asOf),
    catalogue(store),
    getWorklist(sc.dataset, sc.asOf),
  ]);
  if (!o) return fail(404, "no offers for this date (run engine build)");
  const fits = shape(o, cat, o.byPid[b.data.pid]?.[0] ?? []);
  const fit = fits.find((x) => x.product === b.data.product);
  if (!fit)
    return fail(
      409,
      "that product is not a suggested offer for this customer (it may be held back, held already, or not fit)",
    );
  void wl;
  const prop: Proposal = {
    id: `of_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    as_of: sc.asOf,
    pid: b.data.pid,
    product: b.data.product,
    reason: b.data.reason || fit.reason,
    status: "proposed",
    proposed_by: {
      id: a.user.id,
      username: a.user.username,
      name: a.user.display_name,
      role: a.user.role,
    },
    proposed_at: new Date().toISOString(),
    reviewed_by: null,
    reviewed_at: null,
    review_reason: null,
  };
  let dup = false;
  const ok = await save(store, sc.dataset, (xs) => {
    dup = xs.some(
      (x) => x.pid === prop.pid && x.product === prop.product && x.status === "proposed",
    );
    return dup ? xs : [...xs, prop];
  });
  if (dup) return fail(409, "this offer is already waiting for approval");
  if (!ok) return fail(409, "someone else changed the offers; try again");
  await audit(store, req, a, "offer_proposed", prop.pid, {
    id: prop.id,
    product: prop.product,
    dataset: sc.dataset,
    as_of: sc.asOf,
  });
  return json({ proposal: prop }, 201);
}

/** GET the offers waiting for the Branch Manager: customer, product, reason, revenue at stake. */
export async function pending(
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const [props, cat, dir, rev] = await Promise.all([
    list(store, sc.dataset),
    catalogue(store),
    getDirectory(sc.dataset),
    getRevenue(sc.dataset, sc.asOf),
  ]);
  const rows = props
    .filter(
      (x) => x.status === "proposed" && (!allowed || allowed(x.pid, dir.byPid.get(x.pid) ?? null)),
    )
    .map((x) => ({
      ...x,
      display_name: cat.get(x.product)?.display_name ?? x.product,
      person: dir.byPid.get(x.pid) ?? null,
      estimated_revenue_usd: rev?.byPid.get(x.pid)?.estimated_revenue_usd ?? null,
      own: x.proposed_by.id === a.user.id,
    }));
  return json({ note: NOTE, rows });
}

const reviewBody = z
  .object({
    decision: z.enum(["approve", "decline"]),
    reason: z.string().trim().max(500).default(""),
  })
  .strict();

/** POST: the Branch Manager approves or declines; never their own proposal (four-eyes). */
export async function review(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string; id?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid JSON");
  }
  const b = reviewBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid review", b.error.issues);
  if (b.data.decision === "decline" && !b.data.reason)
    return fail(400, "a reason is required to decline");
  const dir = await getDirectory(sc.dataset);
  const all = await list(store, sc.dataset);
  const x = all.find((y) => y.id === p.id);
  if (!x) return fail(404, "unknown offer");
  if (allowed && !allowed(x.pid, dir.byPid.get(x.pid) ?? null)) return fail(404, "unknown offer");
  if (x.status !== "proposed") return fail(409, "this offer was already reviewed");
  if (x.proposed_by.id === a.user.id)
    return fail(403, "four-eyes rule: you cannot approve or decline your own proposal");
  const status: Status = b.data.decision === "approve" ? "approved" : "declined";
  let lost = false;
  const ok = await save(store, sc.dataset, (xs) => {
    const cur = xs.find((y) => y.id === x.id);
    if (!cur || cur.status !== "proposed") {
      lost = true;
      return xs;
    }
    return xs.map((y) =>
      y.id === x.id
        ? {
            ...y,
            status,
            reviewed_by: a.user.display_name,
            reviewed_at: new Date().toISOString(),
            review_reason: b.data.reason || null,
          }
        : y,
    );
  });
  if (lost) return fail(409, "this offer was already reviewed");
  if (!ok) return fail(409, "someone else changed the offers; try again");
  await audit(store, req, a, status === "approved" ? "offer_approved" : "offer_declined", x.pid, {
    id: x.id,
    product: x.product,
    reason: b.data.reason,
  });
  return json({ ok: true, status });
}

const rounded = (n: number) =>
  n < 10 ? { value: null, suppressed: true } : { value: 5 * Math.round(n / 5), suppressed: false };
const thousand = (n: number) => 1000 * Math.round(n / 1000);

/** GET for the Marketing Head and Head Office: per product, how many customers fit, the revenue and the segment. Totals only. */
export async function productView(
  store: SignalStore,
  p: { dataset?: string; asOf?: string },
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const [o, cat, dir, rev] = await Promise.all([
    getOffers(sc.dataset, sc.asOf),
    catalogue(store),
    getDirectory(sc.dataset),
    getRevenue(sc.dataset, sc.asOf),
  ]);
  if (!o) return fail(404, "no offers for this date (run engine build)");
  const agg = new Map<string, { n: number; usd: number; seg: Map<string, number> }>();
  for (const [pid, [offers]] of Object.entries(o.byPid))
    for (const r of offers) {
      const name = o.products[Number(r[0])]!;
      if (cat.get(name)?.active === false) continue;
      const a = agg.get(name) ?? { n: 0, usd: 0, seg: new Map() };
      a.n += 1;
      a.usd += rev?.byPid.get(pid)?.estimated_revenue_usd ?? 0;
      const s = dir.byPid.get(pid)?.segment ?? "Not recorded";
      a.seg.set(s, (a.seg.get(s) ?? 0) + 1);
      agg.set(name, a);
    }
  const rows = [...cat.values()]
    .filter((c) => c.active)
    .map((c) => {
      const a = agg.get(c.name);
      const top = a ? [...a.seg.entries()].sort((x, y) => y[1] - x[1])[0] : undefined;
      return {
        product: c.name,
        display_name: c.display_name,
        fit: rounded(a?.n ?? 0),
        revenue_usd: !a || a.n < 10 ? null : thousand(a.usd),
        top_segment: top && top[1] >= 10 ? top[0] : null,
      };
    })
    .sort((x, y) => (y.fit.value ?? -1) - (x.fit.value ?? -1));
  return json({
    as_of: sc.asOf,
    note: "Customers whose profile fits each product, and their estimated yearly fee revenue today. This is not what the product would earn. Counts are rounded to the nearest 5; groups under 10 are not shown.",
    assessed: o.assessed,
    rows,
  });
}

/** GET the Branch Manager's team view: worklist size and contacts logged per relationship officer in the branch. */
export async function team(
  store: SignalStore,
  p: { dataset?: string; asOf?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const [wl, dir, users, audits] = await Promise.all([
    getWorklist(sc.dataset, sc.asOf),
    getDirectory(sc.dataset),
    store.listUsers(),
    store.listAudit({ limit: 5000 }),
  ]);
  const byOfficer = new Map<string, number>();
  for (const r of wl?.rows ?? []) {
    const who = dir.byPid.get(r.pid) ?? null;
    if (allowed && !allowed(r.pid, who)) continue;
    const o = who?.relationship_officer;
    if (o) byOfficer.set(o, (byOfficer.get(o) ?? 0) + 1);
  }
  const contactEvents = new Set([
    "whatsapp_sent",
    "contact_note",
    "decision_created",
    "followup_logged",
  ]);
  const contacts = new Map<string, number>();
  for (const e of audits)
    if (e.user_id && contactEvents.has(e.event))
      contacts.set(e.user_id, (contacts.get(e.user_id) ?? 0) + 1);
  const officers = users.filter((u) => u.role === "rm");
  const rows = [...byOfficer.entries()]
    .map(([officer, size]) => {
      const u = officers.find((x) => x.display_name === officer || x.username === officer);
      return { officer, worklist: size, contacts_logged: u ? (contacts.get(u.id) ?? 0) : null };
    })
    .sort((x, y) => y.worklist - x.worklist);
  return json({
    as_of: sc.asOf,
    note: "Contacts logged are contacts recorded in the Contact log, contact notes and decisions recorded under that person's sign-in. They are shown as not linked when no SIGNAL user matches the officer's name.",
    rows,
  });
}

/** The product name of an approved offer for this customer, or null: the AI draft about an offer needs the approval first. */
export async function approvedOffer(
  store: SignalStore,
  ds: string,
  pid: string,
  product: string,
): Promise<boolean> {
  return (await list(store, ds)).some(
    (x) => x.pid === pid && x.product === product && x.status === "approved",
  );
}
