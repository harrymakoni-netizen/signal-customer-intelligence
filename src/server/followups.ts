// The scoped contact log, simulated sending, and engine-measured contact outcomes.
import { z } from "zod";

import { fail, json, scope, type Allowed } from "./api-v1";
import { measureReturns, type ReturnOutcome } from "./contact-outcomes";
import { catIso, contactLimitReasons, CONTACT_LIMITS, containsAccountOrId } from "./contact-policy";
import {
  changeContactState,
  CHANNELS,
  contactTime,
  OUTCOMES,
  readContactState,
  type FollowUp,
} from "./contact-state";
import { getDirectory, getIndex, getRevenue } from "./engine-data";
import { ipHash, nowMs, type Auth } from "./security/session";
import type { SignalStore } from "./security/store";

export const CHANNEL_LABEL: Record<(typeof CHANNELS)[number], string> = {
  call: "Phone call",
  message: "Message (SMS or WhatsApp)",
  email: "Email",
  visit: "Branch visit",
  sms: "SMS",
  whatsapp: "WhatsApp",
};
export const OUTCOME_LABEL: Record<(typeof OUTCOMES)[number], string> = {
  reached: "Spoke to the customer",
  no_answer: "No answer",
  call_back: "Asked to be contacted later",
  interested: "Interested",
  not_interested: "Not interested",
  issue_resolved: "Problem fixed",
  opt_out: "Customer asked not to be contacted",
  sent: "Simulated message logged",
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
    contacted_at: z.string().datetime({ offset: true }).optional(),
    message_text: z.string().trim().max(600).default(""),
    simulated: z.boolean().default(false),
  })
  .strict();

export async function listFollowUps(store: SignalStore, ds: string): Promise<FollowUp[]> {
  return (await readContactState(store, ds)).entries;
}

const today = () => catIso(nowMs()).slice(0, 10);
const dateOfContact = (entry: FollowUp) => catIso(Date.parse(contactTime(entry))).slice(0, 10);

function evaluate(dataset: string, asOf: string, contacts: FollowUp[]) {
  return measureReturns(
    dataset,
    asOf < today() ? asOf : today(),
    contacts.map((entry) => ({
      id: entry.id,
      pid: entry.pid,
      start: dateOfContact(entry),
    })),
  );
}

const view = (x: FollowUp, outcome?: ReturnOutcome) => ({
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
  contacted_at: contactTime(x),
  contacted_at_cat: x.contacted_at_cat ?? catIso(Date.parse(contactTime(x))),
  message_text: x.message_text ?? "",
  simulated: x.simulated ?? false,
  outside_contact_limits: x.outside_contact_limits ?? [],
  responded: x.outcome === "reached" || x.outcome === "interested",
  return_status: outcome?.status ?? "unavailable",
  returned_on: outcome?.returned_on ?? null,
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
  if (!dir.byPid.has(pid) || (allowed && !allowed(pid, dir.byPid.get(pid) ?? null)))
    return fail(404, "unknown customer");
  const state = await readContactState(store, sc.dataset);
  const xs = state.entries
    .filter((x) => x.pid === pid)
    .sort((a, b) => contactTime(b).localeCompare(contactTime(a)));
  const results = xs.length ? await evaluate(sc.dataset, sc.asOf, xs) : null;
  return json({
    pid,
    follow_ups: xs.map((entry) => view(entry, results?.outcomes[entry.id])),
    contact_limits: CONTACT_LIMITS,
    send_blocked_reasons: contactLimitReasons(nowMs(), state.opted_out[pid], xs.map(contactTime)),
    opted_out: Boolean(state.opted_out[pid]),
    observed_through: results?.observed_through ?? null,
    channels: CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] })),
    outcomes: OUTCOMES.filter((o) => o !== "sent").map((o) => ({
      value: o,
      label: OUTCOME_LABEL[o],
    })),
    note: "SIGNAL sends nothing to customers. Log contacts you already made here. Keep account and ID numbers out of the message and note.",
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
  const results = open.length ? await evaluate(sc.dataset, sc.asOf, open.slice(0, 100)) : null;
  return json({
    today: t,
    follow_ups: open.slice(0, 100).map((x) => ({
      ...view(x, results?.outcomes[x.id]),
      overdue: x.next_follow_up! < t,
      person: dir.byPid.get(x.pid) ?? null,
    })),
    total: open.length,
    overdue: open.filter((x) => x.next_follow_up! < t).length,
  });
}

const rounded = (n: number) =>
  n < 10 ? { value: null, suppressed: true } : { value: 5 * Math.round(n / 5), suppressed: false };

