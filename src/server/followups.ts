// Follow-ups: the contact log. After a call, message or visit, the Relationship or Branch Manager records what
// happened (channel, outcome, a short note) and, if needed, the date to follow up. SIGNAL never contacts a customer:
// staff make the contact with their own phone, WhatsApp or email and then log it here. Kept in the settings store
// under followups:<dataset>. The audit trail records the event, channel and outcome, never the note text.
// Marketing and Head Office see only rounded totals by channel and outcome (no customers, no notes).
import { z } from "zod";

import { fail, json, scope, type Allowed } from "./api-v1";
import { getDirectory } from "./engine-data";
import { ipHash, nowMs, type Auth } from "./security/session";
import type { SignalStore } from "./security/store";

export const CHANNELS = ["call", "message", "email", "visit"] as const;
export const OUTCOMES = [
  "reached",
  "no_answer",
  "call_back",
  "interested",
  "not_interested",
  "issue_resolved",
] as const;
export const CHANNEL_LABEL: Record<(typeof CHANNELS)[number], string> = {
  call: "Phone call",
  message: "Message (SMS or WhatsApp)",
  email: "Email",
  visit: "Branch visit",
};
export const OUTCOME_LABEL: Record<(typeof OUTCOMES)[number], string> = {
  reached: "Spoke to the customer",
  no_answer: "No answer",
  call_back: "Asked to be contacted later",
  interested: "Interested",
  not_interested: "Not interested",
  issue_resolved: "Problem fixed",
};

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createBody = z
  .object({
    pid: z.string().regex(/^C-\d{3,}$|^DB\d+$|^[A-Za-z0-9_-]{3,30}$/),
    channel: z.enum(CHANNELS),
    outcome: z.enum(OUTCOMES),
    note: z.string().trim().max(500).default(""),
    next_follow_up: day.optional(),
    campaign: z.string().trim().max(80).optional(),
  })
  .strict();

export interface FollowUp {
  id: string;
  pid: string;
  as_of: string;
  channel: (typeof CHANNELS)[number];
  outcome: (typeof OUTCOMES)[number];
  note: string;
  campaign: string | null;
  next_follow_up: string | null;
  done: boolean;
  by: { id: string; username: string; name: string; role: string };
  created_at: string;
}
const key = (ds: string) => `followups:${ds}`;
export async function listFollowUps(store: SignalStore, ds: string): Promise<FollowUp[]> {
  const v = await store.getSetting(key(ds));
  return v ? (JSON.parse(v) as FollowUp[]) : [];
}
async function save(store: SignalStore, ds: string, f: (xs: FollowUp[]) => FollowUp[]) {
  for (let i = 0; i < 3; i++) {
    const before = await store.getSetting(key(ds));
    const next = f(before ? (JSON.parse(before) as FollowUp[]) : []);
    if (await store.casSetting(key(ds), before, JSON.stringify(next.slice(-20000)))) return true;
  }
  return false;
}
const today = () => new Date(nowMs()).toISOString().slice(0, 10);

const view = (x: FollowUp) => ({
  id: x.id,
  pid: x.pid,
  channel: x.channel,
  channel_label: CHANNEL_LABEL[x.channel],
  outcome: x.outcome,
  outcome_label: OUTCOME_LABEL[x.outcome],
  note: x.note,
  campaign: x.campaign,
  next_follow_up: x.next_follow_up,
  done: x.done,
  by: x.by.name,
  created_at: x.created_at,
});

/** GET: one customer's contact history (newest first). Only customers in the person's own scope. */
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
  const xs = (await listFollowUps(store, sc.dataset)).filter((x) => x.pid === pid).reverse();
  return json({
    pid,
    follow_ups: xs.map(view),
    channels: CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] })),
    outcomes: OUTCOMES.map((o) => ({ value: o, label: OUTCOME_LABEL[o] })),
    note: "SIGNAL sends nothing. Contact the customer with your own phone, WhatsApp or email, then record it here. Do not write account numbers, balances or ID numbers in the note.",
  });
}

