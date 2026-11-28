// SIGNAL's server state: users, decisions, the append-only audit trail, revoked sessions,
// login-failure counters and small JSON settings (capacities, pilots, config proposals, uploads).
// Selection: DATABASE_URL -> Postgres (store-postgres.ts); else SQLite (node:sqlite) at
// $SIGNAL_DATA_DIR/signal.db locally; else in memory with a visible demo-mode banner.
// Every method may return a value or a Promise: callers always `await`.
//
// Users come from SQLite locally, or read-only from the SIGNAL_USERS env var
// (JSON array of {username, display_name, role, salt, hash}) — never plaintext passwords.
// The audit table has an INSERT path only: there is no update or delete method or route.

export const ROLES = ["viewer", "rm", "supervisor", "admin", "executive"] as const;
export type Role = (typeof ROLES)[number];

export interface User {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  active: boolean;
}
export interface UserSecret extends User {
  salt: string;
  hash: string;
}
export type DecisionKind = "approve" | "reject" | "defer" | "propose";
export type DecisionStatus = "final" | "pending_approval" | "approved" | "rejected";
export interface Decision {
  id: number;
  ts: string;
  dataset: string;
  as_of: string;
  pid: string;
  action_shown: string;
  decision: DecisionKind;
  reason: string;
  user_id: string;
  username: string;
  display_name: string;
  role: Role;
  rule_id: string;
  engine_version: string;
  status: DecisionStatus;
  reviewed_by: string | null;
  reviewed_name: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
  /** The outreach text the staff member edited and copied (AI draft or template), if any. */
  outreach_text: string | null;
}
export type NewDecision = Omit<
  Decision,
  | "id"
  | "ts"
  | "status"
  | "reviewed_by"
  | "reviewed_name"
  | "reviewed_at"
  | "review_reason"
  | "outreach_text"
> & { status: DecisionStatus; outreach_text?: string | null };
export interface AuditEvent {
  id: number;
  ts: string;
  user_id: string | null;
  username: string | null;
  role: string | null;
  ip_hash: string | null;
  event: string;
  pid: string | null;
  details: string;
}
export type NewAuditEvent = Omit<AuditEvent, "id" | "ts">;

export const LOCK_AFTER_FAILURES = 10;
export const LOCK_MINUTES = 15;

export type MaybePromise<T> = T | Promise<T>;
export type StoreMode = "sqlite" | "memory" | "postgres";
export interface NewUser {
  username: string;
  display_name: string;
  role: Role;
  salt: string;
  hash: string;
  /** Optional fixed id (data copies and test fixtures); generated otherwise. */
  id?: string | undefined;
}

export interface SignalStore {
  readonly mode: StoreMode;
  readonly usersSource: "sqlite" | "env" | "none" | "postgres";
  findUser(username: string): MaybePromise<UserSecret | null>;
  getUser(id: string): MaybePromise<User | null>;
  listUsers(): MaybePromise<User[]>;
  createUser(u: NewUser): MaybePromise<User>;
  setActive(id: string, active: boolean): MaybePromise<void>;
  setPassword(id: string, salt: string, hash: string): MaybePromise<void>;
  /** Consecutive failures and lock state per username. */
  failureState(username: string): MaybePromise<{ failures: number; lockedUntil: string | null }>;
  recordFailure(
    username: string,
    nowIso: string,
  ): MaybePromise<{ failures: number; lockedUntil: string | null }>;
  clearFailures(username: string): MaybePromise<void>;
  revoke(sid: string, nowIso: string): MaybePromise<void>;
  isRevoked(sid: string): MaybePromise<boolean>;
  addDecision(d: NewDecision): MaybePromise<Decision>;
  getDecision(id: number): MaybePromise<Decision | null>;
  listDecisions(f?: {
    dataset?: string | undefined;
    pid?: string | undefined;
    status?: DecisionStatus | undefined;
    limit?: number | undefined;
  }): MaybePromise<Decision[]>;
  /** Atomic: only a decision still pending approval changes; returns null if it was not pending. */
  reviewDecision(
    id: number,
    r: { status: "approved" | "rejected"; by: string; name: string; reason: string },
  ): MaybePromise<Decision | null>;
  appendAudit(e: NewAuditEvent): MaybePromise<AuditEvent>;
  listAudit(f?: {
    event?: string | undefined;
    username?: string | undefined;
    limit?: number | undefined;
  }): MaybePromise<AuditEvent[]>;
  /** Small JSON settings (J1 capacities, J4 config proposals, J2 pilots, D2 uploads); changes are audited by the caller. */
  getSetting(key: string): MaybePromise<string | null>;
  putSetting(key: string, value: string): MaybePromise<void>;
  /** Compare-and-set: writes only if the current value equals `expected` (null = absent). True if written. */
  casSetting(key: string, expected: string | null, value: string): MaybePromise<boolean>;
  close(): MaybePromise<void>;
}

