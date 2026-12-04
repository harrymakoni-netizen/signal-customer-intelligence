// Run 4: WhatsApp through Kapso, two-way, with staff always pressing Send.
//
//   WHATSAPP_MODE=simulator (default)  nothing leaves the server: sends are stored, delivery and read ticks are
//                                      simulated, and staff can type the customer's reply to rehearse the flow.
//   WHATSAPP_MODE=live                 sends through Kapso's Meta proxy with KAPSO_API_KEY and
//                                      KAPSO_PHONE_NUMBER_ID; inbound messages and status updates arrive at
//                                      POST /api/v1/whatsapp/webhook, verified with KAPSO_WEBHOOK_SECRET.
//   WHATSAPP_MODE=off                  the WhatsApp panel is hidden and every route answers 503.
//
// Safeguards: nothing is sent automatically; free text only inside the 24-hour customer service window
// (otherwise an approved template); live sending only for synthetic datasets and, when WHATSAPP_ALLOWLIST is
// set, only to the listed numbers; "Done" records a contact note and sends nothing; every message is audited.
// Keys come from the environment only and are never logged or sent to the browser.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import cfgJson from "../../config/whatsapp.json";
import { fail, json, scope, type Allowed } from "./api-v1";
import { getDirectory, getIndex } from "./engine-data";
import { ipHash, type Auth } from "./security/session";
import { handle as botHandle } from "./wa-bot";
import type { SignalStore } from "./security/store";

export const KAPSO_BASE = "https://api.kapso.ai/meta/whatsapp/v24.0";
export const WEBHOOK_PATH = "/api/v1/whatsapp/webhook";
const cfg = cfgJson as {
  window_hours: number;
  language_code: string;
  templates: { name: string; label: string; body: string; params: string[]; note: string }[];
  quick_replies: string[];
  buttons: { id: string; title: string }[];
};

export type Mode = "off" | "simulator" | "live";
export function mode(): Mode {
  if (process.env["DEMO_MODE"]?.trim() === "1") return "simulator";
  const m = process.env["WHATSAPP_MODE"]?.trim().toLowerCase();
  return m === "live" || m === "off" ? m : "simulator";
}
const liveConfigured = () =>
  !!process.env["KAPSO_API_KEY"]?.trim() && !!process.env["KAPSO_PHONE_NUMBER_ID"]?.trim();
const allowlist = () =>
  (process.env["WHATSAPP_ALLOWLIST"] ?? "")
    .split(",")
    .map((x) => normalise(x))
    .filter((x): x is string => !!x);

let clock = () => Date.now();
let fetcher: typeof fetch = (...a) => fetch(...a);
/** Tests only. */
export function setWhatsAppForTests(o: { now?: () => number; fetch?: typeof fetch } = {}) {
  clock = o.now ?? (() => Date.now());
  fetcher = o.fetch ?? ((...a) => fetch(...a));
}

/** Retry an explicitly rejected rate-limited request once. Ambiguous sends are left for staff to check. */
async function kapsoRequest(url: string, options: RequestInit) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (response?.status !== 429 || attempt === 1) return response;
    void response.body?.cancel().catch(() => {});
  }
  return null;
}

export interface Msg {
  id: string;
  dir: "out" | "in";
  kind: "text" | "template" | "interactive" | "reply";
  text: string;
  ts: string;
  status: "sent" | "delivered" | "read" | "failed" | "received";
  by: string | null;
  template?: string;
  buttons?: string[];
}
interface Thread {
  to: string | null;
  messages: Msg[];
}
export interface Note {
  ts: string;
  by: string;
  text: string;
  source: "whatsapp" | "manual";
}
const MAX_MSGS = 300;
const tKey = (ds: string, pid: string) => `wa:${ds}:${pid}`;
const nKey = (ds: string, pid: string) => `notes:${ds}:${pid}`;
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);
const phoneKey = (num: string) => `wa_phone:${hash(num)}`;
const msgKey = (id: string) => `wa_msg:${hash(id)}`;

