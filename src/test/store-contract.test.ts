// One storage contract for every adapter: memory, SQLite and Postgres. Postgres runs when
// SIGNAL_TEST_DATABASE_URL points at a throwaway database (e.g. `docker run postgres:16`, see docs/DEPLOY.md);
// without it the Postgres block is skipped and says so.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

import { migrate, migrationsFromDisk } from "@/server/db/migrate";
import {
  LOCK_AFTER_FAILURES,
  MemorySignalStore,
  SqliteSignalStore,
  type NewDecision,
  type SignalStore,
} from "@/server/security/store";
import { PostgresSignalStore } from "@/server/security/store-postgres";

const PG_URL = process.env["SIGNAL_TEST_DATABASE_URL"];
const tmp = mkdtempSync(path.join(tmpdir(), "signal-contract-"));
const pools: postgres.Sql[] = [];
afterAll(async () => {
  for (const p of pools) await p.end();
  rmSync(tmp, { recursive: true, force: true });
});

/** A Postgres connection on its own fresh schema (dropped first), so each test starts empty. */
async function pgSchema(name: string, max = 5) {
  const boot = postgres(PG_URL!, { max: 1, onnotice: () => {} });
  await boot.unsafe(`DROP SCHEMA IF EXISTS ${name} CASCADE; CREATE SCHEMA ${name}`);
  await boot.end();
  const sql = postgres(PG_URL!, { max, onnotice: () => {}, connection: { search_path: name } });
  pools.push(sql);
  return sql;
}

let n = 0;
type Factory = () => Promise<SignalStore>;
const factories: [string, Factory][] = [
  ["memory", async () => new MemorySignalStore(null, "none")],
  ["sqlite", async () => SqliteSignalStore.open(path.join(tmp, `s${++n}.db`))],
];
if (PG_URL)
  factories.push([
    "postgres",
    async () => {
      const sql = await pgSchema(`signal_contract_${process.pid}_${++n}`);
      await migrate(sql, await migrationsFromDisk());
      return new PostgresSignalStore(sql);
    },
  ]);

const decision = (over: Partial<NewDecision> = {}): NewDecision => ({
  dataset: "ds",
  as_of: "2026-08-01",
  pid: "C-00001",
  action_shown: "Sell",
  decision: "propose",
  reason: "fits the product gap",
  user_id: "u-rm",
  username: "rm",
  display_name: "RM",
  role: "rm",
  rule_id: "SELL_GAP",
  engine_version: "test",
  status: "pending_approval",
  ...over,
});
const user = (username: string, id?: string) => ({
  username,
  display_name: username.toUpperCase(),
  role: "supervisor" as const,
  salt: "c2FsdA",
  hash: "aGFzaA",
  id,
});

