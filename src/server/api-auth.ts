// Authentication, decisions (with Sell four-eyes approval), the audit log and user administration.
// Every handler here is reached only through src/server/routes.ts, which enforces roles first.
import { z } from "zod";

import { getSummary, getWorklist, isKnown } from "./engine-data";
import {
  generatePassword,
  hashPassword,
  MIN_PASSWORD_LENGTH,
  verifyPassword,
} from "./security/crypto";
import { completeSetup } from "./security/bootstrap";
import { allowAttempt } from "./security/ratelimit";
import { clearCookies, ipHash, issueSession, nowMs, type Auth } from "./security/session";
import { LOCK_AFTER_FAILURES, ROLES, type Decision, type SignalStore } from "./security/store";
import { ROLE_NAMES } from "../lib/signal/role-names";

const PID = /^C-\d{5}$/;
const GENERIC_LOGIN_ERROR = "Invalid username or password.";
// A real hash of a random throwaway password: unknown usernames still pay the scrypt cost (no timing oracle).
const DUMMY = hashPassword(generatePassword());

const json = (body: unknown, status = 200, cookies: string[] = []) => {
  const h = new Headers({ "content-type": "application/json; charset=utf-8" });
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers: h });
};
const fail = (status: number, error: string, issues?: unknown) =>
  json({ error, ...(issues ? { issues } : {}) }, status);
const params = (req: Request) =>
  Object.fromEntries([...new URL(req.url).searchParams].filter(([, v]) => v !== ""));
async function body(req: Request): Promise<unknown | Response> {
  try {
    return await req.json();
  } catch {
    return fail(400, "body must be JSON");
  }
}

async function audit(
  store: SignalStore,
  req: Request,
  a: { user?: Auth["user"] | null; event: string; pid?: string | null; details?: unknown },
) {
  await store.appendAudit({
    user_id: a.user?.id ?? null,
    username: a.user?.username ?? null,
    role: a.user?.role ?? null,
    ip_hash: ipHash(req),
    event: a.event,
    pid: a.pid ?? null,
    details: JSON.stringify(a.details ?? {}),
  });
}

const publicUser = (u: Auth["user"]) => ({
  id: u.id,
  username: u.username,
  display_name: u.display_name,
  role: u.role,
});

// ------------------------------------------------------------------------------------------- auth

const loginBody = z
  .object({ username: z.string().min(1).max(64), password: z.string().min(1).max(256) })
  .strict();

export async function login(req: Request, store: SignalStore): Promise<Response> {
  const raw = await body(req);
  if (raw instanceof Response) return raw;
  const b = loginBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid login request");
  const { username, password } = b.data;
  const nowIso = new Date(nowMs()).toISOString();
  if (!allowAttempt(`${username}|${ipHash(req)}`, nowMs())) {
    await audit(store, req, { event: "login_rate_limited", details: { username } });
    return fail(429, "Too many attempts. Wait a minute and try again.");
  }
  const u = await store.findUser(username);
  const lock = (await store.failureState(username)).lockedUntil;
  const locked = !!lock && Date.parse(lock) > nowMs();
  const ok =
    verifyPassword(password, u?.salt ?? DUMMY.salt, u?.hash ?? DUMMY.hash) &&
    !!u &&
    u.active &&
    !locked;
  if (!ok) {
    const before = (await store.failureState(username)).failures;
    const s = locked
      ? await store.failureState(username)
      : await store.recordFailure(username, nowIso);
    await audit(store, req, { event: "login_failure", details: { username, locked } });
    if (!locked && before < LOCK_AFTER_FAILURES && s.failures >= LOCK_AFTER_FAILURES)
      await audit(store, req, {
        user: u,
        event: "lockout",
        details: { username, until: s.lockedUntil },
      });
    return fail(401, GENERIC_LOGIN_ERROR); // the same error for unknown users, wrong passwords and locks
  }
  await store.clearFailures(username);
  const { headers } = issueSession(req, u);
  await audit(store, req, { user: u, event: "login_success" });
  return json({ user: publicUser(u), store: store.mode }, 200, headers);
}

const setupBody = z
  .object({
    token: z.string().min(10).max(200),
    password: z.string().min(1).max(256),
    display_name: z.string().trim().min(1).max(100),
  })
  .strict();

