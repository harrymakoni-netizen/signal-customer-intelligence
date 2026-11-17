// Postgres storage adapter (postgres.js: pure JavaScript, no native modules). Same contract as the SQLite
// and memory stores. Application data only: users (scrypt hashes), sessions/revocations, decisions and Sell
// proposals, the append-only audit trail (enforced by database triggers) and small JSON settings (capacities,
// pilots, config proposals, upload metadata). No raw transactions or customer features: engine outputs stay
// as files. TLS is required in production; the pool is small (serverless: 5 connections per instance).
import postgres from "postgres";

import { migrate, migrationsFromDisk, type Migration } from "../db/migrate.ts";
import {
  LOCK_AFTER_FAILURES,
  LOCK_MINUTES,
  newUserId,
  type AuditEvent,
  type Decision,
  type DecisionStatus,
  type NewAuditEvent,
  type NewDecision,
  type NewUser,
  type Role,
  type SignalStore,
  type User,
  type UserSecret,
} from "./store.ts";

const now = () => new Date().toISOString();
const pub = (u: UserSecret | User): User => ({
  id: u.id,
  username: u.username,
  display_name: u.display_name,
  role: u.role,
  active: u.active,
});

/** Connection options: TLS required in production (or when the URL asks for it); pool sized per platform. */
export function pgOptions(url: string): postgres.Options<Record<string, never>> {
  // SIGNAL_DB_SSL overrides: require (default in production) | verify-full | prefer | disable (not in production)
  const prod = process.env["NODE_ENV"] === "production";
  const mode =
    process.env["SIGNAL_DB_SSL"]?.trim() ||
    (/sslmode=(require|verify-full|verify-ca)/.test(url) || prod ? "require" : "disable");
  if (!["require", "verify-full", "prefer", "disable"].includes(mode))
    throw new Error("SIGNAL_DB_SSL must be require, verify-full, prefer or disable");
  if (prod && mode === "disable")
    throw new Error("TLS is required for Postgres in production (SIGNAL_DB_SSL=disable refused)");
  const max = Number(process.env["SIGNAL_DB_POOL_MAX"] ?? (process.env["VERCEL"] ? 5 : 10));
  return {
    ssl: mode === "disable" ? false : (mode as "require" | "verify-full" | "prefer"),
    max,
    idle_timeout: 20,
    connect_timeout: 10,
    max_lifetime: 60 * 30,
    onnotice: () => {},
    prepare: true,
  };
}

const toDecision = (r: Record<string, unknown>): Decision => ({
  ...(r as unknown as Decision),
  id: Number(r["id"]),
});
const toAudit = (r: Record<string, unknown>): AuditEvent => ({
  ...(r as unknown as AuditEvent),
  id: Number(r["id"]),
});
const toUser = (r: Record<string, unknown>): UserSecret => ({
  id: r["id"] as string,
  username: r["username"] as string,
  display_name: r["display_name"] as string,
  role: r["role"] as Role,
  active: r["active"] as boolean,
  salt: r["salt"] as string,
  hash: r["hash"] as string,
});

export class PostgresSignalStore implements SignalStore {
  readonly mode = "postgres" as const;
  readonly usersSource: "postgres" | "env";
  readonly sql: postgres.Sql;
  private env: UserSecret[] | null;

  constructor(sql: postgres.Sql, env: UserSecret[] | null = null) {
    this.sql = sql;
    this.env = env;
    this.usersSource = env ? "env" : "postgres";
  }

  /** Connect and apply pending migrations (under an advisory lock). */
  static async open(
    url: string,
    env: UserSecret[] | null = null,
    migrations?: Migration[],
  ): Promise<PostgresSignalStore> {
    const sql = postgres(url, pgOptions(url));
    let ms = migrations;
    if (!ms) {
      try {
        ms = (await import("../db/migrations-bundled.ts")).bundledMigrations();
      } catch {
        ms = await migrationsFromDisk();
      }
      if (!ms.length) ms = await migrationsFromDisk();
    }
    try {
      await migrate(sql, ms);
    } catch (e) {
      await sql.end({ timeout: 1 }); // do not leave a pool behind when start-up fails
      throw e;
    }
    return new PostgresSignalStore(sql, env);
  }