describe.each(factories)("storage contract: %s", (_name, open) => {
  it("users: create, find, list, deactivate, reset password; usernames are unique", async () => {
    const s = await open();
    const a = await s.createUser(user("sup.a", "t:sup.a"));
    expect(a).toMatchObject({ id: "t:sup.a", username: "sup.a", active: true });
    const b = await s.createUser(user("sup.b"));
    expect(typeof b.id).toBe("string");
    await expect(Promise.resolve().then(() => s.createUser(user("sup.a")))).rejects.toThrow();
    expect((await s.findUser("sup.a"))?.hash).toBe("aGFzaA");
    expect(await s.getUser("t:sup.a")).not.toHaveProperty("hash");
    expect((await s.listUsers()).map((u) => u.username).sort()).toEqual(["sup.a", "sup.b"]);
    await s.setActive("t:sup.a", false);
    expect((await s.getUser("t:sup.a"))?.active).toBe(false);
    await s.recordFailure("sup.a", new Date().toISOString());
    await s.setPassword("t:sup.a", "bmV3", "bmV3aGFzaA");
    expect((await s.findUser("sup.a"))?.hash).toBe("bmV3aGFzaA");
    expect((await s.failureState("sup.a")).failures).toBe(0); // a reset clears the counter
    expect(await s.findUser("nobody")).toBeNull();
    await s.close();
  });

  it("login failures lock the account after the limit; revocations stick", async () => {
    const s = await open();
    const t = new Date().toISOString();
    let st = { failures: 0, lockedUntil: null as string | null };
    for (let i = 0; i < LOCK_AFTER_FAILURES; i++) st = await s.recordFailure("x.user", t);
    expect(st.failures).toBe(LOCK_AFTER_FAILURES);
    expect(st.lockedUntil).not.toBeNull();
    await s.clearFailures("x.user");
    expect(await s.failureState("x.user")).toEqual({ failures: 0, lockedUntil: null });
    expect(await s.isRevoked("sid1")).toBe(false);
    await s.revoke("sid1", t);
    await s.revoke("sid1", t); // idempotent
    expect(await s.isRevoked("sid1")).toBe(true);
    await s.close();
  });

  it("decisions: add, filter, review exactly once", async () => {
    const s = await open();
    const d1 = await s.addDecision(decision());
    const d2 = await s.addDecision(
      decision({ pid: "C-00002", decision: "approve", status: "final" }),
    );
    expect(typeof d1.id).toBe("number");
    expect(d2.id).toBeGreaterThan(d1.id);
    expect((await s.listDecisions({ dataset: "ds" })).map((d) => d.id)).toEqual([d2.id, d1.id]);
    expect(await s.listDecisions({ pid: "C-00002" })).toHaveLength(1);
    expect(await s.listDecisions({ status: "pending_approval" })).toHaveLength(1);
    expect(await s.listDecisions({ dataset: "other" })).toHaveLength(0);
    const r = await s.reviewDecision(d1.id, {
      status: "approved",
      by: "u-sup",
      name: "Sup",
      reason: "ok",
    });
    expect(r).toMatchObject({ status: "approved", reviewed_by: "u-sup", review_reason: "ok" });
    expect(
      await s.reviewDecision(d1.id, { status: "rejected", by: "u-sup2", name: "S2", reason: "no" }),
    ).toBeNull(); // already reviewed
    expect(
      await s.reviewDecision(d2.id, { status: "approved", by: "u", name: "U", reason: "x" }),
    ).toBeNull(); // final decisions are not reviewable
    expect((await s.getDecision(d1.id))?.status).toBe("approved");
    expect(await s.getDecision(999_999)).toBeNull();
    await s.close();
  });

  it("concurrency: two simultaneous reviews of one Sell proposal, exactly one wins", async () => {
    const s = await open();
    for (let round = 0; round < 5; round++) {
      const d = await s.addDecision(decision());
      const results = await Promise.all(
        ["a", "b"].map((who) =>
          Promise.resolve(
            s.reviewDecision(d.id, { status: "approved", by: who, name: who, reason: "ok" }),
          ),
        ),
      );
      expect(results.filter((r) => r !== null)).toHaveLength(1);
    }
    await s.close();
  });

  it("audit trail: append and filter, newest first", async () => {
    const s = await open();
    const base = { user_id: null, username: "cli", role: null, ip_hash: "h", pid: null };
    await s.appendAudit({ ...base, event: "login_success", details: "{}" });
    await s.appendAudit({ ...base, event: "sell_proposal", pid: "C-00001", details: '{"a":1}' });
    const all = await s.listAudit();
    expect(all.map((e) => e.event)).toEqual(["sell_proposal", "login_success"]);
    expect(await s.listAudit({ event: "login_success" })).toHaveLength(1);
    expect(await s.listAudit({ limit: 1 })).toHaveLength(1);
    await s.close();
  });

  it("settings: put/get and compare-and-set; of ten simultaneous writers exactly one wins", async () => {
    const s = await open();
    expect(await s.getSetting("k")).toBeNull();
    expect(await s.casSetting("k", "wrong", "v0")).toBe(false);
    expect(await s.casSetting("k", null, "v1")).toBe(true);
    expect(await s.casSetting("k", null, "v2")).toBe(false);
    expect(await s.casSetting("k", "v1", "v2")).toBe(true);
    await s.putSetting("k", "v3");
    expect(await s.getSetting("k")).toBe("v3");
    const wins = await Promise.all(
      Array.from({ length: 10 }, (_, i) => Promise.resolve(s.casSetting("k", "v3", `w${i}`))),
    );
    expect(wins.filter(Boolean)).toHaveLength(1);
    await s.close();
  });
});