async function wins(sc: { dataset: string; asOf: string }, xs: FollowUp[], roundedTotals: boolean) {
  const [result, revenue, index] = await Promise.all([
    xs.length ? evaluate(sc.dataset, sc.asOf, xs) : null,
    xs.length ? getRevenue(sc.dataset, sc.asOf) : null,
    getIndex(),
  ]);
  const contacted = new Set(xs.map((entry) => entry.pid)).size;
  const returned = new Set(
    xs
      .filter((entry) => result?.outcomes[entry.id]?.status === "returned")
      .map((entry) => entry.pid),
  );
  const estimates = [...returned].map(
    (pid) => revenue?.byPid.get(pid)?.estimated_revenue_usd ?? null,
  );
  const count = (n: number) => (roundedTotals ? rounded(n) : { value: n, suppressed: false });
  const estimatesKnown = estimates.every((x) => x !== null);
  const usd = estimatesKnown
    ? estimates.reduce<number>((total, amount) => total + (amount ?? 0), 0)
    : null;
  const hidden = roundedTotals && returned.size < 10;
  const available = contacted === 0 || result !== null;
  return {
    result,
    metrics: {
      contacted: count(contacted),
      returned: available ? count(returned.size) : { value: null, suppressed: false },
      yearly_fee_usd: {
        value:
          !available || hidden || usd === null
            ? null
            : roundedTotals
              ? usd < 1000
                ? 10 * Math.round(usd / 10)
                : 1000 * Math.round(usd / 1000)
              : Math.round(usd),
        suppressed: available && hidden,
      },
      observed_through: result?.observed_through ?? null,
      winback_available: available,
      simulated:
        xs.some((entry) => entry.simulated) ||
        index.datasets.some((entry) => entry.name === sc.dataset && entry.engineering_test_only),
    },
  };
}

export async function winback(
  store: SignalStore,
  p: { dataset?: string; asOf?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const dir = await getDirectory(sc.dataset);
  const xs = (await listFollowUps(store, sc.dataset))
    .filter((entry) => !allowed || allowed(entry.pid, dir.byPid.get(entry.pid) ?? null))
    .sort((a, b) => contactTime(b).localeCompare(contactTime(a)));
  const { metrics, result } = await wins(sc, xs, false);
  return json({
    ...metrics,
    contacts: xs.slice(0, 100).map((entry) => ({
      ...view(entry, result?.outcomes[entry.id]),
      display_name: dir.byPid.get(entry.pid)?.display_name ?? null,
    })),
  });
}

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
  const { metrics } = await wins(sc, xs, true);
  return json({
    ...metrics,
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
  const input = b.data;
  if (input.next_follow_up && input.next_follow_up < today())
    return fail(400, "the follow-up date cannot be in the past");
  if (
    containsAccountOrId(input.message_text, input.pid) ||
    containsAccountOrId(input.note, input.pid)
  )
    return fail(400, "Remove account or ID numbers from the message and note.");
  if (input.outcome === "opt_out" && a.user.role !== "rm")
    return fail(403, "A Relationship Manager records opt-outs.");
  if (
    input.simulated &&
    (input.outcome !== "sent" ||
      !["message", "sms", "whatsapp"].includes(input.channel) ||
      !input.message_text ||
      input.contacted_at)
  )
    return fail(400, "A simulated send needs a message for SMS or WhatsApp and the current time.");
  if (!input.simulated && input.outcome === "sent")
    return fail(400, "Choose the outcome of the contact.");
  const now = nowMs();
  const when = input.contacted_at ? Date.parse(input.contacted_at) : now;
  if (!Number.isFinite(when) || when > now)
    return fail(400, "Contact time cannot be in the future.");
  const x: FollowUp = {
    id: `fu_${globalThis.crypto.randomUUID()}`,
    pid: input.pid,
    as_of: sc.asOf,
    channel: input.channel,
    outcome: input.outcome,
    note: input.note,
    campaign: input.campaign ?? null,
    next_follow_up: input.next_follow_up ?? null,
    done: false,
    by: { id: a.user.id, username: a.user.username, name: a.user.display_name, role: a.user.role },
    created_at: new Date(now).toISOString(),
    contacted_at: new Date(when).toISOString(),
    contacted_at_cat: catIso(when),
    message_text: input.message_text,
    simulated: input.simulated,
  };
  const saved = await changeContactState<{ entry?: FollowUp; reasons: string[] }>(
    store,
    sc.dataset,
    (state) => {
      const prior = state.entries.filter((entry) => entry.pid === x.pid);
      const reasons = contactLimitReasons(when, state.opted_out[x.pid], prior.map(contactTime));
      if (x.simulated && reasons.length) return { result: { reasons } };
      const entry = {
        ...x,
        done: prior.some((contact) => contactTime(contact) > contactTime(x)),
        outside_contact_limits: reasons,
      };
      const opted_out = { ...state.opted_out };
      if (x.outcome === "opt_out" && (!opted_out[x.pid] || x.contacted_at! < opted_out[x.pid]!))
        opted_out[x.pid] = x.contacted_at!;
      const entries = state.entries.map((y) =>
        y.pid === x.pid && contactTime(y) <= contactTime(x) ? { ...y, done: true } : y,
      );
      return { result: { entry, reasons }, state: { entries: [...entries, entry], opted_out } };
    },
  );
  if (!saved) return fail(409, "someone else changed the contact log; try again");
  if (!saved.entry) return fail(409, saved.reasons.join(" "));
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
      simulated: x.simulated,
      outside_contact_limits: saved.reasons,
    }),
  });
  return json({ follow_up: view(saved.entry) }, 201);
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
  const saved = await changeContactState(store, sc.dataset, (state) => ({
    state: {
      ...state,
      entries: state.entries.map((entry) => (entry.id === x.id ? { ...entry, done: true } : entry)),
    },
    result: true,
  }));
  if (!saved) return fail(409, "someone else changed the contact log; try again");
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
