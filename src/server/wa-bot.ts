// WhatsApp staff bot. Relationship Managers, Marketing Heads and Branch Managers message the SIGNAL number, choose
// their role, enter an access code that management issued, and then ask questions answered from SIGNAL's reports.
//
//   - Staff always start the conversation; the bot never contacts anyone by itself.
//   - Totals and trends only. Customer names, IDs and lists are never sent over WhatsApp.
//   - Codes are issued by the IT Administrator for one user and one role, work once, bind to one phone number,
//     expire if unused, and can be cancelled (which ends that person's chat at once).
//   - It reads the demo bank only (synthetic data), like live WhatsApp in general.
//   - Five wrong codes lock a number for an hour. Every login, question and sign-out is audited (never the text).
//   - The same engine answers the in-app practice box, so the demo works without the live connection.
import { createHash, randomInt } from "node:crypto";

import * as ai from "./api-ai";
import { demoOpenOn, isDemoAccount } from "./api-auth";
import { fail, json } from "./api-v1";
import { getIndex } from "./engine-data";
import * as reports from "./reports";
import type { ReportFilters, ReportKind } from "./reports";
import { buildDocument, type BotDocument, type DocFormat } from "./wa-document";
import { asksForCustomers } from "./ai/ask-reports";
import * as scope from "./scope";
import { allowAttempt } from "./security/ratelimit";
import { examplesFor } from "../lib/signal/ask-examples";
import { ROLE_NAMES } from "../lib/signal/role-names";
import { ipHash, type Auth } from "./security/session";
import type { Role, SignalStore } from "./security/store";

export const BOT_ROLES: Role[] = ["rm", "viewer", "supervisor"];

const CODE_DAYS = 7;
const SESSION_HOURS = 12;
const MAX_TRIES = 5;
const LOCK_MINUTES = 60;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L
const CODES_KEY = "wa_bot_codes";
const sKey = (phoneKey: string) => `wa_bot:${phoneKey}`;
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 40);
const codeHash = (code: string) => hash(`wa-code:${normaliseCode(code)}`);
export const normaliseCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");

export interface CodeRecord {
  id: string;
  hash: string;
  user_id: string;
  username: string;
  display_name: string;
  role: Role;
  created_by: string;
  created_at: string;
  expires_at: string;
  status: "active" | "used" | "cancelled";
  used_at: string | null;
  phone_tail: string | null;
}
/** A reply: text, or a document (a report as PDF or CSV) that the webhook sends as a WhatsApp file. */
export type BotReply = string | { document: BotDocument };

interface Pending {
  kind: string; // the report the last answer came from
  filters: Record<string, unknown>; // its filters, so the document matches the answer
}

interface Session {
  state: "role" | "code" | "active";
  pending?: Pending; // the bot asked PDF or CSV for this report
  role?: Role;
  code_id?: string;
  user_id?: string;
  tries: number;
  locked_until?: string;
  expires?: string;
}

async function readCodes(store: SignalStore): Promise<CodeRecord[]> {
  const v = await store.getSetting(CODES_KEY);
  return v ? (JSON.parse(v) as CodeRecord[]) : [];
}
async function saveCodes(store: SignalStore, f: (cs: CodeRecord[]) => CodeRecord[]) {
  for (let i = 0; i < 4; i++) {
    const before = await store.getSetting(CODES_KEY);
    const next = f(before ? (JSON.parse(before) as CodeRecord[]) : []).slice(-300);
    if (await store.casSetting(CODES_KEY, before, JSON.stringify(next))) return true;
  }
  return false;
}
async function readSession(store: SignalStore, key: string): Promise<Session | null> {
  const v = await store.getSetting(sKey(key));
  const s = v ? (JSON.parse(v) as Session | null) : null;
  return s && typeof s === "object" ? s : null;
}
const writeSession = (store: SignalStore, key: string, s: Session | null) =>
  store.putSetting(sKey(key), JSON.stringify(s));

async function audit(
  store: SignalStore,
  req: Request,
  user: { id: string; username: string; role: string } | null,
  event: string,
  details: Record<string, unknown>,
) {
  await store.appendAudit({
    user_id: user?.id ?? null,
    username: user?.username ?? null,
    role: user?.role ?? null,
    ip_hash: ipHash(req),
    event,
    pid: null,
    details: JSON.stringify(details),
  });
}

// ------------------------------------------------------------------------------------------------ codes
const newCode = () =>
  Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const show = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;