function normalise(n: string | null | undefined): string | null {
  const d = (n ?? "").replace(/[\s()-]/g, "").replace(/^\+/, "");
  return /^[1-9]\d{7,14}$/.test(d) ? d : null;
}
async function readJson<T>(store: SignalStore, key: string, empty: T): Promise<T> {
  const v = await store.getSetting(key);
  return v ? (JSON.parse(v) as T) : empty;
}
async function getThread(store: SignalStore, ds: string, pid: string) {
  return readJson<Thread>(store, tKey(ds, pid), { to: null, messages: [] });
}
async function putThread(store: SignalStore, ds: string, pid: string, t: Thread) {
  t.messages = t.messages.slice(-MAX_MSGS);
  await store.putSetting(tKey(ds, pid), JSON.stringify(t));
}

/** Free text is allowed only within 24 hours of the customer's last message. */
export function windowState(t: Thread, now = clock()) {
  const lastIn = [...t.messages].reverse().find((m) => m.dir === "in");
  if (!lastIn) return { open: false, ends: null as string | null };
  const ends = Date.parse(lastIn.ts) + cfg.window_hours * 3600_000;
  return { open: now < ends, ends: new Date(ends).toISOString() };
}

/** Simulator: delivery after 2 seconds, read after 6 (only for messages the "customer" could see). */
function simulateTicks(t: Thread, now = clock()) {
  if (mode() !== "simulator") return false;
  let changed = false;
  for (const m of t.messages) {
    if (m.dir !== "out" || m.status === "read" || m.status === "failed") continue;
    const age = now - Date.parse(m.ts);
    const next = age > 6000 ? "read" : age > 2000 ? "delivered" : m.status;
    if (next !== m.status) {
      m.status = next;
      changed = true;
    }
  }
  return changed;
}

async function audit(
  store: SignalStore,
  req: Request,
  a: Auth | null,
  event: string,
  pid: string | null,
  details: Record<string, unknown>,
) {
  await store.appendAudit({
    user_id: a?.user.id ?? "system",
    username: a?.user.username ?? "kapso-webhook",
    role: a?.user.role ?? "system",
    ip_hash: ipHash(req),
    event,
    pid,
    details: JSON.stringify(details),
  });
}

async function check(
  p: { dataset?: string; asOf?: string; pid?: string },
  allowed: Allowed,
): Promise<Response | { dataset: string; asOf: string; pid: string; synthetic: boolean }> {
  if (mode() === "off")
    return fail(503, "WhatsApp is switched off on this server (WHATSAPP_MODE=off).");
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  if (!p.pid || !/^[A-Za-z0-9_-]{1,40}$/.test(p.pid)) return fail(400, "invalid pid");
  const dir = await getDirectory(sc.dataset);
  if (allowed && !allowed(p.pid, dir.byPid.get(p.pid) ?? null))
    return fail(403, "This customer is outside your portfolio.");
  const ds = (await getIndex()).datasets.find((d) => d.name === sc.dataset);
  return { ...sc, pid: p.pid, synthetic: !!ds?.engineering_test_only };
}

/** The staff bot answers numbers that are not customer threads. WHATSAPP_BOT=off turns it off. */
export const botEnabled = () => process.env["WHATSAPP_BOT"]?.trim().toLowerCase() !== "off";

/** A plain text reply to a member of staff who messaged us first (inside WhatsApp's 24-hour window). */
export async function sendBotText(
  to: string,
  text: string,
): Promise<{ ok: boolean; status: number | null; detail: string }> {
  if (mode() !== "live" || !liveConfigured())
    return { ok: false, status: null, detail: "KAPSO_API_KEY or KAPSO_PHONE_NUMBER_ID is not set" };
  const r = await kapsoRequest(
    `${KAPSO_BASE}/${encodeURIComponent(process.env["KAPSO_PHONE_NUMBER_ID"]!.trim())}/messages`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-API-Key": process.env["KAPSO_API_KEY"]!.trim(),
      },
      body: JSON.stringify(metaPayload(to, { kind: "text", text: text.slice(0, 3800) })),
    },
  ).catch(() => null);
  if (!r) return { ok: false, status: null, detail: "could not reach Kapso" };
  if (r.ok) return { ok: true, status: r.status, detail: "ok" };
  return { ok: false, status: r.status, detail: `HTTP ${r.status}` };
}