const now = () => new Date().toISOString();
/** A new user id: "u" + 16 random hex characters. */
export const newUserId = () => `u${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
const lockUntil = (nowIso: string) =>
  new Date(Date.parse(nowIso) + LOCK_MINUTES * 60_000).toISOString();

/** Users from SIGNAL_USERS (read-only). Throws on malformed input rather than starting half-configured. */
export function envUsers(raw: string | undefined): UserSecret[] | null {
  if (!raw) return null;
  const arr = JSON.parse(raw) as unknown;
  if (!Array.isArray(arr)) throw new Error("SIGNAL_USERS must be a JSON array");
  return arr.map((u: Record<string, unknown>) => {
    for (const k of ["username", "display_name", "role", "salt", "hash"])
      if (typeof u[k] !== "string" || !u[k]) throw new Error(`SIGNAL_USERS entry missing ${k}`);
    if (!(ROLES as readonly string[]).includes(u["role"] as string))
      throw new Error(`SIGNAL_USERS: bad role ${u["role"]}`);
    if ("password" in u) throw new Error("SIGNAL_USERS must not contain plaintext passwords");
    return {
      id: `env:${u["username"]}`,
      username: u["username"] as string,
      display_name: u["display_name"] as string,
      role: u["role"] as Role,
      active: u["active"] !== false,
      salt: u["salt"] as string,
      hash: u["hash"] as string,
    };
  });
}

const publicUser = (u: UserSecret | User): User => ({
  id: u.id,
  username: u.username,
  display_name: u.display_name,
  role: u.role,
  active: u.active,
});

// ---------------------------------------------------------------------------------------- memory

export class MemorySignalStore implements SignalStore {
  readonly mode = "memory" as const;
  usersSource: "env" | "none" | "sqlite";
  private users: UserSecret[];
  private failures = new Map<string, { failures: number; lockedUntil: string | null }>();
  private revoked = new Set<string>();
  private decisions: Decision[] = [];
  private audit: AuditEvent[] = [];

  constructor(
    users: UserSecret[] | null = null,
    source: "env" | "none" | "sqlite" = users ? "env" : "none",
  ) {
    this.users = users ?? [];
    this.usersSource = source;
  }
  findUser(username: string) {
    return this.users.find((u) => u.username === username) ?? null;
  }
  getUser(id: string) {
    const u = this.users.find((x) => x.id === id);
    return u ? publicUser(u) : null;
  }
  listUsers() {
    return this.users.map(publicUser);
  }
  createUser(u: NewUser) {
    if (this.usersSource === "env") throw new Error("users are managed through SIGNAL_USERS");
    if (this.findUser(u.username)) throw new Error("username already exists");
    const { id, ...rest } = u;
    const row: UserSecret = { ...rest, id: id ?? `mem:${this.users.length + 1}`, active: true };
    this.users.push(row);
    return publicUser(row);
  }
  setActive(id: string, active: boolean) {
    const u = this.users.find((x) => x.id === id);
    if (!u) throw new Error("no such user");
    u.active = active;
  }
  setPassword(id: string, salt: string, hash: string) {
    const u = this.users.find((x) => x.id === id);
    if (!u) throw new Error("no such user");
    Object.assign(u, { salt, hash });
    this.failures.delete(u.username); // a password reset also unlocks, as in SQLite and Postgres
  }
  failureState(username: string) {
    return this.failures.get(username) ?? { failures: 0, lockedUntil: null };
  }
  recordFailure(username: string, nowIso: string) {
    const s = { ...this.failureState(username) };
    s.failures += 1;
    if (s.failures >= LOCK_AFTER_FAILURES) s.lockedUntil = lockUntil(nowIso);
    this.failures.set(username, s);
    return s;
  }
  clearFailures(username: string) {
    this.failures.delete(username);
  }
  revoke(sid: string) {
    this.revoked.add(sid);
  }
  isRevoked(sid: string) {
    return this.revoked.has(sid);
  }
  addDecision(d: NewDecision) {
    const r: Decision = {
      ...d,
      outreach_text: d.outreach_text ?? null,
      id: this.decisions.length + 1,
      ts: now(),
      reviewed_by: null,
      reviewed_name: null,
      reviewed_at: null,
      review_reason: null,
    };
    this.decisions.push(r);
    return r;
  }
  getDecision(id: number) {
    return this.decisions.find((d) => d.id === id) ?? null;
  }
  listDecisions(
    f: { dataset?: string; pid?: string; status?: DecisionStatus; limit?: number } = {},
  ) {
    const r = this.decisions
      .filter(
        (d) =>
          (!f.dataset || d.dataset === f.dataset) &&
          (!f.pid || d.pid === f.pid) &&
          (!f.status || d.status === f.status),
      )
      .sort((a, b) => b.id - a.id);
    return f.limit ? r.slice(0, f.limit) : r;
  }
  reviewDecision(
    id: number,
    r: { status: "approved" | "rejected"; by: string; name: string; reason: string },
  ) {
    const d = this.getDecision(id);
    if (!d) throw new Error("no such decision");
    if (d.status !== "pending_approval") return null;
    Object.assign(d, {
      status: r.status,
      reviewed_by: r.by,
      reviewed_name: r.name,
      reviewed_at: now(),
      review_reason: r.reason,
    });
    return d;
  }
  appendAudit(e: NewAuditEvent) {
    const r = { ...e, id: this.audit.length + 1, ts: now() };
    this.audit.push(r);
    return r;
  }
  listAudit(f: { event?: string; username?: string; limit?: number } = {}) {
    const r = this.audit
      .filter(
        (a) => (!f.event || a.event === f.event) && (!f.username || a.username === f.username),
      )
      .sort((a, b) => b.id - a.id);
    return f.limit ? r.slice(0, f.limit) : r;
  }
  private settings = new Map<string, string>();
  getSetting(key: string) {
    return this.settings.get(key) ?? null;
  }
  putSetting(key: string, value: string) {
    this.settings.set(key, value);
  }
  casSetting(key: string, expected: string | null, value: string) {
    if ((this.settings.get(key) ?? null) !== expected) return false;
    this.settings.set(key, value);
    return true;
  }
  close() {}
}

// ---------------------------------------------------------------------------------------- sqlite

type Db = {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...a: unknown[]): { lastInsertRowid: number | bigint; changes: number | bigint };
    get(...a: unknown[]): unknown;
    all(...a: unknown[]): unknown[];
  };
  close(): void;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer','rm','supervisor','admin','executive')), salt TEXT NOT NULL, hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, failures INTEGER NOT NULL DEFAULT 0, locked_until TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, dataset TEXT NOT NULL, as_of TEXT NOT NULL,
  pid TEXT NOT NULL, action_shown TEXT NOT NULL, decision TEXT NOT NULL, reason TEXT NOT NULL,
  user_id TEXT NOT NULL, username TEXT NOT NULL, display_name TEXT NOT NULL, role TEXT NOT NULL,
  rule_id TEXT NOT NULL, engine_version TEXT NOT NULL, status TEXT NOT NULL,
  reviewed_by TEXT, reviewed_name TEXT, reviewed_at TEXT, review_reason TEXT, outreach_text TEXT);
CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, user_id TEXT, username TEXT, role TEXT,
  ip_hash TEXT, event TEXT NOT NULL, pid TEXT, details TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_events
  BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_events
  BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
CREATE TABLE IF NOT EXISTS revoked_sessions (sid TEXT PRIMARY KEY, revoked_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
`;