/** First-run administrator setup with the one-time link from the server log (see security/bootstrap.ts). */
export async function setup(req: Request, store: SignalStore): Promise<Response> {
  if (!allowAttempt(`setup|${ipHash(req)}`, nowMs()))
    return fail(429, "Too many attempts. Wait a minute and try again.");
  const raw = await body(req);
  if (raw instanceof Response) return raw;
  const b = setupBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid setup request");
  const r = await completeSetup(store, b.data, nowMs());
  if (!r.ok) {
    await audit(store, req, { event: "setup_failure", details: { status: r.status } });
    return fail(r.status, r.error);
  }
  await audit(store, req, {
    user: { ...r.user },
    event: "user_created",
    details: { username: r.user.username, role: "admin", via: "first-run setup" },
  });
  return json({ user: publicUser(r.user) }, 201);
}

export async function logout(req: Request, store: SignalStore, a: Auth): Promise<Response> {
  await store.revoke(a.session.sid, new Date(nowMs()).toISOString());
  await audit(store, req, { user: a.user, event: "logout" });
  return json({ ok: true }, 200, clearCookies(req));
}

// ------------------------------------------------------------------------- demo role switch
/**
 * Presentation helper, OFF by default (SIGNAL_DEMO_SWITCH=true turns it on). A signed-in demo account can switch
 * to another demo account (one per role). The server issues a real session for that account, so every role
 * check and portfolio still applies; the old session is revoked and every switch is audited.
 */
export const DEMO_ACCOUNTS: Record<(typeof ROLES)[number], string> = {
  rm: "rm.demo",
  supervisor: "supervisor.demo",
  viewer: "viewer.demo",
  admin: "it.demo",
  executive: "ho.demo",
};
/** SIGNAL_DEMO_OPEN=true: the "Enter demo" button on the sign-in page works (see demoEnter). Off by default. */
export const demoOpenOn = () => process.env["SIGNAL_DEMO_OPEN"]?.trim().toLowerCase() === "true";
export const demoSwitchOn = () =>
  process.env["SIGNAL_DEMO_SWITCH"]?.trim().toLowerCase() === "true" || demoOpenOn();
export const isDemoAccount = (username: string) => Object.values(DEMO_ACCOUNTS).includes(username);

/** The roles this user can switch to, or null when the switch is off or the user is not a demo account. */
/** The order roles appear in the "View as" switch. */
export const DEMO_ROLE_ORDER: (typeof ROLES)[number][] = [
  "rm",
  "viewer",
  "supervisor",
  "admin",
  "executive",
];

export async function demoSwitchRoles(store: SignalStore, a: Auth) {
  if (!demoSwitchOn() || !isDemoAccount(a.user.username)) return null;
  // a demo account added in a later release (e.g. Head Office) is created here too, not only at "Enter demo"
  if (store.usersSource !== "env") {
    try {
      await ensureDemoAccounts(store);
    } catch {
      /* the database refused a role it does not know yet: list the accounts that exist */
    }
  }
  const roles: (typeof ROLES)[number][] = [];
  for (const role of DEMO_ROLE_ORDER) {
    const u = await store.findUser(DEMO_ACCOUNTS[role]);
    if (u?.active) roles.push(role);
  }
  return roles;
}

const DEMO_NAMES: Record<(typeof ROLES)[number], string> = {
  rm: `Demo ${ROLE_NAMES.rm}`,
  supervisor: `Demo ${ROLE_NAMES.supervisor}`,
  viewer: `Demo ${ROLE_NAMES.viewer}`,
  admin: `Demo ${ROLE_NAMES.admin}`,
  executive: `Demo ${ROLE_NAMES.executive}`,
};
const DEMO_SCOPES: Record<string, { branch: string | null; officer: string | null }> = {
  "rm.demo": { branch: "Harare Main", officer: "T. Mlambo" },
  "supervisor.demo": { branch: "Harare Main", officer: null },
};
/** Creates any missing demo account with a random password nobody sees, and seeds the demo portfolios once. */
async function ensureDemoAccounts(store: SignalStore) {
  for (const [role, username] of Object.entries(DEMO_ACCOUNTS)) {
    let u = await store.findUser(username);
    if (!u) {
      const { salt, hash } = hashPassword(generatePassword());
      const made = await store.createUser({
        username,
        display_name: DEMO_NAMES[role as (typeof ROLES)[number]],
        role: role as (typeof ROLES)[number],
        salt,
        hash,
      });
      u = await store.findUser(made.username);
    }
    const sc = DEMO_SCOPES[username];
    if (u && sc && !(await store.getSetting(`user_scope:${u.id}`)))
      await store.putSetting(`user_scope:${u.id}`, JSON.stringify(sc));
  }
}