/**
 * A document (a report as PDF or CSV) to a staff member who messaged us first. The file is uploaded to Kapso's media
 * endpoint and then sent by its id, in the Meta Cloud API shape Kapso proxies. Not yet tested against a live Kapso
 * account: if the upload or the send is refused, the detail says which step and why.
 */
export async function sendBotDocument(
  to: string,
  d: { filename: string; mime: string; bytes: Uint8Array; caption: string },
): Promise<{ ok: boolean; status: number | null; detail: string }> {
  if (mode() !== "live" || !liveConfigured())
    return { ok: false, status: null, detail: "KAPSO_API_KEY or KAPSO_PHONE_NUMBER_ID is not set" };
  const phoneId = encodeURIComponent(process.env["KAPSO_PHONE_NUMBER_ID"]!.trim());
  const headers = { "X-API-Key": process.env["KAPSO_API_KEY"]!.trim() };
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("file", new Blob([d.bytes as BlobPart], { type: d.mime }), d.filename);
  const up = await kapsoRequest(`${KAPSO_BASE}/${phoneId}/media`, {
    method: "POST",
    headers,
    body: form,
  }).catch(() => null);
  if (!up) return { ok: false, status: null, detail: "could not reach Kapso to upload the file" };
  const upJson = (await up.json().catch(() => ({}))) as { id?: string };
  if (!up.ok || !upJson.id)
    return { ok: false, status: up.status, detail: `upload refused (HTTP ${up.status})` };
  const r = await kapsoRequest(`${KAPSO_BASE}/${phoneId}/messages`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "document",
      document: { id: upJson.id, filename: d.filename, caption: d.caption },
    }),
  }).catch(() => null);
  if (!r) return { ok: false, status: null, detail: "could not reach Kapso to send the file" };
  if (r.ok) return { ok: true, status: r.status, detail: "ok" };
  return { ok: false, status: r.status, detail: `send refused (HTTP ${r.status})` };
}

export function status() {
  return json({
    bot_enabled: botEnabled(),
    mode: mode(),
    live_configured: liveConfigured(),
    webhook_path: WEBHOOK_PATH,
    webhook_secret_set: !!process.env["KAPSO_WEBHOOK_SECRET"]?.trim(),
    allowlist_count: allowlist().length,
    window_hours: cfg.window_hours,
  });
}

/** GET the thread, contact notes, templates and quick replies for one customer. */
export async function thread(
  store: SignalStore,
  p: { dataset?: string; asOf?: string; pid?: string },
  allowed: Allowed,
) {
  const sc = await check(p, allowed);
  if (sc instanceof Response) return sc;
  const t = await getThread(store, sc.dataset, sc.pid);
  if (simulateTicks(t)) await putThread(store, sc.dataset, sc.pid, t);
  const notes = await readJson<Note[]>(store, nKey(sc.dataset, sc.pid), []);
  return json({
    mode: mode(),
    pid: sc.pid,
    to_set: !!t.to,
    to_hint: t.to ? `…${t.to.slice(-3)}` : null,
    live_allowed: sc.synthetic,
    window: windowState(t),
    messages: t.messages,
    notes: notes.slice().reverse(),
    templates: cfg.templates.map(({ name, label, body }) => ({ name, label, body })),
    quick_replies: cfg.quick_replies,
    buttons: cfg.buttons.map((b) => b.title),
    rule: "SIGNAL never sends by itself. Free text only within 24 hours of the customer's last message; otherwise an approved template.",
  });
}

const sendBody = z
  .object({
    text: z.string().trim().min(1).max(1000).optional(),
    template: z
      .string()
      .regex(/^[a-z0-9_]{2,60}$/)
      .optional(),
    with_buttons: z.boolean().default(false),
    to: z.string().max(20).optional(),
  })
  .strict()
  .refine((b) => !!b.text !== !!b.template, "send either text or a template");

function fill(body: string, params: string[]) {
  return body.replace(/\{\{(\d+)\}\}/g, (_, i) => params[Number(i) - 1] ?? "");
}