  async findUser(username: string) {
    if (this.env) return this.env.find((u) => u.username === username) ?? null;
    const [r] = await this.sql`SELECT * FROM users WHERE username = ${username}`;
    return r ? toUser(r) : null;
  }
  async getUser(id: string) {
    if (this.env) {
      const u = this.env.find((x) => x.id === id);
      return u ? pub(u) : null;
    }
    const [r] = await this.sql`SELECT * FROM users WHERE id = ${id}`;
    return r ? pub(toUser(r)) : null;
  }
  async listUsers() {
    if (this.env) return this.env.map(pub);
    return (await this.sql`SELECT * FROM users ORDER BY created_at, id`).map((r) => pub(toUser(r)));
  }
  async createUser(u: NewUser) {
    if (this.env) throw new Error("users are managed through SIGNAL_USERS");
    const id = u.id ?? newUserId();
    const rows = await this.sql`
      INSERT INTO users (id, username, display_name, role, salt, hash, created_at)
      VALUES (${id}, ${u.username}, ${u.display_name}, ${u.role}, ${u.salt}, ${u.hash}, ${now()})
      ON CONFLICT (username) DO NOTHING RETURNING *`;
    if (!rows.length) throw new Error("username already exists");
    return pub(toUser(rows[0]!));
  }
  async setActive(id: string, active: boolean) {
    if (this.env) throw new Error("users are managed through SIGNAL_USERS");
    await this.sql`UPDATE users SET active = ${active} WHERE id = ${id}`;
  }
  async setPassword(id: string, salt: string, hash: string) {
    if (this.env) throw new Error("users are managed through SIGNAL_USERS");
    const [u] = await this
      .sql`UPDATE users SET salt = ${salt}, hash = ${hash} WHERE id = ${id} RETURNING username`;
    if (u) await this.clearFailures(u["username"] as string);
  }
  async failureState(username: string) {
    const [r] = await this
      .sql`SELECT failures, locked_until FROM login_failures WHERE username = ${username}`;
    return {
      failures: (r?.["failures"] as number) ?? 0,
      lockedUntil: (r?.["locked_until"] as string | null) ?? null,
    };
  }
  async recordFailure(username: string, nowIso: string) {
    const lock = new Date(Date.parse(nowIso) + LOCK_MINUTES * 60_000).toISOString();
    const [r] = await this.sql`
      INSERT INTO login_failures (username, failures, locked_until) VALUES (${username}, 1, NULL)
      ON CONFLICT (username) DO UPDATE SET failures = login_failures.failures + 1,
        locked_until = CASE WHEN login_failures.failures + 1 >= ${LOCK_AFTER_FAILURES} THEN ${lock} ELSE login_failures.locked_until END
      RETURNING failures, locked_until`;
    return {
      failures: r!["failures"] as number,
      lockedUntil: (r!["locked_until"] as string | null) ?? null,
    };
  }
  async clearFailures(username: string) {
    await this.sql`DELETE FROM login_failures WHERE username = ${username}`;
  }
  async revoke(sid: string, nowIso: string) {
    await this
      .sql`INSERT INTO revoked_sessions (sid, revoked_at) VALUES (${sid}, ${nowIso}) ON CONFLICT DO NOTHING`;
  }
  async isRevoked(sid: string) {
    return (await this.sql`SELECT 1 FROM revoked_sessions WHERE sid = ${sid}`).length > 0;
  }
  async addDecision(d: NewDecision) {
    const [r] = await this.sql`
      INSERT INTO decisions (ts, dataset, as_of, pid, action_shown, decision, reason, user_id, username, display_name,
                             role, rule_id, engine_version, status, outreach_text)
      VALUES (${now()}, ${d.dataset}, ${d.as_of}, ${d.pid}, ${d.action_shown}, ${d.decision}, ${d.reason}, ${d.user_id},
              ${d.username}, ${d.display_name}, ${d.role}, ${d.rule_id}, ${d.engine_version}, ${d.status},
              ${d.outreach_text ?? null})
      RETURNING *`;
    return toDecision(r!);
  }
  async getDecision(id: number) {
    const [r] = await this.sql`SELECT * FROM decisions WHERE id = ${id}`;
    return r ? toDecision(r) : null;
  }
  async listDecisions(
    f: {
      dataset?: string | undefined;
      pid?: string | undefined;
      status?: DecisionStatus | undefined;
      limit?: number | undefined;
    } = {},
  ) {
    const s = this.sql;
    const rows = await s`
      SELECT * FROM decisions WHERE TRUE
        ${f.dataset ? s`AND dataset = ${f.dataset}` : s``}
        ${f.pid ? s`AND pid = ${f.pid}` : s``}
        ${f.status ? s`AND status = ${f.status}` : s``}
      ORDER BY id DESC ${f.limit ? s`LIMIT ${f.limit}` : s``}`;
    return rows.map(toDecision);
  }
  async reviewDecision(
    id: number,
    r: { status: "approved" | "rejected"; by: string; name: string; reason: string },
  ) {
    // atomic: of two simultaneous reviews, only one finds the row still pending
    const [row] = await this.sql`
      UPDATE decisions SET status = ${r.status}, reviewed_by = ${r.by}, reviewed_name = ${r.name},
             reviewed_at = ${now()}, review_reason = ${r.reason}
      WHERE id = ${id} AND status = 'pending_approval' RETURNING *`;
    return row ? toDecision(row) : null;
  }
  async appendAudit(e: NewAuditEvent) {
    const [r] = await this.sql`
      INSERT INTO audit_events (ts, user_id, username, role, ip_hash, event, pid, details)
      VALUES (${now()}, ${e.user_id}, ${e.username}, ${e.role}, ${e.ip_hash}, ${e.event}, ${e.pid}, ${e.details})
      RETURNING *`;
    return toAudit(r!);
  }
  async listAudit(
    f: {
      event?: string | undefined;
      username?: string | undefined;
      limit?: number | undefined;
    } = {},
  ) {
    const s = this.sql;
    const rows = await s`
      SELECT * FROM audit_events WHERE TRUE
        ${f.event ? s`AND event = ${f.event}` : s``}
        ${f.username ? s`AND username = ${f.username}` : s``}
      ORDER BY id DESC ${f.limit ? s`LIMIT ${f.limit}` : s``}`;
    return rows.map(toAudit);
  }
  async getSetting(key: string) {
    const [r] = await this.sql`SELECT value FROM settings WHERE key = ${key}`;
    return (r?.["value"] as string | undefined) ?? null;
  }
  async putSetting(key: string, value: string) {
    await this.sql`
      INSERT INTO settings (key, value, updated_at) VALUES (${key}, ${value}, ${now()})
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;
  }
  async casSetting(key: string, expected: string | null, value: string) {
    const rows =
      expected === null
        ? await this
            .sql`INSERT INTO settings (key, value, updated_at) VALUES (${key}, ${value}, ${now()})
                         ON CONFLICT (key) DO NOTHING RETURNING key`
        : await this.sql`UPDATE settings SET value = ${value}, updated_at = ${now()}
                         WHERE key = ${key} AND value = ${expected} RETURNING key`;
    return rows.length === 1;
  }
  async close() {
    await this.sql.end({ timeout: 5 });
  }
}