/** Public: does this server offer the passwordless demo entry? (Discloses only that flag.) */
export function demoStatus(): Response {
  return json({ open: demoOpenOn() });
}

/**
 * Presentation entry with no password, ONLY when SIGNAL_DEMO_OPEN=true. It issues a normal session for a demo
 * account (default: Marketing Head), so every role rule and portfolio applies and the "View as" switch is
 * available. The demo accounts cannot manage users or upload data while it is on (see
 * routes.ts protect). Rate-limited and audited. Turn it off by removing the setting.
 */
export async function demoEnter(req: Request, store: SignalStore): Promise<Response> {
  if (!demoOpenOn()) return fail(404, "not found");
  if (!allowAttempt(`demo|${ipHash(req)}`, nowMs()))
    return fail(429, "Too many attempts. Wait a minute and try again.");
  if (store.usersSource === "env")
    return fail(503, "The demo needs the users stored in SIGNAL's database, not in SIGNAL_USERS.");
  await ensureDemoAccounts(store);
  const target = await store.findUser(DEMO_ACCOUNTS["rm"]); // the first screen is the Relationship Manager
  if (!target || !target.active) return fail(503, "The demo account is not available.");
  const { headers } = issueSession(req, target);
  await audit(store, req, { user: target, event: "demo_enter", details: { via: "open demo" } });
  return json({ user: publicUser(target), store: store.mode }, 200, headers);
}

const switchBody = z.object({ role: z.enum(ROLES) }).strict();
export async function switchRole(req: Request, store: SignalStore, a: Auth): Promise<Response> {
  if (!demoSwitchOn()) return fail(404, "not found");
  if (!isDemoAccount(a.user.username)) return fail(403, "Only the demo accounts can switch roles.");
  const raw = await body(req);
  if (raw instanceof Response) return raw;
  const b = switchBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid role");
  const target = await store.findUser(DEMO_ACCOUNTS[b.data.role]);
  if (!target || !target.active)
    return fail(404, "That demo account does not exist (run npm run user:demo).");
  await store.revoke(a.session.sid, new Date(nowMs()).toISOString());
  const { headers } = issueSession(req, target);
  await audit(store, req, {
    user: a.user,
    event: "demo_role_switch",
    details: { from: a.user.username, to: target.username },
  });
  return json({ user: publicUser(target), store: store.mode }, 200, headers);
}

export function me(store: SignalStore, a: Auth): Response {
  return json({ user: publicUser(a.user), store: store.mode, users_source: store.usersSource });
}

// -------------------------------------------------------------------------------------- decisions

const decisionBody = z
  .object({
    pid: z.string().regex(PID),
    action_shown: z.enum(["Help", "Service first", "Sell", "Investigate", "Wait"]),
    decision: z.enum(["approve", "reject", "defer", "propose"]),
    reason: z.string().trim().max(500).default(""),
    /** The edited outreach draft the staff member copied (never sent by SIGNAL). */
    outreach_text: z
      .string()
      .trim()
      .max(1200)
      .refine((t) => !/\bC\s*-?\s*\d{3,}\b/i.test(t), "outreach text must not contain a pseudonym")
      .optional(),
  })
  .strict();