/** The Meta Cloud API message object Kapso's proxy forwards (format: verify against Kapso's docs). */
export function metaPayload(
  to: string,
  m: { kind: Msg["kind"]; text: string; template?: string; params?: string[] },
) {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to };
  if (m.kind === "template")
    return {
      ...base,
      type: "template",
      template: {
        name: m.template,
        language: { code: cfg.language_code },
        components: [
          { type: "body", parameters: (m.params ?? []).map((t) => ({ type: "text", text: t })) },
        ],
      },
    };
  if (m.kind === "interactive")
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: m.text },
        action: {
          buttons: cfg.buttons
            .slice(0, 3)
            .map((b) => ({ type: "reply", reply: { id: b.id, title: b.title } })),
        },
      },
    };
  return { ...base, type: "text", text: { preview_url: false, body: m.text } };
}

/** POST send: a staff member presses Send. */
export async function send(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string; pid?: string },
  allowed: Allowed,
) {
  const sc = await check(p, allowed);
  if (sc instanceof Response) return sc;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid JSON");
  }
  const b = sendBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid message", b.error.issues);
  const t = await getThread(store, sc.dataset, sc.pid);
  const w = windowState(t);
  let msg: Omit<Msg, "id" | "ts" | "status">;
  let params: string[] = [];
  if (b.data.template) {
    const tpl = cfg.templates.find((x) => x.name === b.data.template);
    if (!tpl) return fail(400, "unknown template");
    const person = (await getDirectory(sc.dataset)).byPid.get(sc.pid);
    const first = person?.display_name?.split(" ")[0] ?? "there";
    params = tpl.params.map((k) => (k === "customer_first_name" ? first : a.user.display_name));
    msg = {
      dir: "out",
      kind: "template",
      text: fill(tpl.body, params),
      by: a.user.display_name,
      template: tpl.name,
    };
  } else {
    if (!w.open)
      return fail(
        409,
        "Outside the 24-hour window: WhatsApp allows only an approved template until the customer replies.",
      );
    msg = {
      dir: "out",
      kind: b.data.with_buttons ? "interactive" : "text",
      text: b.data.text!,
      by: a.user.display_name,
      ...(b.data.with_buttons ? { buttons: cfg.buttons.slice(0, 3).map((x) => x.title) } : {}),
    };
  }
  let id = `sim_${randomBytes(6).toString("hex")}`;
  if (mode() === "live") {
    if (!sc.synthetic)
      return fail(
        403,
        "Live staff WhatsApp is limited to the synthetic demo bank.",
      );
    if (!liveConfigured())
      return fail(503, "Live WhatsApp needs KAPSO_API_KEY and KAPSO_PHONE_NUMBER_ID.");
    const to = b.data.to ? normalise(b.data.to) : t.to;
    if (!to) return fail(400, "Enter the WhatsApp number to send to (international format).");
    const list = allowlist();
    if (list.length && !list.includes(to))
      return fail(403, "This number is not on the test allow-list (WHATSAPP_ALLOWLIST).");
    const r = await kapsoRequest(
      `${KAPSO_BASE}/${encodeURIComponent(process.env["KAPSO_PHONE_NUMBER_ID"]!.trim())}/messages`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-API-Key": process.env["KAPSO_API_KEY"]!.trim(),
        },
        body: JSON.stringify(metaPayload(to, { ...msg, params })),
      },
    ).catch(() => null);
    const j = r ? ((await r.json().catch(() => ({}))) as { messages?: { id?: string }[] }) : {};
    if (!r || !r.ok || !j.messages?.[0]?.id) {
      await audit(store, req, a, "whatsapp_failed", sc.pid, {
        kind: msg.kind,
        http: r?.status ?? null,
      });
      return fail(
        502,
        r ? `WhatsApp refused the message (HTTP ${r.status}).` : "WhatsApp delivery is unconfirmed. Check message history before retrying.",
      );
    }
    id = j.messages[0].id;
    if (t.to !== to) {
      t.to = to;
      await store.putSetting(phoneKey(to), JSON.stringify({ dataset: sc.dataset, pid: sc.pid }));
    }
  }
  const full: Msg = { ...msg, id, ts: new Date(clock()).toISOString(), status: "sent" };
  t.messages.push(full);
  await putThread(store, sc.dataset, sc.pid, t);
  await store.putSetting(msgKey(id), JSON.stringify({ dataset: sc.dataset, pid: sc.pid }));
  await audit(store, req, a, "whatsapp_sent", sc.pid, {
    mode: mode(),
    id,
    kind: full.kind,
    template: full.template ?? null,
    chars: full.text.length,
  });
  return json({ message: full, window: windowState(t) });
}

