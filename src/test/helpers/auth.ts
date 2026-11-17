// Test helpers: an in-memory store with one user per role (passwords generated at run time,
// never written down) and a tiny cookie-jar client that calls the real route functions.
import { generatePassword, hashPassword } from "@/server/security/crypto";
import { resetRateLimitForTests } from "@/server/security/ratelimit";
import { setClockForTests } from "@/server/security/session";
import postgres from "postgres";

import { migrate, migrationsFromDisk } from "@/server/db/migrate";
import {
  MemorySignalStore,
  setSignalStoreForTests,
  SqliteSignalStore,
  type Role,
  type SignalStore,
  type UserSecret,
} from "@/server/security/store";
import { PostgresSignalStore, pgOptions } from "@/server/security/store-postgres";
import * as routes from "@/server/routes";

export const TEST_ROLES: Role[] = ["viewer", "rm", "supervisor", "admin"];
export const passwords: Record<string, string> = {};

function user(username: string, role: Role): UserSecret {
  passwords[username] ??= generatePassword();
  const { salt, hash } = hashPassword(passwords[username]!);
  return {
    id: `t:${username}`,
    username,
    display_name: `Test ${username}`,
    role,
    active: true,
    salt,
    hash,
  };
}

let cached: UserSecret[] | undefined;
/** viewer, rm, rm2, supervisor, supervisor2, admin (hashing is slow, so users are built once). */
export function testUsers(): UserSecret[] {
  cached ??= [
    user("viewer", "viewer"),
    user("rm", "rm"),
    user("rm2", "rm"),
    user("supervisor", "supervisor"),
    user("supervisor2", "supervisor"),
    user("admin", "admin"),
  ];
  return cached.map((u) => ({ ...u }));
}

/** Which store the suite runs against: SIGNAL_TEST_STORE=memory (default) | sqlite | postgres. */
export const TEST_STORE = (process.env["SIGNAL_TEST_STORE"] ?? "memory") as
  "memory" | "sqlite" | "postgres";

let pg: PostgresSignalStore | undefined;
/**
 * One Postgres schema per vitest worker (files in a worker run one after another), migrated once and
 * emptied before each test. Needs SIGNAL_TEST_DATABASE_URL, e.g. a throwaway `docker run postgres:16`.
 */
async function postgresStore(): Promise<PostgresSignalStore> {
  const url = process.env["SIGNAL_TEST_DATABASE_URL"];
  if (!url) throw new Error("SIGNAL_TEST_STORE=postgres needs SIGNAL_TEST_DATABASE_URL");
  if (!pg) {
    const schema = `signal_test_${process.env["VITEST_POOL_ID"] ?? "0"}`;
    const boot = postgres(url, { max: 1, onnotice: () => {} });
    await boot.unsafe(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await boot.end();
    const sql = postgres(url, {
      ...pgOptions(url),
      max: 5,
      connection: { search_path: schema },
    });
    await migrate(sql, await migrationsFromDisk());
    pg = new PostgresSignalStore(sql);
  }
  // Test-only reset. The audit table refuses DELETE/TRUNCATE (append-only), so the triggers are skipped
  // for this one transaction with session_replication_role, which needs a superuser test database.
  await pg.sql.begin(async (tx) => {
    await tx`SET LOCAL session_replication_role = replica`;
    await tx`TRUNCATE users, login_failures, revoked_sessions, decisions, audit_events, settings RESTART IDENTITY`;
  });
  return pg;
}

async function seeded(): Promise<SignalStore> {
  if (TEST_STORE === "memory") return new MemorySignalStore(testUsers(), "none");
  let s: SignalStore;
  if (TEST_STORE === "sqlite") {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signal-store-"));
    s = await SqliteSignalStore.open(path.join(dir, "signal.db"));
  } else s = await postgresStore();
  for (const u of testUsers()) await s.createUser(u);
  return s;
}

/** A fresh store (users editable) with one user per test role, installed as the server's store. */
export async function freshStore(): Promise<SignalStore> {
  const s = await seeded();
  setSignalStoreForTests(s);
  resetRateLimitForTests();
  setClockForTests();
  return s;
}

/** Close the shared Postgres pool (call from afterAll in files that use freshStore). */
export async function closeTestStores() {
  if (pg) await pg.close();
  pg = undefined;
}

export class Client {
  cookies = new Map<string, string>();
  constructor(public username?: string) {}
  private header() {
    return [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ");
  }
  absorb(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [kv, ...attrs] = c.split(";");
      const i = kv!.indexOf("=");
      const k = kv!.slice(0, i).trim();
      const v = decodeURIComponent(kv!.slice(i + 1).trim());
      if (attrs.some((a) => a.trim() === "Max-Age=0") || v === "") this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
    return res;
  }
  req(path: string, init: { method?: string; body?: unknown; csrf?: boolean } = {}) {
    const h = new Headers();
    if (this.cookies.size) h.set("cookie", this.header());
    if (init.body !== undefined) h.set("content-type", "application/json");
    const csrf = this.cookies.get("signal_csrf");
    if (init.csrf !== false && csrf && init.method && init.method !== "GET")
      h.set("x-csrf-token", csrf);
    return new Request(`http://local${path}`, {
      method: init.method ?? "GET",
      headers: h,
      ...(init.body !== undefined
        ? { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }
        : {}),
    });
  }
  async login(password = passwords[this.username!]!) {
    return this.absorb(
      await routes.login(
        this.req("/api/v1/auth/login", {
          method: "POST",
          body: { username: this.username, password },
        }),
      ),
    );
  }
}

export async function signedIn(username: string): Promise<Client> {
  const c = new Client(username);
  const r = await c.login();
  if (r.status !== 200) throw new Error(`login failed for ${username}: ${r.status}`);
  return c;
}