export async function createDecision(
  req: Request,
  store: SignalStore,
  a: Auth,
  scope: { dataset: string; asOf: string },
) {
  if (!(await isKnown(scope.dataset, scope.asOf)))
    return fail(404, "unknown dataset or scoring date");
  const raw = await body(req);
  if (raw instanceof Response) return raw;
  const b = decisionBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid decision", b.error.issues);
  const d = b.data;
  const [w, summary] = await Promise.all([
    getWorklist(scope.dataset, scope.asOf),
    getSummary(scope.dataset, scope.asOf),
  ]);
  const row = w?.byPid.get(d.pid);
  if (!row) return fail(404, "unknown pid (not in this worklist)");
  if (row.action !== d.action_shown)
    return fail(409, `action_shown does not match the current action (${row.action})`);
  const isSell = row.action === "Sell";
  if (isSell && d.decision !== "propose")
    return fail(
      403,
      "Sell needs supervisor approval: propose it, and a different supervisor approves or rejects",
    );
  if (!isSell && d.decision === "propose")
    return fail(400, "only Sell recommendations are proposed");
  if ((d.decision === "reject" || d.decision === "defer") && !d.reason)
    return fail(400, "reason is required for reject and defer");
  const rec = await store.addDecision({
    dataset: scope.dataset,
    as_of: scope.asOf,
    pid: d.pid,
    action_shown: d.action_shown,
    decision: d.decision,
    reason: d.reason,
    user_id: a.user.id,
    username: a.user.username,
    display_name: a.user.display_name,
    role: a.user.role,
    rule_id: row.rule_id,
    engine_version: summary!.engine_version,
    status: isSell ? "pending_approval" : "final",
    outreach_text: d.outreach_text || null,
  });
  await audit(store, req, {
    user: a.user,
    event: isSell ? "sell_proposal" : "decision_created",
    pid: d.pid,
    details: {
      decision_id: rec.id,
      decision: d.decision,
      action: row.action,
      dataset: scope.dataset,
      as_of: scope.asOf,
      ...(d.outreach_text ? { outreach_text: d.outreach_text } : {}),
    },
  });
  return json({ decision: rec, store: store.mode }, 201);
}

const reviewBody = z
  .object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().min(1).max(500) })
  .strict();

export async function reviewDecision(
  req: Request,
  store: SignalStore,
  a: Auth,
  idText: string | undefined,
) {
  const id = Number(idText);
  if (!Number.isInteger(id) || id < 1) return fail(400, "invalid decision id");
  const raw = await body(req);
  if (raw instanceof Response) return raw;
  const b = reviewBody.safeParse(raw);
  if (!b.success)
    return fail(400, "a decision (approve or reject) and a reason are required", b.error.issues);
  const d = await store.getDecision(id);
  if (!d) return fail(404, "no such decision");
  if (d.status !== "pending_approval") return fail(409, "this decision is not awaiting approval");
  if (d.user_id === a.user.id)
    return fail(403, "four-eyes rule: you cannot approve or reject your own proposal");
  const status = b.data.decision === "approve" ? "approved" : "rejected";
  const out = await store.reviewDecision(id, {
    status,
    by: a.user.id,
    name: a.user.display_name,
    reason: b.data.reason,
  });
  // the update is atomic: if another reviewer got there first, nothing changed
  if (!out) return fail(409, "this decision is not awaiting approval");
  await audit(store, req, {
    user: a.user,
    event: status === "approved" ? "sell_approved" : "sell_rejected",
    pid: d.pid,
    details: { decision_id: id, proposer: d.username },
  });
  return json({ decision: out });
}

const listQuery = z
  .object({
    pid: z.string().regex(PID).optional(),
    status: z.enum(["final", "pending_approval", "approved", "rejected"]).optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(200),
  })
  .strict();

export async function listDecisions(
  req: Request,
  store: SignalStore,
  scope: { dataset: string; asOf: string },
) {
  if (!(await isKnown(scope.dataset, scope.asOf)))
    return fail(404, "unknown dataset or scoring date");
  const q = listQuery.safeParse(params(req));
  if (!q.success) return fail(400, "invalid query", q.error.issues);
  return json({
    store: store.mode,
    decisions: await store.listDecisions({ dataset: scope.dataset, ...q.data }),
  });
}

const csvCell = (v: unknown) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formulas
  return `"${s.replace(/"/g, '""')}"`;
};
function csv(name: string, note: string, cols: readonly string[], rows: Record<string, unknown>[]) {
  const lines = [
    `# ${note}`,
    cols.join(","),
    ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(",")),
  ];
  return new Response(lines.join("\n") + "\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
    },
  });
}

const DECISION_COLS = [
  "id",
  "ts",
  "dataset",
  "as_of",
  "pid",
  "action_shown",
  "decision",
  "reason",
  "status",
  "username",
  "display_name",
  "role",
  "reviewed_name",
  "reviewed_at",
  "review_reason",
  "rule_id",
  "engine_version",
] as const;
export const exportDecisions = async (store: SignalStore) =>
  csv(
    "signal_decisions.csv",
    "SIGNAL decision log (pseudonymised IDs). Decisions are recorded only; no customer is contacted.",
    DECISION_COLS,
    (await store.listDecisions()) as unknown as Record<string, unknown>[],
  );