const simBody = z.object({ text: z.string().trim().min(1).max(1000) }).strict();
/** Simulator only: staff type what the customer replies, to rehearse the two-way flow. */
export async function simulateReply(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string; pid?: string },
  allowed: Allowed,
) {
  if (mode() !== "simulator")
    return fail(409, "Customer replies can be simulated only in simulator mode.");
  const sc = await check(p, allowed);
  if (sc instanceof Response) return sc;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid JSON");
  }
  const b = simBody.safeParse(raw);
  if (!b.success) return fail(400, "type the customer's reply (1 to 1,000 characters)");
  const t = await getThread(store, sc.dataset, sc.pid);
  simulateTicks(t);
  for (const m of t.messages) if (m.dir === "out" && m.status !== "failed") m.status = "read";
  const isButton = cfg.buttons.some((x) => x.title === b.data.text);
  const m: Msg = {
    id: `sim_${randomBytes(6).toString("hex")}`,
    dir: "in",
    kind: isButton ? "reply" : "text",
    text: b.data.text,
    ts: new Date(clock()).toISOString(),
    status: "received",
    by: null,
  };
  t.messages.push(m);
  await putThread(store, sc.dataset, sc.pid, t);
  await audit(store, req, a, "whatsapp_received", sc.pid, {
    mode: "simulator",
    id: m.id,
    chars: m.text.length,
  });
  return json({ message: m, window: windowState(t) });
}

const noteBody = z
  .object({
    text: z.string().trim().min(1).max(500),
    source: z.enum(["whatsapp", "manual"]).default("manual"),
  })
  .strict();
/** A contact note. "Done" in the WhatsApp panel calls this: it records a note and sends nothing. */
export async function addNote(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string; pid?: string },
  allowed: Allowed,
) {
  const sc = await check(p, allowed);
  if (sc instanceof Response) return sc;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid JSON");
  }
  const b = noteBody.safeParse(raw);
  if (!b.success) return fail(400, "write a note of 1 to 500 characters");
  const notes = await readJson<Note[]>(store, nKey(sc.dataset, sc.pid), []);
  const n: Note = {
    ts: new Date(clock()).toISOString(),
    by: a.user.display_name,
    text: b.data.text,
    source: b.data.source,
  };
  notes.push(n);
  await store.putSetting(nKey(sc.dataset, sc.pid), JSON.stringify(notes.slice(-200)));
  await audit(store, req, a, "contact_note", sc.pid, { source: n.source, chars: n.text.length });
  return json({ note: n }, 201);
}

// ------------------------------------------------------------------------------------------ webhook
/** Accepts hex or base64 (also url-safe), optionally prefixed "sha256=" or "v1=", of HMAC-SHA256 over the raw body. */
export function verifySignature(raw: string, header: string | null, secret: string): boolean {
  if (!header) return false;
  const want = createHmac("sha256", secret).update(raw).digest();
  const forms = [want.toString("hex"), want.toString("base64"), want.toString("base64url")];
  const same = (a: string, b: string) => {
    const x = Buffer.from(a, "utf8");
    const y = Buffer.from(b, "utf8");
    return x.length === y.length && timingSafeEqual(x, y);
  };
  return header
    .split(/[,\s]+/)
    .map((p) => p.replace(/^(sha256|v1)=/i, "").trim())
    .filter(Boolean)
    .some((got) => forms.some((f) => same(got, f) || same(got.toLowerCase(), f)));
}
const SIGNATURE_HEADERS = [
  "x-webhook-signature",
  "x-kapso-signature",
  "x-hub-signature-256",
  "x-signature",
];
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);