/** IT Administrator: a one-time access code for one user. The code is returned once and never stored. */
export async function issueCode(
  req: Request,
  store: SignalStore,
  actor: Auth,
  userId: string | undefined,
): Promise<Response> {
  const u = userId ? await store.getUser(userId) : null;
  if (!u || !u.active) return fail(404, "no such active user");
  if (!BOT_ROLES.includes(u.role))
    return fail(
      400,
      "The WhatsApp bot is for Relationship Managers, Marketing Heads and Branch Managers.",
    );
  if (demoOpenOn() && isDemoAccount(actor.user.username) && !isDemoAccount(u.username))
    return fail(403, "Not available in the open demo.");
  const code = newCode();
  const now = Date.now();
  const rec: CodeRecord = {
    id: `wc_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    hash: codeHash(code),
    user_id: u.id,
    username: u.username,
    display_name: u.display_name,
    role: u.role,
    created_by: actor.user.display_name,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + CODE_DAYS * 86_400_000).toISOString(),
    status: "active",
    used_at: null,
    phone_tail: null,
  };
  const ok = await saveCodes(store, (cs) => [
    // one live code per person: a new one replaces any unused one
    ...cs.map((c) =>
      c.user_id === u.id && c.status === "active" ? { ...c, status: "cancelled" as const } : c,
    ),
    rec,
  ]);
  if (!ok) return fail(409, "someone else changed the codes; try again");
  await audit(store, req, actor.user, "wa_code_created", { for: u.username, role: u.role });
  return json(
    { code: show(code), user: u.display_name, role: u.role, expires_at: rec.expires_at },
    201,
  );
}

export async function listCodes(store: SignalStore): Promise<Response> {
  const now = Date.now();
  const codes = (await readCodes(store)).map(({ hash: _h, ...c }) => ({
    ...c,
    status: c.status === "active" && Date.parse(c.expires_at) < now ? "expired" : c.status,
  }));
  return json({ codes: codes.reverse() });
}

export async function cancelCode(
  req: Request,
  store: SignalStore,
  actor: Auth,
  id: string | undefined,
): Promise<Response> {
  const rec = (await readCodes(store)).find((c) => c.id === id);
  if (!rec) return fail(404, "unknown code");
  if (demoOpenOn() && isDemoAccount(actor.user.username) && !isDemoAccount(rec.username))
    return fail(403, "Not available in the open demo.");
  await saveCodes(store, (cs) =>
    cs.map((c) => (c.id === id ? { ...c, status: "cancelled" as const } : c)),
  );
  await audit(store, req, actor.user, "wa_code_cancelled", { for: rec.username });
  return json({ ok: true });
}

// ---------------------------------------------------------------------------------------- conversation
const MENU = `Welcome to SIGNAL, BancABC's customer intelligence. Who are you?\n1 - ${ROLE_NAMES.rm}\n2 - ${ROLE_NAMES.viewer}\n3 - ${ROLE_NAMES.supervisor}\nReply with 1, 2 or 3.`;
/** Example questions for this person's role (the same lists as the app's assistant, different for every role). */
const examples = (role: Role | undefined) => examplesFor(role, "home");
function pickRole(t: string): Role | null {
  const x = t.trim().toLowerCase();
  if (x === "1" || x.startsWith("relationship") || x === "rm") return "rm";
  if (x === "2" || x.startsWith("marketing")) return "viewer";
  if (x === "3" || x.startsWith("branch")) return "supervisor";
  return null;
}

/** The data the bot reads: the synthetic demo dataset (never the BancABC extract). */
async function botDataset() {
  const ds = (await getIndex()).datasets.filter((d) => d.engineering_test_only);
  const d = ds.find((x) => x.name === "demo_bank") ?? ds[0];
  return d ? { dataset: d.name, asOf: d.default_as_of } : null;
}

/** The people's own portfolio or branch for this bot user (null: the whole bank, as the report screens show it). */
async function scopeFor(store: SignalStore, userId: string, role: Role) {
  const sc = await scope.getScope(store, userId);
  const person = scope.allowedFor(role, sc);
  const allowed = person ? (_pid: string, p: Parameters<typeof person>[0]) => person(p) : null;
  const who = sc.branch || sc.officer ? scope.scopeLabel(role, sc) : null;
  return { allowed, who };
}

async function answer(
  store: SignalStore,
  req: Request,
  userId: string,
  role: Role,
  question: string,
): Promise<{ text: string; pending?: Pending }> {
  const u = await store.getUser(userId);
  const data = await botDataset();
  if (!u || !data)
    return { text: "I can't reach the demo data right now. Please try again later." };
  if (asksForCustomers(question))
    return {
      text: "Customer names and lists are not sent over WhatsApp. I can give totals and trends: ask about dormancy, revenue at risk or how many customers to contact. For customer detail, open the SIGNAL app.",
    };
  const { allowed, who } = await scopeFor(store, u.id, role);
  const auth = {
    user: u,
    session: { sid: "wa-bot", uid: u.id, iat: Date.now(), seen: Date.now(), csrf: "" },
    refresh: [],
  } as unknown as Auth;
  const body = JSON.stringify({ question: question.slice(0, 300) });
  const res = await ai.askReports(
    new Request("https://wa-bot.local/ask", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "",
      },
      body,
    }),
    store,
    auth,
    data,
    allowed,
    who,
  );
  const j = (await res.json().catch(() => ({}))) as {
    answer?: string;
    error?: string;
    report_kind?: string | null;
    filters?: Record<string, unknown>;
  };
  if (!res.ok)
    return {
      text:
        res.status === 429
          ? "Please slow down a little and try again in a minute."
          : "I couldn't answer that. Try a shorter question.",
    };
  await audit(store, req, u, "wa_bot_question", { role, chars: question.length });
  if (!j.report_kind) return { text: j.answer ?? "No answer." };
  return {
    text: `${j.answer ?? "No answer."}\n\n(Figures from SIGNAL's reports.)\nWould you like this as a PDF or a CSV file? Reply PDF or CSV, or NO.`,
    pending: { kind: j.report_kind, filters: j.filters ?? {} },
  };
}

