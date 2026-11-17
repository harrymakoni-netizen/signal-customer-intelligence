// SIGNAL's server state: users, decisions, the append-only audit trail, revoked sessions and
// login-failure counters. SQLite (node:sqlite) at $SIGNAL_DATA_DIR/signal.db locally; in memory on
// serverless (with a visible demo-mode banner). No cloud database.
//
// Users come from SQLite locally, or read-only from the SIGNAL_USERS env var
// (JSON array of {username, display_name, role, salt, hash}) — never plaintext passwords.
// The audit table has an INSERT path only: there is no update or delete method or route.

export const ROLES = ["viewer", "rm", "supervisor", "admin"] as const;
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
}
export type NewDecision = Omit<
  Decision,
  "id" | "ts" | "status" | "reviewed_by" | "reviewed_name" | "reviewed_at" | "review_reason"
> & { status: DecisionStatus };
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

export interface SignalStore {
  readonly mode: "sqlite" | "memory";
  readonly usersSource: "sqlite" | "env" | "none";
  findUser(username: string): UserSecret | null;
  getUser(id: string): User | null;
  listUsers(): User[];
  createUser(u: {
    username: string;
    display_name: string;
    role: Role;
    salt: string;
    hash: string;
  }): User;
  setActive(id: string, active: boolean): void;
  setPassword(id: string, salt: string, hash: string): void;
  /** Consecutive failures and lock state per username. */
  failureState(username: string): { failures: number; lockedUntil: string | null };
  recordFailure(username: string, nowIso: string): { failures: number; lockedUntil: string | null };
  clearFailures(username: string): void;
  revoke(sid: string, nowIso: string): void;
  isRevoked(sid: string): boolean;
  addDecision(d: NewDecision): Decision;
  getDecision(id: number): Decision | null;
  listDecisions(f?: {
    dataset?: string | undefined;
    pid?: string | undefined;
    status?: DecisionStatus | undefined;
    limit?: number | undefined;
  }): Decision[];
  reviewDecision(
    id: number,
    r: { status: "approved" | "rejected"; by: string; name: string; reason: string },
  ): Decision;
  appendAudit(e: NewAuditEvent): AuditEvent;
  listAudit(f?: {
    event?: string | undefined;
    username?: string | undefined;
    limit?: number | undefined;
  }): AuditEvent[];
  /** Small JSON settings (J1 capacities, J4 config proposals, J2 pilots); every change is audited by the caller. */
  getSetting(key: string): string | null;
  putSetting(key: string, value: string): void;
  close(): void;
}

const now = () => new Date().toISOString();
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
  createUser(u: {
    username: string;
    display_name: string;
    role: Role;
    salt: string;
    hash: string;
  }) {
    if (this.usersSource === "env") throw new Error("users are managed through SIGNAL_USERS");
    if (this.findUser(u.username)) throw new Error("username already exists");
    const row: UserSecret = { ...u, id: `mem:${this.users.length + 1}`, active: true };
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
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer','rm','supervisor','admin')), salt TEXT NOT NULL, hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, failures INTEGER NOT NULL DEFAULT 0, locked_until TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, dataset TEXT NOT NULL, as_of TEXT NOT NULL,
  pid TEXT NOT NULL, action_shown TEXT NOT NULL, decision TEXT NOT NULL, reason TEXT NOT NULL,
  user_id TEXT NOT NULL, username TEXT NOT NULL, display_name TEXT NOT NULL, role TEXT NOT NULL,
  rule_id TEXT NOT NULL, engine_version TEXT NOT NULL, status TEXT NOT NULL,
  reviewed_by TEXT, reviewed_name TEXT, reviewed_at TEXT, review_reason TEXT);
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
  constructor(db: Db, env: UserSecret[] | null = null) {
    this.db = db;
    db.exec(SCHEMA);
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
    const r = this.db.prepare("SELECT * FROM users WHERE id = ?").get(Number(id)) as
      Record<string, unknown> | undefined;
    return r ? publicUser(this.rowToUser(r)) : null;
  }
  listUsers() {
    if (this.env) return this.env.map(publicUser);
    return (
      this.db.prepare("SELECT * FROM users ORDER BY id").all() as Record<string, unknown>[]
    ).map((r) => publicUser(this.rowToUser(r)));
  }
  createUser(u: {
    username: string;
    display_name: string;
    role: Role;
    salt: string;
    hash: string;
  }) {
    if (this.env) throw new Error("users are managed through SIGNAL_USERS");
    if (this.findUser(u.username)) throw new Error("username already exists");
    const r = this.db
      .prepare(
        "INSERT INTO users (username, display_name, role, salt, hash, created_at) VALUES (?,?,?,?,?,?)",
      )
      .run(u.username, u.display_name, u.role, u.salt, u.hash, now());
    return this.getUser(String(r.lastInsertRowid))!;
  }
  setActive(id: string, active: boolean) {
    if (this.env) throw new Error("users are managed through SIGNAL_USERS");
    this.db.prepare("UPDATE users SET active = ? WHERE id = ?").run(active ? 1 : 0, Number(id));
  }
  setPassword(id: string, salt: string, hash: string) {
    if (this.env) throw new Error("users are managed through SIGNAL_USERS");
    this.db
      .prepare(
        "UPDATE users SET salt = ?, hash = ?, failures = 0, locked_until = NULL WHERE id = ?",
      )
      .run(salt, hash, Number(id));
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
         role, rule_id, engine_version, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
    this.db
      .prepare(
        "UPDATE decisions SET status = ?, reviewed_by = ?, reviewed_name = ?, reviewed_at = ?, review_reason = ? WHERE id = ? AND status = 'pending_approval'",
      )
      .run(r.status, r.by, r.name, now(), r.reason, id);
    return this.getDecision(id)!;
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
  close() {
    this.db.close();
  }
}

/** Where SQLite lives: $SIGNAL_DATA_DIR/signal.db (default data/signal.db). */
export const dbPath = () => `${process.env["SIGNAL_DATA_DIR"] ?? "data"}/signal.db`;

let store: Promise<SignalStore> | undefined;

/** SIGNAL_DECISION_STORE=sqlite|memory overrides; default: memory on Vercel/serverless, SQLite elsewhere. */
export function signalStore(): Promise<SignalStore> {
  store ??= (async () => {
    const env = envUsers(process.env["SIGNAL_USERS"]);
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
  return store;
}

export function setSignalStoreForTests(s?: SignalStore) {
  store = s ? Promise.resolve(s) : undefined;
}