interface Inbound {
  from: string | null;
  id: string | null;
  text: string | null;
  reply: boolean;
}
/** One incoming message from either Kapso's shape ({message}/{data:{message}}) or Meta's ({entry:[{changes:[{value}]}]}). */
function readMessage(m: Obj, ctx: Obj[]): Inbound {
  const first = (...vals: unknown[]) => vals.map(str).find((x) => !!x) ?? null;
  const from = normalise(
    first(
      m["from"],
      m["wa_id"],
      m["phone_number"],
      m["sender"],
      ...ctx.flatMap((c) => [
        c["from"],
        c["phone_number"],
        obj(c["conversation"])["phone_number"],
        obj(c["contact"])["wa_id"],
        obj(arr(c["contacts"])[0])["wa_id"],
      ]),
    ),
  );
  const interactive = obj(m["interactive"]);
  const text = first(
    obj(m["text"])["body"],
    m["text"],
    m["body"],
    obj(interactive["button_reply"])["title"],
    obj(interactive["list_reply"])["title"],
    obj(m["button"])["text"],
  );
  const type = str(m["type"]);
  return {
    from,
    id: first(m["id"], m["message_id"], m["wamid"]),
    text: text ?? (type ? `[${type} message]` : null),
    reply: !!m["interactive"] || !!m["button"],
  };
}
function readInbound(body: Obj): {
  messages: Inbound[];
  statuses: { id: string; status: string }[];
} {
  const messages: Inbound[] = [];
  const statuses: { id: string; status: string }[] = [];
  for (const e of arr(body["entry"]))
    for (const c of arr(obj(e)["changes"])) {
      const v = obj(obj(c)["value"]);
      for (const m of arr(v["messages"])) messages.push(readMessage(obj(m), [v]));
      for (const st of arr(v["statuses"])) {
        const o = obj(st);
        if (str(o["id"]) && str(o["status"]))
          statuses.push({ id: str(o["id"])!, status: str(o["status"])! });
      }
    }
  if (messages.length || statuses.length) return { messages, statuses };
  const data = obj(body["data"]);
  const cands = [
    obj(data["message"]),
    obj(body["message"]),
    ...arr(data["messages"]).map(obj),
    ...arr(body["messages"]).map(obj),
  ].filter((o) => Object.keys(o).length);
  if (cands.length) for (const m of cands) messages.push(readMessage(m, [data, body]));
  else if (data["text"] || data["from"] || data["body"]) messages.push(readMessage(data, [body]));
  const stat = obj(data["status"]);
  const sid = str(data["id"]) ?? str(stat["id"]) ?? str(obj(body["message"])["id"]);
  const sval = str(data["status"]) ?? str(stat["status"]) ?? str(obj(body["message"])["status"]);
  if (!messages.length && sid && sval) statuses.push({ id: sid, status: sval });
  return { messages, statuses };
}

// ---- a short log of webhook calls (IT screen): what arrived and what SIGNAL did, never message text or numbers
export interface HookEntry {
  at: string;
  http: number;
  event: string | null;
  fields: string | null;
  from_tail: string | null;
  outcome: string;
}
const HOOK_LOG = "wa_hook_log";
const lastThrottled = new Map<string, number>();
async function hookLog(store: SignalStore, e: HookEntry, throttle: boolean) {
  // unsigned or ignored calls can come from anyone: write at most one per minute for each kind
  if (throttle) {
    const k = `${e.http}|${e.outcome}`;
    const t = clock();
    if (t - (lastThrottled.get(k) ?? 0) < 60_000) return;
    lastThrottled.set(k, t);
  }
  const cur = await readJson<HookEntry[]>(store, HOOK_LOG, []);
  await store.putSetting(HOOK_LOG, JSON.stringify([e, ...cur].slice(0, 20)));
}
export async function hookLogList(store: SignalStore) {
  return json({ calls: await readJson<HookEntry[]>(store, HOOK_LOG, []) });
}
interface HookNote {
  event: string | null;
  fields: string | null;
  from_tail: string | null;
  outcome: string;
  throttle: boolean;
}