/** The document for the pending report: the same report, with this person's scope, totals only. */
async function documentFor(
  store: SignalStore,
  req: Request,
  userId: string,
  role: Role,
  pending: Pending,
  format: DocFormat,
): Promise<BotReply> {
  const data = await botDataset();
  const u = await store.getUser(userId);
  if (!data || !u) return "I can't reach the demo data right now. Please try again later.";
  const { allowed, who } = await scopeFor(store, u.id, role);
  const r = await reports.buildReport(
    pending.kind as ReportKind,
    data.dataset,
    data.asOf,
    pending.filters as ReportFilters,
    allowed,
    who,
    false, // totals only: the bot never sends customer rows
  );
  if (!r) return "That report is not available right now.";
  await audit(store, req, u, "wa_bot_document", { role, kind: pending.kind, format });
  return { document: buildDocument(r, format, data.asOf) };
}

/**
 * One incoming message from `phoneKey` (a hashed phone number, or "practice:<user id>"). Returns the replies to send.
 * `tail` is the last three digits of a real number, kept only to show management which phone used a code.
 */
export async function handle(
  store: SignalStore,
  req: Request,
  phoneKey: string,
  text: string,
  opts: { now?: number; tail?: string | null } = {},
): Promise<BotReply[]> {
  const now = opts.now ?? Date.now();
  const t = text.trim().slice(0, 400);
  if (!allowAttempt(`wabot|${phoneKey}`, now) && !allowAttempt(`wabot2|${phoneKey}`, now))
    return ["Please slow down a little."];
  let s = await readSession(store, phoneKey);
  if (s?.locked_until && Date.parse(s.locked_until) > now)
    return ["Too many wrong codes. Please try again in an hour, or ask management for a new code."];
  if (s?.state === "active") {
    // the code may have been cancelled, the person deactivated, or the chat may have run its 12 hours
    const rec = (await readCodes(store)).find((c) => c.id === s!.code_id);
    const u = s.user_id ? await store.getUser(s.user_id) : null;
    if (
      !rec ||
      rec.status !== "used" ||
      !u ||
      !u.active ||
      (s.expires && Date.parse(s.expires) < now)
    ) {
      await writeSession(store, phoneKey, null);
      s = null;
    }
  }
  const low = t.toLowerCase();
  if (s?.state === "active" && ["stop", "sign out", "signout", "logout", "exit"].includes(low)) {
    const u = s.user_id ? await store.getUser(s.user_id) : null;
    await writeSession(store, phoneKey, null);
    await audit(store, req, u, "wa_bot_logout", {});
    return ["You're signed out. Send any message to start again."];
  }
  if (!s || (s.state !== "active" && ["hi", "hello", "start", "menu", "restart"].includes(low))) {
    await writeSession(store, phoneKey, { state: "role", tries: s?.tries ?? 0 });
    return [MENU];
  }
  if (s.state === "role") {
    const role = pickRole(t);
    if (!role) return [MENU];
    await writeSession(store, phoneKey, { state: "code", role, tries: s.tries });
    return [
      `Thank you. Enter your access code, the one management gave you for ${ROLE_NAMES[role]}.`,
    ];
  }
  if (s.state === "code") {
    const wanted = normaliseCode(t);
    const rec = (await readCodes(store)).find(
      (c) =>
        c.status === "active" &&
        Date.parse(c.expires_at) > now &&
        c.role === s!.role &&
        c.hash === codeHash(wanted),
    );
    const user = rec ? await store.getUser(rec.user_id) : null;
    if (!rec || !user || !user.active) {
      const tries = s.tries + 1;
      if (tries >= MAX_TRIES) {
        await writeSession(store, phoneKey, {
          state: "role",
          tries: 0,
          locked_until: new Date(now + LOCK_MINUTES * 60_000).toISOString(),
        });
        await audit(store, req, null, "wa_bot_locked", { tries });
        return [
          "Too many wrong codes. Please try again in an hour, or ask management for a new code.",
        ];
      }
      await writeSession(store, phoneKey, { ...s, tries });
      await audit(store, req, null, "wa_bot_login_failed", { role: s.role, tries });
      return [
        `That code didn't work. Check the code and that you chose the right role (${MAX_TRIES - tries} tries left), or ask management for a new code.`,
      ];
    }
    const claimed = await saveCodes(store, (cs) =>
      cs.map((c) =>
        c.id === rec.id && c.status === "active"
          ? {
              ...c,
              status: "used" as const,
              used_at: new Date(now).toISOString(),
              phone_tail: opts.tail ?? null,
            }
          : c,
      ),
    );
    const fresh = (await readCodes(store)).find((c) => c.id === rec.id);
    if (!claimed || fresh?.status !== "used")
      return ["That code has just been used. Ask management for a new one."];
    await writeSession(store, phoneKey, {
      state: "active",
      role: rec.role,
      code_id: rec.id,
      user_id: user.id,
      tries: 0,
      expires: new Date(now + SESSION_HOURS * 3_600_000).toISOString(),
    });
    await audit(store, req, user, "wa_bot_login", { role: rec.role });
    const sc = await scope.getScope(store, user.id);
    const where =
      sc.branch || sc.officer ? ` Your figures cover ${scope.scopeLabel(rec.role, sc)}.` : "";
    return [
      `You're in as ${user.display_name} (${ROLE_NAMES[rec.role]}).${where}\nAsk me, for example:\n- ${examples(rec.role).join("\n- ")}\nI send totals and trends only, never customer names. Send STOP to sign out.`,
    ];
  }
  // active conversation
  if (["help", "?", "hi", "hello", "hey", "menu"].includes(low))
    return [`Ask me, for example:\n- ${examples(s.role).join("\n- ")}\nSend STOP to sign out.`];
  // the bot asked whether to send the last report as a document
  if (s.pending) {
    const pending = s.pending;
    const { pending: _cleared, ...rest } = s;
    void _cleared;
    await writeSession(store, phoneKey, rest);
    if (low === "pdf" || low === "csv")
      return [await documentFor(store, req, s.user_id!, s.role!, pending, low as DocFormat)];
    if (["no", "n", "skip", "cancel"].includes(low)) return ["Okay, no file."];
  }
  if (t.length < 3)
    return ["Please ask a full question, for example: " + (examples(s.role)[0] ?? "")];
  const out = await answer(store, req, s.user_id!, s.role!, t);
  if (out.pending) await writeSession(store, phoneKey, { ...s, pending: out.pending });
  return [out.text];
}

/** In-app practice: the same conversation as WhatsApp, with no phone and no Kapso. */
export async function practice(req: Request, store: SignalStore, a: Auth): Promise<Response> {
  let raw: { text?: unknown; reset?: unknown };
  try {
    raw = (await req.json()) as typeof raw;
  } catch {
    return fail(400, "invalid JSON");
  }
  const key = `practice:${a.user.id}`;
  if (raw.reset === true) {
    await writeSession(store, key, null);
    return json({ replies: [] });
  }
  if (typeof raw.text !== "string" || !raw.text.trim()) return fail(400, "type a message");
  const replies = await handle(store, req, key, raw.text);
  // the in-app box shows text only; a document is sent on WhatsApp, so the box says so
  return json({
    replies: replies.map((r) =>
      typeof r === "string"
        ? r
        : `[${r.document.format.toUpperCase()} sent on WhatsApp: ${r.document.filename}]`,
    ),
  });
}