// -------------------------------------------------------------------------------------- audit log

const auditQuery = z
  .object({
    event: z
      .string()
      .regex(/^[a-z_]{1,40}$/)
      .optional(),
    username: z.string().max(64).optional(),
    limit: z.coerce.number().int().min(1).max(5000).default(500),
  })
  .strict();

export async function listAudit(req: Request, store: SignalStore) {
  const q = auditQuery.safeParse(params(req));
  if (!q.success) return fail(400, "invalid query", q.error.issues);
  return json({ store: store.mode, events: await store.listAudit(q.data) });
}
const AUDIT_COLS = ["id", "ts", "username", "role", "event", "pid", "ip_hash", "details"] as const;
export const exportAudit = async (store: SignalStore) =>
  csv(
    "signal_audit_log.csv",
    "SIGNAL audit trail (append-only; IPs are salted SHA-256 hashes).",
    AUDIT_COLS,
    (await store.listAudit()) as unknown as Record<string, unknown>[],
  );

// ------------------------------------------------------------------------------------- user admin

const newUser = z
  .object({
    username: z.string().regex(/^[a-z0-9._-]{3,64}$/),
    display_name: z.string().trim().min(1).max(100),
    role: z.enum(ROLES),
    password: z.string().min(MIN_PASSWORD_LENGTH).max(256).optional(),
  })
  .strict();

const usersReadOnly = (store: SignalStore) =>
  store.usersSource === "env"
    ? fail(409, "users are managed through the SIGNAL_USERS environment variable")
    : null;

export async function listUsers(store: SignalStore) {
  return json({ users_source: store.usersSource, users: await store.listUsers() });
}

export async function createUser(req: Request, store: SignalStore, a: Auth) {
  const ro = usersReadOnly(store);
  if (ro) return ro;
  const raw = await body(req);
  if (raw instanceof Response) return raw;
  const b = newUser.safeParse(raw);
  if (!b.success)
    return fail(
      400,
      `invalid user (passwords need at least ${MIN_PASSWORD_LENGTH} characters)`,
      b.error.issues,
    );
  const generated = b.data.password ? null : generatePassword();
  const { salt, hash } = hashPassword(b.data.password ?? generated!);
  let u;
  try {
    u = await store.createUser({
      username: b.data.username,
      display_name: b.data.display_name,
      role: b.data.role,
      salt,
      hash,
    });
  } catch (e) {
    return fail(409, (e as Error).message);
  }
  await audit(store, req, {
    user: a.user,
    event: "user_created",
    details: { username: u.username, role: u.role },
  });
  // A generated password is returned once, to the admin, and never stored in plaintext.
  return json({ user: u, ...(generated ? { generated_password: generated } : {}) }, 201);
}

export async function setActive(
  req: Request,
  store: SignalStore,
  a: Auth,
  id: string | undefined,
  active: boolean,
) {
  const ro = usersReadOnly(store);
  if (ro) return ro;
  const u = id ? await store.getUser(id) : null;
  if (!u) return fail(404, "no such user");
  if (u.id === a.user.id && !active) return fail(400, "you cannot deactivate your own account");
  await store.setActive(u.id, active);
  await audit(store, req, {
    user: a.user,
    event: active ? "user_reactivated" : "user_deactivated",
    details: { username: u.username },
  });
  return json({ user: await store.getUser(u.id) });
}

const resetBody = z
  .object({ password: z.string().min(MIN_PASSWORD_LENGTH).max(256).optional() })
  .strict();

export async function resetPassword(
  req: Request,
  store: SignalStore,
  a: Auth,
  id: string | undefined,
) {
  const ro = usersReadOnly(store);
  if (ro) return ro;
  const u = id ? await store.getUser(id) : null;
  if (!u) return fail(404, "no such user");
  const raw = await body(req);
  if (raw instanceof Response) return raw;
  const b = resetBody.safeParse(raw);
  if (!b.success) return fail(400, `passwords need at least ${MIN_PASSWORD_LENGTH} characters`);
  const generated = b.data.password ? null : generatePassword();
  const { salt, hash } = hashPassword(b.data.password ?? generated!);
  await store.setPassword(u.id, salt, hash);
  await audit(store, req, {
    user: a.user,
    event: "user_password_reset",
    details: { username: u.username },
  });
  return json({ user: u, ...(generated ? { generated_password: generated } : {}) });
}

export type { Decision };