/** GET ?view=due: the person's open follow-ups, soonest first, overdue ones flagged. */
export async function due(
  store: SignalStore,
  p: { dataset?: string; asOf?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const dir = await getDirectory(sc.dataset);
  const t = today();
  const open = (await listFollowUps(store, sc.dataset))
    .filter(
      (x) =>
        !x.done && x.next_follow_up && (!allowed || allowed(x.pid, dir.byPid.get(x.pid) ?? null)),
    )
    .sort((a, b) => a.next_follow_up!.localeCompare(b.next_follow_up!));
  return json({
    today: t,
    follow_ups: open.slice(0, 100).map((x) => ({
      ...view(x),
      overdue: x.next_follow_up! < t,
      person: dir.byPid.get(x.pid) ?? null,
    })),
    total: open.length,
    overdue: open.filter((x) => x.next_follow_up! < t).length,
  });
}

const rounded = (n: number) =>
  n < 10 ? { value: null, suppressed: true } : { value: 5 * Math.round(n / 5), suppressed: false };

/** GET ?view=summary (Marketing Head, Head Office): contacts logged by channel and outcome, rounded; no customers. */
export async function summary(
  store: SignalStore,
  p: { dataset?: string; asOf?: string },
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const xs = await listFollowUps(store, sc.dataset);
  const by = <K extends string>(k: (x: FollowUp) => K, keys: readonly K[]) =>
    Object.fromEntries(keys.map((v) => [v, rounded(xs.filter((x) => k(x) === v).length)]));
  return json({
    total: rounded(xs.length),
    by_channel: by((x) => x.channel, CHANNELS),
    by_outcome: by((x) => x.outcome, OUTCOMES),
    channel_labels: CHANNEL_LABEL,
    outcome_labels: OUTCOME_LABEL,
    note: "Contacts that staff recorded after a call, message, email or visit. Counts are rounded to the nearest 5; groups under 10 are not shown. No customers or notes.",
  });
}

export async function create(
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
  const b = createBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid follow-up", b.error.issues);
  const dir = await getDirectory(sc.dataset);
  if (allowed && !allowed(b.data.pid, dir.byPid.get(b.data.pid) ?? null))
    return fail(404, "unknown customer");
  if (!dir.byPid.has(b.data.pid)) return fail(404, "unknown customer");
  if (b.data.next_follow_up && b.data.next_follow_up < today())
    return fail(400, "the follow-up date cannot be in the past");
  const x: FollowUp = {
    id: `fu_${nowMs().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    pid: b.data.pid,
    as_of: sc.asOf,
    channel: b.data.channel,
    outcome: b.data.outcome,
    note: b.data.note,
    campaign: b.data.campaign ?? null,
    next_follow_up: b.data.next_follow_up ?? null,
    done: false,
    by: { id: a.user.id, username: a.user.username, name: a.user.display_name, role: a.user.role },
    created_at: new Date(nowMs()).toISOString(),
  };
  // a new contact closes this customer's earlier open follow-ups: the latest one carries the next date
  if (
    !(await save(store, sc.dataset, (xs) => [
      ...xs.map((y) => (y.pid === x.pid ? { ...y, done: true } : y)),
      x,
    ]))
  )
    return fail(409, "someone else changed the contact log; try again");
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event: "followup_logged",
    pid: x.pid,
    details: JSON.stringify({
      dataset: sc.dataset,
      id: x.id,
      channel: x.channel,
      outcome: x.outcome,
      next_follow_up: x.next_follow_up,
      campaign: x.campaign,
    }),
  });
  return json({ follow_up: view(x) }, 201);
}

export async function markDone(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string; id?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const all = await listFollowUps(store, sc.dataset);
  const x = all.find((y) => y.id === p.id);
  const dir = await getDirectory(sc.dataset);
  if (!x || (allowed && !allowed(x.pid, dir.byPid.get(x.pid) ?? null)))
    return fail(404, "unknown follow-up");
  if (
    !(await save(store, sc.dataset, (xs) =>
      xs.map((y) => (y.id === x.id ? { ...y, done: true } : y)),
    ))
  )
    return fail(409, "someone else changed the contact log; try again");
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event: "followup_done",
    pid: x.pid,
    details: JSON.stringify({ dataset: sc.dataset, id: x.id }),
  });
  return json({ ok: true });
}