/** POST /api/v1/whatsapp/webhook: Kapso events. No session (Kapso calls it); the signature is required. */
export async function webhook(req: Request, store: SignalStore) {
  const note: HookNote = {
    event: null,
    fields: null,
    from_tail: null,
    outcome: "",
    throttle: false,
  };
  const res = await webhookInner(req, store, note);
  await hookLog(
    store,
    {
      at: new Date(clock()).toISOString(),
      http: res.status,
      event: note.event,
      fields: note.fields,
      from_tail: note.from_tail,
      outcome: note.outcome || (res.ok ? "ok" : `HTTP ${res.status}`),
    },
    note.throttle,
  ).catch(() => undefined);
  return res;
}

async function webhookInner(req: Request, store: SignalStore, note: HookNote) {
  if (mode() !== "live") {
    note.throttle = true;
    note.outcome =
      "Ignored: WHATSAPP_MODE is not live. Set WHATSAPP_MODE to live in Render and redeploy.";
    return fail(404, "not found");
  }
  const secret = process.env["KAPSO_WEBHOOK_SECRET"]?.trim();
  if (!secret) {
    note.throttle = true;
    note.outcome = "Rejected: KAPSO_WEBHOOK_SECRET is not set in Render.";
    return fail(503, "KAPSO_WEBHOOK_SECRET is not set");
  }
  const raw = await req.text();
  if (raw.length > 256_000) return fail(413, "payload too large");
  const sigHeader = SIGNATURE_HEADERS.map((h) => req.headers.get(h)).find((v) => !!v) ?? null;
  if (!verifySignature(raw, sigHeader, secret)) {
    note.throttle = true;
    note.event = req.headers.get("x-webhook-event");
    note.outcome = sigHeader
      ? "Rejected: the signature does not match. KAPSO_WEBHOOK_SECRET in Render must be exactly the secret Kapso shows for this webhook."
      : "Rejected: no signature header arrived. Check the webhook in Kapso has a secret.";
    return fail(401, "bad signature");
  }
  let body: Obj;
  try {
    body = obj(JSON.parse(raw));
  } catch {
    note.outcome = "Signed, but the body was not JSON.";
    return fail(400, "invalid JSON");
  }
  const data = obj(body["data"]);
  const event = (
    req.headers.get("x-webhook-event") ??
    str(body["event"]) ??
    str(body["type"]) ??
    ""
  ).toLowerCase();
  note.event = event || null;
  // names of the fields only, to see the shape without any content
  note.fields = [Object.keys(body), Object.keys(data).map((k) => `data.${k}`)]
    .flat()
    .slice(0, 14)
    .join(", ");
  const parsed = readInbound(body);
  // an event named ...read / ...delivered / ...sent / ...failed / ...status is a delivery update, even though it
  // carries a message id
  const isStatus =
    /(^|[._])(sent|delivered|read|failed|status)$/.test(event) && !event.includes("received");
  const messages = isStatus ? [] : parsed.messages;
  const statuses = parsed.statuses;

  if (messages.length) {
    const outcomes: string[] = [];
    for (const m of messages) {
      if (!m.from || !m.id || !m.text) {
        outcomes.push(
          "a message arrived but its sender, id or text could not be read (see the field names)",
        );
        continue;
      }
      note.from_tail = m.from.slice(-3);
      outcomes.push(
        await handleInbound(store, req, { ...m, from: m.from, id: m.id, text: m.text }, note),
      );
    }
    note.outcome = outcomes.join("; ");
    if (outcomes.every((o) => o.startsWith("Duplicate")))
      return json({ ok: true, duplicate: true });
    const ignored = outcomes.some(
      (o) => o.startsWith("a message arrived") || o.startsWith("Message from"),
    );
    return json({ ok: true }, ignored ? 202 : 200);
  }
  if (!statuses.length && /status|sent|delivered|read|failed/.test(event)) {
    const st = (["read", "delivered", "sent", "failed"] as const).find((x) => event.endsWith(x));
    const id = str(obj(body["message"])["id"]) ?? str(data["id"]);
    if (st && id) statuses.push({ id, status: st });
  }
  for (const st of statuses) {
    const status = (["read", "delivered", "sent", "failed"] as const).find(
      (x) => st.status.toLowerCase() === x,
    );
    if (!status) continue;
    const where = await readJson<{ dataset: string; pid: string } | null>(
      store,
      msgKey(st.id),
      null,
    );
    if (!where) {
      note.outcome = `Status "${status}" for a message SIGNAL did not send to a customer (a bot reply, for example): ignored.`;
      return json({ ok: true, ignored: "unknown message" }, 202);
    }
    const t = await getThread(store, where.dataset, where.pid);
    const m = t.messages.find((x) => x.id === st.id);
    const rank = { sent: 1, delivered: 2, read: 3, failed: 4, received: 0 } as const;
    if (m && rank[status] > rank[m.status]) {
      m.status = status;
      await putThread(store, where.dataset, where.pid, t);
      await audit(store, req, null, "whatsapp_status", where.pid, { id: st.id, status });
    }
    note.outcome = `Message status "${status}" recorded.`;
    return json({ ok: true });
  }
  note.outcome = event
    ? `Signed call with event "${event}": nothing in it SIGNAL uses.`
    : "Signed call with no message and no status: nothing in it SIGNAL uses (see the field names).";
  return json({ ok: true, ignored: event || "no event" }, 202);
}