export class SqliteSignalStore implements SignalStore {
  readonly mode = "sqlite" as const;
  readonly usersSource: "sqlite" | "env";
  private env: UserSecret[] | null;
  private envFailures = new MemorySignalStore();

  private db: Db;
  /** Databases created before user ids became text keep INTEGER ids (auto-numbered). */
  private intIds: boolean;
  constructor(db: Db, env: UserSecret[] | null = null) {
    this.db = db;
    db.exec(SCHEMA);
    // databases created before the AI outreach drafts lack this column
    const dcols = db.prepare("PRAGMA table_info(decisions)").all() as { name: string }[];
    if (!dcols.some((c) => c.name === "outreach_text"))
      db.exec("ALTER TABLE decisions ADD COLUMN outreach_text TEXT");
    // databases created before the Head Office role (executive) only allow the four original roles
    const usersSql =
      (
        db
          .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
          .get() as { sql: string } | undefined
      )?.sql ?? "";
    if (usersSql && !usersSql.includes("'executive'")) {
      const rebuilt = usersSql
        .replace(/'admin'\s*\)/, "'admin','executive')")
        .replace(/CREATE TABLE\s+(IF NOT EXISTS\s+)?"?users"?/i, "CREATE TABLE users_new");
      db.exec(
        `BEGIN; ${rebuilt}; INSERT INTO users_new SELECT * FROM users; DROP TABLE users; ` +
          `ALTER TABLE users_new RENAME TO users; COMMIT;`,
      );
    }
    const cols = db.prepare("PRAGMA table_info(users)").all() as { name: string; type: string }[];
    this.intIds = cols.find((c) => c.name === "id")?.type.toUpperCase() === "INTEGER";
    this.env = env;
    this.usersSource = env ? "env" : "sqlite";
  }

  static async open(path: string, env: UserSecret[] | null = null): Promise<SqliteSignalStore> {
    const fs = await import("node:fs");
    const p = await import("node:path");
    fs.mkdirSync(p.dirname(path), { recursive: true });
    const spec = "node:sqlite"; // resolved at runtime; absent on edge runtimes (memory mode is used there)
    const { DatabaseSync } = (await import(/* @vite-ignore */ spec)) as {
      DatabaseSync: new (f: string) => Db;
    };
    return new SqliteSignalStore(new DatabaseSync(path), env);
  }

  private rowToUser(r: Record<string, unknown>): UserSecret {
    return {
      id: String(r["id"]),
      username: r["username"] as string,
      display_name: r["display_name"] as string,
      role: r["role"] as Role,
      active: Number(r["active"]) === 1,
      salt: r["salt"] as string,
      hash: r["hash"] as string,
    };
  }
  findUser(username: string) {
    if (this.env) return this.env.find((u) => u.username === username) ?? null;
    const r = this.db.prepare("SELECT * FROM users WHERE username = ?").get(username) as
      Record<string, unknown> | undefined;
    return r ? this.rowToUser(r) : null;
  }
  getUser(id: string) {
    if (this.env) {
      const u = this.env.find((x) => x.id === id);
      return u ? publicUser(u) : null;
    }
    const r = this.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as
      Record<string, unknown> | undefined;
    return r ? publicUser(this.rowToUser(r)) : null;
  }
  listUsers() {
    if (this.env) return this.env.map(publicUser);
    return (
      this.db.prepare("SELECT * FROM users ORDER BY id").all() as Record<string, unknown>[]
    ).map((r) => publicUser(this.rowToUser(r)));
  }
  createUser(u: NewUser) {
    if (this.env) throw new Error("users are managed through SIGNAL_USERS");
    if (this.findUser(u.username)) throw new Error("username already exists");
    if (this.intIds) {
      const r = this.db
        .prepare(
          "INSERT INTO users (id, username, display_name, role, salt, hash, created_at) VALUES (?,?,?,?,?,?,?)",
        )
        .run(
          u.id && /^\d+$/.test(u.id) ? Number(u.id) : null,
          u.username,
          u.display_name,
          u.role,
          u.salt,
          u.hash,
          now(),
        );
      return this.getUser(String(r.lastInsertRowid))!;
    }
    const id = u.id ?? newUserId();
    this.db
      .prepare(
        "INSERT INTO users (id, username, display_name, role, salt, hash, created_at) VALUES (?,?,?,?,?,?,?)",
      )
      .run(id, u.username, u.display_name, u.role, u.salt, u.hash, now());
    return this.getUser(id)!;
  }
  setActive(id: string, active: boolean) {
    if (this.env) throw new Error("users are managed through SIGNAL_USERS");
    this.db.prepare("UPDATE users SET active = ? WHERE id = ?").run(active ? 1 : 0, id);
  }
  setPassword(id: string, salt: string, hash: string) {
    if (this.env) throw new Error("users are managed through SIGNAL_USERS");
    this.db
      .prepare(
        "UPDATE users SET salt = ?, hash = ?, failures = 0, locked_until = NULL WHERE id = ?",
      )
      .run(salt, hash, id);
  }
  failureState(username: string) {
    if (this.env) return this.envFailures.failureState(username);
    const r = this.db
      .prepare("SELECT failures, locked_until FROM users WHERE username = ?")
      .get(username) as { failures: number; locked_until: string | null } | undefined;
    return { failures: r?.failures ?? 0, lockedUntil: r?.locked_until ?? null };
  }
  recordFailure(username: string, nowIso: string) {
    if (this.env || !this.findUser(username))
      return this.envFailures.recordFailure(username, nowIso);
    this.db.prepare("UPDATE users SET failures = failures + 1 WHERE username = ?").run(username);
    const s = this.failureState(username);
    if (s.failures >= LOCK_AFTER_FAILURES) {
      this.db
        .prepare("UPDATE users SET locked_until = ? WHERE username = ?")
        .run(lockUntil(nowIso), username);
    }
    return this.failureState(username);
  }
  clearFailures(username: string) {
    this.envFailures.clearFailures(username);
    if (!this.env)
      this.db
        .prepare("UPDATE users SET failures = 0, locked_until = NULL WHERE username = ?")
        .run(username);
  }
  revoke(sid: string, nowIso: string) {
    this.db
      .prepare("INSERT OR IGNORE INTO revoked_sessions (sid, revoked_at) VALUES (?, ?)")
      .run(sid, nowIso);
  }
  isRevoked(sid: string) {
    return !!this.db.prepare("SELECT 1 FROM revoked_sessions WHERE sid = ?").get(sid);
  }
  addDecision(d: NewDecision) {
    const ts = now();
    const r = this.db
      .prepare(
        `INSERT INTO decisions (ts, dataset, as_of, pid, action_shown, decision, reason, user_id, username, display_name,
         role, rule_id, engine_version, status, outreach_text) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        ts,
        d.dataset,
        d.as_of,
        d.pid,
        d.action_shown,
        d.decision,
        d.reason,
        d.user_id,
        d.username,
        d.display_name,
        d.role,
        d.rule_id,
        d.engine_version,
        d.status,
        d.outreach_text ?? null,
      );
    return this.getDecision(Number(r.lastInsertRowid))!;
  }
  getDecision(id: number) {
    return (
      (this.db.prepare("SELECT * FROM decisions WHERE id = ?").get(id) as Decision | undefined) ??
      null
    );
  }
  listDecisions(
    f: { dataset?: string; pid?: string; status?: DecisionStatus; limit?: number } = {},
  ) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (f.dataset) {
      where.push("dataset = ?");
      args.push(f.dataset);
    }
    if (f.pid) {
      where.push("pid = ?");
      args.push(f.pid);
    }
    if (f.status) {
      where.push("status = ?");
      args.push(f.status);
    }
    const sql = `SELECT * FROM decisions ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC ${f.limit ? "LIMIT ?" : ""}`;
    return this.db.prepare(sql).all(...args, ...(f.limit ? [f.limit] : [])) as Decision[];
  }
  reviewDecision(
    id: number,
    r: { status: "approved" | "rejected"; by: string; name: string; reason: string },
  ) {
    const res = this.db
      .prepare(
        "UPDATE decisions SET status = ?, reviewed_by = ?, reviewed_name = ?, reviewed_at = ?, review_reason = ? WHERE id = ? AND status = 'pending_approval'",
      )
      .run(r.status, r.by, r.name, now(), r.reason, id);
    return Number(res.changes) === 1 ? this.getDecision(id) : null;
  }
  appendAudit(e: NewAuditEvent) {
    const r = this.db
      .prepare(
        "INSERT INTO audit_events (ts, user_id, username, role, ip_hash, event, pid, details) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run(now(), e.user_id, e.username, e.role, e.ip_hash, e.event, e.pid, e.details);
    return this.db
      .prepare("SELECT * FROM audit_events WHERE id = ?")
      .get(Number(r.lastInsertRowid)) as AuditEvent;
  }
  listAudit(f: { event?: string; username?: string; limit?: number } = {}) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (f.event) {
      where.push("event = ?");
      args.push(f.event);
    }
    if (f.username) {
      where.push("username = ?");
      args.push(f.username);
    }
    const sql = `SELECT * FROM audit_events ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC ${f.limit ? "LIMIT ?" : ""}`;
    return this.db.prepare(sql).all(...args, ...(f.limit ? [f.limit] : [])) as AuditEvent[];
  }
  getSetting(key: string) {
    const r = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
      { value: string } | undefined;
    return r?.value ?? null;
  }
  putSetting(key: string, value: string) {
    this.db
      .prepare(
        "INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      )
      .run(key, value, now());
  }
  casSetting(key: string, expected: string | null, value: string) {
    if (expected === null) {
      const r = this.db
        .prepare("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?,?,?)")
        .run(key, value, now());
      return Number(r.changes) === 1;
    }
    const r = this.db
      .prepare("UPDATE settings SET value = ?, updated_at = ? WHERE key = ? AND value = ?")
      .run(value, now(), key, expected);
    return Number(r.changes) === 1;
  }
  close() {
    this.db.close();
  }
}

/** Where SQLite lives: $SIGNAL_DATA_DIR/signal.db (default data/signal.db). */
export const dbPath = () => `${process.env["SIGNAL_DATA_DIR"] ?? "data"}/signal.db`;

let store: Promise<SignalStore> | undefined;

/**
 * DATABASE_URL set -> Postgres (no silent fallback: a database that cannot be reached is an error).
 * Otherwise SIGNAL_DECISION_STORE=sqlite|memory overrides; default memory on Vercel/serverless, SQLite elsewhere.
 */
export function signalStore(): Promise<SignalStore> {
  store ??= (async () => {
    const env = envUsers(process.env["SIGNAL_USERS"]);
    if (process.env["DATABASE_URL"] && process.env["SIGNAL_DECISION_STORE"] !== "memory") {
      const { PostgresSignalStore } = await import("./store-postgres.ts");
      return PostgresSignalStore.open(process.env["DATABASE_URL"], env);
    }
    const want =
      process.env["SIGNAL_DECISION_STORE"] ?? (process.env["VERCEL"] ? "memory" : "sqlite");
    if (want === "sqlite") {
      try {
        return await SqliteSignalStore.open(dbPath(), env);
      } catch (e) {
        console.warn("SQLite unavailable; using the in-memory store (demo mode)", e);
      }
    }
    return new MemorySignalStore(env);
  })();
  // A failed start (e.g. the database was briefly unreachable) is not cached: the next request retries.
  const attempt = store;
  attempt.catch(() => {
    if (store === attempt) store = undefined;
  });
  return attempt;
}

export function setSignalStoreForTests(s?: SignalStore) {
  store = s ? Promise.resolve(s) : undefined;
}