describe.skipIf(!PG_URL)("Postgres: database-level guarantees", () => {
  it("the audit table rejects UPDATE, DELETE and TRUNCATE", async () => {
    const sql = await pgSchema(`signal_audit_${process.pid}`);
    await migrate(sql, await migrationsFromDisk());
    const s = new PostgresSignalStore(sql);
    await s.appendAudit({
      user_id: null,
      username: "cli",
      role: null,
      ip_hash: "h",
      event: "x",
      pid: null,
      details: "{}",
    });
    await expect(sql`UPDATE audit_events SET event = 'changed'`).rejects.toThrow(/append-only/);
    await expect(sql`DELETE FROM audit_events`).rejects.toThrow(/append-only/);
    await expect(sql`TRUNCATE audit_events`).rejects.toThrow(/append-only/);
    expect((await s.listAudit())[0]?.event).toBe("x");
  });

  it("customer ids must be pseudonyms (C-xxxxx) in decisions and the audit trail", async () => {
    const sql = await pgSchema(`signal_pid_${process.pid}`);
    await migrate(sql, await migrationsFromDisk());
    const s = new PostgresSignalStore(sql);
    await expect(s.addDecision(decision({ pid: "263771234567" }))).rejects.toThrow();
    await expect(
      s.appendAudit({
        user_id: null,
        username: "x",
        role: null,
        ip_hash: null,
        event: "x",
        pid: "Jane Doe",
        details: "{}",
      }),
    ).rejects.toThrow();
  });

  it("npm run db:copy-sqlite-to-postgres copies everything once and is idempotent", async () => {
    const { execFileSync } = await import("node:child_process");
    const file = path.join(tmp, "copy.db");
    const lite = await SqliteSignalStore.open(file);
    const u = await lite.createUser(user("copy.sup"));
    const d = await lite.addDecision(decision({ user_id: u.id }));
    await lite.reviewDecision(d.id, { status: "approved", by: "x", name: "X", reason: "ok" });
    for (const event of ["a", "b", "c"])
      await lite.appendAudit({
        user_id: u.id,
        username: "copy.sup",
        role: "supervisor",
        ip_hash: "h",
        event,
        pid: null,
        details: "{}",
      });
    await lite.putSetting("pilots:ds", "[]");
    await lite.revoke("sid-x", new Date().toISOString());
    await lite.close();

    const db = `signal_copy_${process.pid}`;
    const boot = postgres(PG_URL!, { max: 1, onnotice: () => {} });
    await boot.unsafe(`DROP DATABASE IF EXISTS ${db}`);
    await boot.unsafe(`CREATE DATABASE ${db}`);
    const url = new URL(PG_URL!);
    url.pathname = `/${db}`;
    const run = () =>
      execFileSync(
        process.execPath,
        [
          "--experimental-strip-types",
          "--no-warnings",
          "scripts/db.ts",
          "copy-sqlite-to-postgres",
        ].concat(["--from", file]),
        {
          env: { ...process.env, DATABASE_URL: url.toString(), NODE_ENV: "test" },
          encoding: "utf8",
        },
      );
    try {
      expect(run()).toContain("decisions: 1 in SQLite, 1 copied, 0 already present");
      expect(run()).toContain("audit_events: 3 in SQLite, 0 copied, 3 already present");
      const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
      const s = new PostgresSignalStore(sql);
      expect((await s.findUser("copy.sup"))?.id).toBe(u.id);
      expect((await s.getDecision(d.id))?.status).toBe("approved");
      expect((await s.listAudit()).map((e) => e.event)).toEqual(["c", "b", "a"]);
      expect(await s.isRevoked("sid-x")).toBe(true);
      // new rows continue after the copied ids
      const next = await s.addDecision(decision());
      expect(next.id).toBeGreaterThan(d.id);
      await s.close();
    } finally {
      await boot.unsafe(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
      await boot.end();
    }
  }, 60_000); // spawns the copy script twice

  it("migrations are idempotent and safe when several instances start together", async () => {
    const ms = await migrationsFromDisk();
    expect(ms.map((m) => m.version)).toEqual([...ms.map((m) => m.version)].sort());
    const name = `signal_migrate_${process.pid}`;
    const sql = await pgSchema(name, 10);
    // three instances starting at once: the advisory lock lets exactly one apply each migration
    const runs = await Promise.all([migrate(sql, ms), migrate(sql, ms), migrate(sql, ms)]);
    expect(runs.flat().sort()).toEqual(ms.map((m) => m.version).sort());
    expect(await migrate(sql, ms)).toEqual([]); // running again does nothing
    const rows = await sql`SELECT version FROM schema_migrations ORDER BY version`;
    expect(rows.map((r) => r["version"])).toEqual(ms.map((m) => m.version));
    // re-applying the SQL itself is also harmless (IF NOT EXISTS / OR REPLACE throughout)
    for (const m of ms) await sql.unsafe(m.sql);
  });
});