/** One readable incoming message: a customer reply, or staff talking to the bot. Returns a one-line outcome. */
async function handleInbound(
  store: SignalStore,
  req: Request,
  m: { from: string; id: string; text: string; reply: boolean },
  note: HookNote,
): Promise<string> {
  const where = await readJson<{ dataset: string; pid: string } | null>(
    store,
    phoneKey(m.from),
    null,
  );
  if ((where as unknown) !== null) {
    // a customer's phone: SIGNAL no longer messages customers, so nothing is recorded or answered
    await audit(store, req, null, "whatsapp_customer_ignored", null, { id_hash: hash(m.id) });
    return "Message from a customer: ignored. WhatsApp is for staff only.";
  }
  if (!where) {
    // not a customer SIGNAL has messaged: this is staff talking to the bot (codes issued by management)
    if (!botEnabled()) {
      await audit(store, req, null, "whatsapp_unknown_sender", null, { id_hash: hash(m.id) });
      return "Message from an unknown number; the staff bot is off (WHATSAPP_BOT=off), so it was ignored.";
    }
    const list = allowlist();
    if (list.length && !list.includes(m.from))
      return "Message from a number that is not on WHATSAPP_ALLOWLIST: ignored. Empty the list to let anyone message the bot.";
    const seenKey = `wa_in:${hash(m.id)}`;
    if (await store.getSetting(seenKey))
      return "Duplicate delivery of a message already answered: ignored.";
    await store.putSetting(seenKey, "1");
    const replies = await botHandle(store, req, hash(m.from), m.text, {
      now: clock(),
      tail: m.from.slice(-3),
    });
    for (const r of replies) {
      const sent =
        typeof r === "string"
          ? await sendBotText(m.from, r)
          : await sendBotDocument(m.from, r.document);
      if (!sent.ok) {
        await audit(store, req, null, "wa_bot_send_failed", null, { http: sent.status });
        note.throttle = false;
        return `Bot answered but WhatsApp refused the reply (${sent.detail}). Check KAPSO_API_KEY and KAPSO_PHONE_NUMBER_ID.`;
      }
    }
    return "Bot replied.";
  }
  const t = await getThread(store, where.dataset, where.pid);
  if (t.messages.some((x) => x.id === m.id)) return "Duplicate delivery: ignored.";
  t.messages.push({
    id: m.id,
    dir: "in",
    kind: m.reply ? "reply" : "text",
    text: m.text.slice(0, 1000),
    ts: new Date(clock()).toISOString(),
    status: "received",
    by: null,
  });
  await putThread(store, where.dataset, where.pid, t);
  await audit(store, req, null, "whatsapp_received", where.pid, {
    mode: "live",
    id: m.id,
    chars: m.text.length,
  });
  return "Customer reply added to the thread.";
}
