// @vitest-environment node
// Stage B: login, sessions, CSRF, roles on every route, decisions with Sell four-eyes approval,
// the append-only audit trail and user administration. Calls the real route functions.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getTimelines, getWorklist } from "@/server/engine-data";
import { hashPassword, MIN_PASSWORD_LENGTH, sign, verifyPassword } from "@/server/security/crypto";
import { MAX_ATTEMPTS } from "@/server/security/ratelimit";
import { ABSOLUTE_MS, IDLE_MS, setClockForTests } from "@/server/security/session";
import {
  LOCK_AFTER_FAILURES,
  SqliteSignalStore,
  envUsers,
  setSignalStoreForTests,
} from "@/server/security/store";
import {
  Client,
  closeTestStores,
  freshStore,
  passwords,
  signedIn,
  testUsers,
} from "./helpers/auth";

const DS = { dataset: "demo_bank", asOf: "2026-07-31" };
const HELP = { pid: "C-00584", action_shown: "Help", decision: "approve" };
let SELL_PID = "";

beforeAll(async () => {
  const w = await getWorklist(DS.dataset, DS.asOf); // 24 MB: load once, outside the per-test timeout
  SELL_PID = w!.rows.find((r) => r.action === "Sell")!.pid;
  await getTimelines(DS.dataset);
  await getWorklist(DS.dataset, "2025-11-15"); // the demo path reads the evidence-demo date too
  testUsers();
}, 120_000);
beforeEach(async () => {
  await freshStore();
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

const decide = (c: Client, body: unknown, csrf = true) =>
  routes.createDecision(
    c.req("/api/v1/demo_bank/2026-07-31/decisions", { method: "POST", body, csrf }),
    DS,
  );
const review = (c: Client, id: number, body: unknown) =>
  routes.reviewDecision(
    c.req(`/api/v1/decisions/${id}/review`, { method: "POST", body }),
    String(id),
  );

describe("password hashing (scrypt)", () => {
  it("round-trips and rejects a wrong password", () => {
    const pw = passwords["rm"]!;
    const { salt, hash } = hashPassword(pw);
    expect(verifyPassword(pw, salt, hash)).toBe(true);
    expect(verifyPassword(pw + "x", salt, hash)).toBe(false);
    expect(hashPassword(pw).hash).not.toBe(hash); // random salt
  });
  it("SIGNAL_USERS rejects plaintext passwords and bad roles", () => {
    expect(() =>
      envUsers(
        JSON.stringify([
          { username: "a", display_name: "A", role: "rm", salt: "s", hash: "h", password: "p" },
        ]),
      ),
    ).toThrow();
    expect(() =>
      envUsers(
        JSON.stringify([{ username: "a", display_name: "A", role: "root", salt: "s", hash: "h" }]),
      ),
    ).toThrow();
    expect(
      envUsers(
        JSON.stringify([{ username: "a", display_name: "A", role: "rm", salt: "s", hash: "h" }]),
      )![0]!.role,
    ).toBe("rm");
  });
});

describe("login", () => {
  it("issues HttpOnly SameSite=Strict session and CSRF cookies; me returns the user", async () => {
    const c = new Client("rm");
    const r = await c.login();
    expect(r.status).toBe(200);
    const set = r.headers.getSetCookie();
    expect(set.find((x) => x.startsWith("signal_session="))).toMatch(/HttpOnly/);
    expect(set.find((x) => x.startsWith("signal_session="))).toMatch(/SameSite=Strict/);
    expect(set.find((x) => x.startsWith("signal_csrf="))).not.toMatch(/HttpOnly/);
    const me = await (await routes.me(c.req("/api/v1/auth/me"))).json();
    expect(me.user).toMatchObject({ username: "rm", role: "rm" });
    expect(JSON.stringify(me)).not.toMatch(/hash|salt/);
  });
  it("sets Secure over HTTPS", async () => {
    const r = await routes.login(
      new Request("https://x/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: "rm", password: passwords["rm"] }),
      }),
    );
    expect(r.headers.getSetCookie().every((x) => /Secure/.test(x))).toBe(true);
  });
  it("gives one generic error for unknown users and wrong passwords", async () => {
    const a = await new Client("nobody").login("whatever-password");
    const b = await new Client("rm").login("wrong-password-value");
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(await a.json()).toEqual(await b.json());
  });
  it(`rate-limits to ${MAX_ATTEMPTS} attempts a minute per username and IP`, async () => {
    const c = new Client("rm");
    for (let i = 0; i < MAX_ATTEMPTS; i++)
      expect((await c.login("bad-password-x")).status).toBe(401);
    expect((await c.login()).status).toBe(429); // even the right password
    expect((await new Client("viewer").login()).status).toBe(200); // other usernames unaffected
  });
  it(`locks the account for 15 minutes after ${LOCK_AFTER_FAILURES} failures`, async () => {
    const store = await freshStore();
    let t = Date.parse("2026-11-16T10:00:00Z");
    setClockForTests(() => t);
    const c = new Client("rm");
    for (let i = 0; i < LOCK_AFTER_FAILURES; i++) {
      if (i % MAX_ATTEMPTS === 0) t += 61_000; // stay under the rate limit
      expect((await c.login("bad-password-x")).status).toBe(401);
    }
    t += 61_000;
    expect((await c.login()).status).toBe(401); // locked: right password still refused
    expect(await store.listAudit({ event: "lockout" })).toHaveLength(1);
    t += 15 * 60_000;
    expect((await c.login()).status).toBe(200);
  });
  it("audits success and failure without storing passwords", async () => {
    const store = await freshStore();
    await new Client("rm").login("bad-password-x");
    await signedIn("rm");
    const ev = await store.listAudit();
    expect(ev.map((e) => e.event).sort()).toEqual(["login_failure", "login_success"]);
    expect(JSON.stringify(ev)).not.toContain("bad-password-x");
    expect(ev[0]!.ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("sessions", () => {
  it("expires after 30 minutes idle and refreshes on activity", async () => {
    let t = Date.parse("2026-11-16T10:00:00Z");
    setClockForTests(() => t);
    const c = await signedIn("viewer");
    t += IDLE_MS - 60_000;
    expect(c.absorb(await routes.me(c.req("/me"))).status).toBe(200); // refreshes the idle timer
    t += IDLE_MS - 60_000;
    expect(c.absorb(await routes.me(c.req("/me"))).status).toBe(200);
    t += IDLE_MS + 1;
    expect((await routes.me(c.req("/me"))).status).toBe(401);
  });
  it("expires 8 hours after login even when active", async () => {
    let t = Date.parse("2026-11-16T10:00:00Z");
    setClockForTests(() => t);
    const c = await signedIn("viewer");
    while (t < Date.parse("2026-11-16T10:00:00Z") + ABSOLUTE_MS - 20 * 60_000) {
      t += 20 * 60_000;
      expect(c.absorb(await routes.me(c.req("/me"))).status).toBe(200);
    }
    t += 21 * 60_000;
    expect((await routes.me(c.req("/me"))).status).toBe(401);
  });
  it("rejects a tampered or forged cookie", async () => {
    const c = await signedIn("viewer");
    const v = c.cookies.get("signal_session")!;
    c.cookies.set("signal_session", v.slice(0, -2) + (v.endsWith("A") ? "BB" : "AA"));
    expect((await routes.me(c.req("/me"))).status).toBe(401);
    const forged = JSON.parse(Buffer.from(v.split(".")[0]!, "base64url").toString());
    c.cookies.set(
      "signal_session",
      sign({ ...forged, uid: "t:supervisor" }, "not-the-server-secret-but-32-bytes-long"),
    );
    expect((await routes.me(c.req("/me"))).status).toBe(401);
  });
  it("logout revokes the session server-side", async () => {
    const c = await signedIn("rm");
    const saved = new Map(c.cookies);
    c.absorb(await routes.logout(c.req("/api/v1/auth/logout", { method: "POST" })));
    expect(c.cookies.has("signal_session")).toBe(false);
    c.cookies = saved; // replay the old cookie
    expect((await routes.me(c.req("/me"))).status).toBe(401);
  });
  it("deactivated users lose access immediately", async () => {
    const store = await freshStore();
    const c = await signedIn("rm");
    await store.setActive("t:rm", false);
    expect((await routes.me(c.req("/me"))).status).toBe(401);
  });
  it("state-changing requests need the CSRF token", async () => {
    const c = await signedIn("rm");
    expect((await decide(c, HELP, false)).status).toBe(403);
    const r = c.req("/x", { method: "POST", body: HELP, csrf: false });
    r.headers.set("x-csrf-token", "wrong");
    expect((await routes.createDecision(r, DS)).status).toBe(403);
    expect((await decide(c, HELP)).status).toBe(201);
  });
});

// ---- role matrix: every route × every role, plus unauthenticated ---------------------------------

type Call = (c: Client) => Promise<Response>;
const G = (p: string) => ({ method: "GET" as const, p });
const MATRIX: [string, Call, Record<string, number>][] = [
  [
    "GET datasets",
    (c) => routes.datasets(c.req("/api/v1/datasets")),
    { viewer: 200, rm: 200, supervisor: 200, admin: 200 },
  ],
  [
    "GET summary",
    (c) => routes.summary(c.req(G("/s").p), DS),
    { viewer: 200, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "GET capabilities",
    (c) => routes.capabilities(c.req("/capabilities"), DS),
    { viewer: 200, rm: 200, supervisor: 200, admin: 200 },
  ],
  [
    "GET audit",
    (c) => routes.audit(c.req("/a"), DS),
    { viewer: 403, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "GET evaluation",
    (c) => routes.evaluation(c.req("/e"), DS),
    { viewer: 200, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "GET worklist",
    (c) => routes.worklist(c.req("/w?size=1"), DS),
    { viewer: 403, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "GET management",
    (c) => routes.management(c.req("/m"), DS),
    { viewer: 200, rm: 403, supervisor: 200, admin: 403 },
  ],
  [
    "GET demo path",
    (c) => routes.demoPath(c.req("/d"), DS),
    { viewer: 403, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "GET intake",
    (c) => routes.intake(c.req("/i"), DS),
    { viewer: 200, rm: 200, supervisor: 200, admin: 200 },
  ],
  [
    "GET customer",
    (c) => routes.customer(c.req("/c"), { ...DS, pid: "C-00584" }),
    { viewer: 403, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "GET decisions",
    (c) => routes.listDecisions(c.req("/d"), DS),
    { viewer: 403, rm: 200, supervisor: 200, admin: 403 },
  ],
  ["POST decision", (c) => decide(c, HELP), { viewer: 403, rm: 201, supervisor: 201, admin: 403 }],
  [
    "POST review",
    (c) => review(c, 999, { decision: "approve", reason: "ok" }),
    { viewer: 403, rm: 403, supervisor: 404, admin: 403 },
  ],
  [
    "GET decisions export",
    (c) => routes.exportDecisions(c.req("/x")),
    { viewer: 403, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "GET audit log",
    (c) => routes.auditLog(c.req("/l")),
    { viewer: 403, rm: 403, supervisor: 403, admin: 200 },
  ],
  [
    "GET audit log export",
    (c) => routes.exportAuditLog(c.req("/l")),
    { viewer: 403, rm: 403, supervisor: 403, admin: 200 },
  ],
  [
    "GET users",
    (c) => routes.listUsers(c.req("/u")),
    { viewer: 403, rm: 403, supervisor: 403, admin: 200 },
  ],
  [
    "POST user",
    (c) =>
      routes.createUser(
        c.req("/u", {
          method: "POST",
          body: { username: "new.user", display_name: "N", role: "viewer" },
        }),
      ),
    { viewer: 403, rm: 403, supervisor: 403, admin: 201 },
  ],
  [
    "POST deactivate",
    (c) => routes.deactivateUser(c.req("/u", { method: "POST" }), "t:viewer"),
    { viewer: 403, rm: 403, supervisor: 403, admin: 200 },
  ],
  [
    "POST reactivate",
    (c) => routes.reactivateUser(c.req("/u", { method: "POST" }), "t:rm2"),
    { viewer: 403, rm: 403, supervisor: 403, admin: 200 },
  ],
  [
    "POST reset password",
    (c) => routes.resetPassword(c.req("/u", { method: "POST", body: {} }), "t:rm2"),
    { viewer: 403, rm: 403, supervisor: 403, admin: 200 },
  ],
  ["GET me", (c) => routes.me(c.req("/me")), { viewer: 200, rm: 200, supervisor: 200, admin: 200 }],
  [
    "GET /api/summary (alias)",
    (c) => routes.aliasSummary(c.req("/s")),
    { viewer: 200, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "GET /api/worklist (alias)",
    (c) => routes.aliasWorklist(c.req("/w?size=1")),
    { viewer: 403, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "GET /api/customer (alias)",
    (c) => routes.aliasCustomer(c.req("/c"), "C-01567"),
    { viewer: 403, rm: 200, supervisor: 200, admin: 403 },
  ],
  [
    "POST logout",
    (c) => routes.logout(c.req("/o", { method: "POST" })),
    { viewer: 200, rm: 200, supervisor: 200, admin: 200 },
  ],
];

describe("role matrix (server-side)", () => {
  for (const [name, call, expected] of MATRIX) {
    it(`${name}: unauthenticated 401`, async () => {
      expect((await call(new Client())).status).toBe(401);
    });
    for (const [role, status] of Object.entries(expected)) {
      it(`${name}: ${role} → ${status}`, async () => {
        await freshStore();
        expect((await call(await signedIn(role))).status).toBe(status);
      });
    }
  }
  it("health is public and carries no data", async () => {
    const r = await routes.health();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: "ok" });
  });
  it("every API route file goes through the guarded routes module", () => {
    const files = (readdirSync("src/routes/api", { recursive: true }) as string[])
      .filter((f) => f.endsWith(".ts"))
      .map((f) => path.join("src/routes/api", f));
    expect(files.length).toBeGreaterThanOrEqual(25);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toContain('import("@/server/routes")');
      expect(src, f).not.toMatch(/api-v1|api-auth/);
    }
  });
});

// ---- decisions ---------------------------------------------------------------------------------

describe("decisions", () => {
  it("records identity, rule and engine version from the server, not the client", async () => {
    const c = await signedIn("rm");
    const r = await decide(c, HELP);
    expect(r.status).toBe(201);
    const { decision } = await r.json();
    expect(decision).toMatchObject({
      pid: "C-00584",
      decision: "approve",
      status: "final",
      username: "rm",
      role: "rm",
      rule_id: "HELP_GAP",
      engine_version: "0.2.0",
    });
    expect((await decide(c, { ...HELP, staff_name: "Someone else" })).status).toBe(400);
    expect((await decide(c, { ...HELP, username: "supervisor" })).status).toBe(400);
  });
  it("validates input", async () => {
    const c = await signedIn("rm");
    expect((await decide(c, { ...HELP, decision: "reject" })).status).toBe(400);
    expect((await decide(c, { ...HELP, decision: "defer", reason: "   " })).status).toBe(400);
    expect(
      (await decide(c, { ...HELP, decision: "defer", reason: "Waiting for RM call" })).status,
    ).toBe(201);
    expect((await decide(c, { ...HELP, pid: "C-99999" })).status).toBe(404);
    expect((await decide(c, { ...HELP, pid: "bob" })).status).toBe(400);
    expect((await decide(c, { ...HELP, reason: "x".repeat(501) })).status).toBe(400);
    expect((await decide(c, { ...HELP, action_shown: "Sell" })).status).toBe(409);
    expect((await decide(c, { ...HELP, decision: "propose" })).status).toBe(400);
    expect((await decide(c, "not json")).status).toBe(400);
    const bad = routes.createDecision(c.req("/d", { method: "POST", body: HELP }), {
      dataset: "nope",
      asOf: "2026-07-31",
    });
    expect((await bad).status).toBe(404);
  });
  it("Sell cannot be approved directly, only proposed", async () => {
    for (const who of ["rm", "supervisor"]) {
      await freshStore();
      const c = await signedIn(who);
      expect(
        (await decide(c, { pid: SELL_PID, action_shown: "Sell", decision: "approve" })).status,
      ).toBe(403);
      const r = await decide(c, {
        pid: SELL_PID,
        action_shown: "Sell",
        decision: "propose",
        reason: "Fits product",
      });
      expect(r.status).toBe(201);
      expect((await r.json()).decision.status).toBe("pending_approval");
    }
  });
  it("four-eyes: a supervisor cannot approve their own proposal; another supervisor can", async () => {
    const store = await freshStore();
    const sup = await signedIn("supervisor");
    const { decision } = await (
      await decide(sup, { pid: SELL_PID, action_shown: "Sell", decision: "propose" })
    ).json();
    expect((await review(sup, decision.id, { decision: "approve", reason: "mine" })).status).toBe(
      403,
    );
    const sup2 = await signedIn("supervisor2");
    expect((await review(sup2, decision.id, { decision: "approve", reason: "" })).status).toBe(400); // reason required
    const ok = await review(sup2, decision.id, {
      decision: "approve",
      reason: "Checked eligibility",
    });
    expect(ok.status).toBe(200);
    expect((await ok.json()).decision).toMatchObject({
      status: "approved",
      reviewed_by: "t:supervisor2",
    });
    expect((await review(sup2, decision.id, { decision: "reject", reason: "again" })).status).toBe(
      409,
    );
    expect((await store.listAudit()).map((e) => e.event)).toEqual(
      expect.arrayContaining(["sell_proposal", "sell_approved"]),
    );
  });
  it("concurrency: two supervisors approving one Sell proposal at once give exactly one success", async () => {
    const store = await freshStore();
    const rm = await signedIn("rm");
    const [sup, sup2] = [await signedIn("supervisor"), await signedIn("supervisor2")];
    for (let round = 0; round < 3; round++) {
      const { decision } = await (
        await decide(rm, { pid: SELL_PID, action_shown: "Sell", decision: "propose" })
      ).json();
      const res = await Promise.all([
        review(sup, decision.id, { decision: "approve", reason: "first" }),
        review(sup2, decision.id, { decision: "reject", reason: "second" }),
      ]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    }
    const reviews = (await store.listAudit()).filter((e) =>
      ["sell_approved", "sell_rejected"].includes(e.event),
    );
    expect(reviews).toHaveLength(3); // the losing review leaves no audit entry claiming success
  });
  it("an RM proposal can be rejected by a supervisor, with a reason", async () => {
    const rm = await signedIn("rm");
    const { decision } = await (
      await decide(rm, { pid: SELL_PID, action_shown: "Sell", decision: "propose" })
    ).json();
    expect((await review(rm, decision.id, { decision: "approve", reason: "x" })).status).toBe(403); // role
    const sup = await signedIn("supervisor");
    const r = await review(sup, decision.id, { decision: "reject", reason: "Recent complaint" });
    expect((await r.json()).decision).toMatchObject({
      status: "rejected",
      review_reason: "Recent complaint",
    });
  });
  it("lists newest first and exports CSV with formulas neutralised", async () => {
    const c = await signedIn("rm");
    await decide(c, HELP);
    await decide(c, { ...HELP, decision: "reject", reason: "=HYPERLINK(1)" });
    const b = await (await routes.listDecisions(c.req("/d?limit=1"), DS)).json();
    expect(b.decisions).toHaveLength(1);
    expect(b.decisions[0].decision).toBe("reject");
    const csv = await (await routes.exportDecisions(c.req("/x"))).text();
    expect(csv.split("\n")[1]).toMatch(
      /^id,ts,dataset,as_of,pid,action_shown,decision,reason,status,username/,
    );
    expect(csv).toContain(`"'=HYPERLINK(1)"`);
    expect((await routes.listDecisions(c.req("/d?limit=0"), DS)).status).toBe(400);
    expect((await routes.listDecisions(c.req("/d?pid=x"), DS)).status).toBe(400);
  });
});

// ---- audit trail -------------------------------------------------------------------------------

describe("audit trail", () => {
  it("is append-only: no update or delete method, route or SQL path", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "signal-audit-"));
    try {
      const s = await SqliteSignalStore.open(path.join(dir, "signal.db"));
      s.appendAudit({
        user_id: null,
        username: "x",
        role: null,
        ip_hash: "h",
        event: "login_failure",
        pid: null,
        details: "{}",
      });
      const db = (s as unknown as { db: { exec(sql: string): void } }).db;
      expect(() => db.exec("UPDATE audit_events SET event = 'x'")).toThrow(/append-only/);
      expect(() => db.exec("DELETE FROM audit_events")).toThrow(/append-only/);
      expect(s.listAudit()).toHaveLength(1);
      const methods = Object.getOwnPropertyNames(SqliteSignalStore.prototype).join(" ");
      expect(methods).not.toMatch(/(update|delete|remove|clear)Audit/i);
      expect(
        Object.keys(routes)
          .filter((k) => /audit/i.test(k))
          .sort(),
      ).toEqual(["audit", "auditLog", "exportAuditLog"]);
      s.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("records decisions and is filterable and exportable by the IT Administrator", async () => {
    const rm = await signedIn("rm");
    await decide(rm, HELP);
    const sup = await signedIn("admin");
    expect((await routes.auditLog((await signedIn("supervisor")).req("/l"))).status).toBe(403);
    const b = await (await routes.auditLog(sup.req("/l?event=decision_created"))).json();
    expect(b.events).toHaveLength(1);
    expect(b.events[0]).toMatchObject({
      username: "rm",
      event: "decision_created",
      pid: "C-00584",
    });
    const csv = await (await routes.exportAuditLog(sup.req("/l"))).text();
    expect(csv.split("\n")[1]).toBe("id,ts,username,role,event,pid,ip_hash,details");
    expect((await routes.auditLog(sup.req("/l?event=DROP TABLE"))).status).toBe(400);
  });
});

// ---- users -------------------------------------------------------------------------------------

describe("user administration", () => {
  it("creates users with a generated password returned once, never stored in plaintext", async () => {
    const store = await freshStore();
    const a = await signedIn("admin");
    const r = await routes.createUser(
      a.req("/u", {
        method: "POST",
        body: { username: "new.rm", display_name: "New RM", role: "rm" },
      }),
    );
    const b = await r.json();
    expect(b.generated_password.length).toBeGreaterThanOrEqual(MIN_PASSWORD_LENGTH);
    expect(JSON.stringify(store.listUsers())).not.toContain(b.generated_password);
    const n = new Client("new.rm");
    expect((await n.login(b.generated_password)).status).toBe(200);
    const short = await routes.createUser(
      a.req("/u", {
        method: "POST",
        body: { username: "x.y", display_name: "X", role: "rm", password: "short" },
      }),
    );
    expect(short.status).toBe(400);
    const dup = await routes.createUser(
      a.req("/u", { method: "POST", body: { username: "new.rm", display_name: "X", role: "rm" } }),
    );
    expect(dup.status).toBe(409);
  });
  it("admins cannot deactivate themselves; SIGNAL_USERS makes users read-only", async () => {
    const a = await signedIn("admin");
    expect((await routes.deactivateUser(a.req("/u", { method: "POST" }), "t:admin")).status).toBe(
      400,
    );
    const { MemorySignalStore } = await import("@/server/security/store");
    setSignalStoreForTests(new MemorySignalStore(testUsers())); // source "env"
    const a2 = await signedIn("admin");
    expect(
      (
        await routes.createUser(
          a2.req("/u", {
            method: "POST",
            body: { username: "z.z.z", display_name: "Z", role: "rm" },
          }),
        )
      ).status,
    ).toBe(409);
  });
});

// ---- secrets hygiene ---------------------------------------------------------------------------

describe("no credentials in tracked files", () => {
  it("has no password-like literal, hash dump or session secret in the repository", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      encoding: "utf8",
    })
      .split("\n")
      .filter(
        (f) =>
          f &&
          /\.(ts|tsx|js|cjs|mjs|py|json|ya?ml|md|toml|env|sh|txt)$/.test(f) &&
          !f.includes("routeTree.gen") &&
          !f.endsWith(".lock") &&
          !f.startsWith("outputs/"),
      );
    const bad: string[] = [];
    const patterns = [
      /password["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i, // password: "literal"
      /SIGNAL_SESSION_SECRET\s*=\s*["']?[A-Za-z0-9+/_-]{20,}/, // secret value
      /"hash"\s*:\s*"[0-9a-f]{64,}"/, // stored hash dump
    ];
    for (const f of files) {
      let src: string;
      try {
        src = readFileSync(f, "utf8");
      } catch {
        continue;
      }
      for (const p of patterns) if (p.test(src)) bad.push(`${f}: ${p}`);
    }
    expect(bad).toEqual([]);
  });
});

// ---- first-run administrator setup (Stage H) ------------------------------------------------

describe("first-run admin setup", () => {
  const post = (body: unknown) =>
    new Request("http://local/api/v1/auth/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  it("logs a one-time link only when SIGNAL_BOOTSTRAP_ADMIN is set and no admin exists", async () => {
    const { bootstrapAdmin, resetBootstrapForTests } = await import("@/server/security/bootstrap");
    const { MemorySignalStore } = await import("@/server/security/store");
    resetBootstrapForTests();
    const empty = new MemorySignalStore(null, "none");
    setSignalStoreForTests(empty);
    delete process.env["SIGNAL_BOOTSTRAP_ADMIN"];
    expect(await bootstrapAdmin(empty)).toBeNull();
    process.env["SIGNAL_BOOTSTRAP_ADMIN"] = "first.admin";
    const logs: string[] = [];
    const orig = console.log;
    console.log = (m: string) => logs.push(m);
    const url = (await bootstrapAdmin(empty))!;
    console.log = orig;
    expect(logs[0]).toContain(url);
    const token = new URL(url).searchParams.get("setup")!;
    expect(token.length).toBeGreaterThanOrEqual(32);
    const pw = passwords["rm"]!;
    expect(
      (await routes.setup(post({ token: token + "x", password: pw, display_name: "A" }))).status,
    ).toBe(403);
    expect((await routes.setup(post({ token, password: "short", display_name: "A" }))).status).toBe(
      400,
    );
    const ok = await routes.setup(post({ token, password: pw, display_name: "First Admin" }));
    expect(ok.status).toBe(201);
    expect((await ok.json()).user).toMatchObject({ username: "first.admin", role: "admin" });
    expect((await routes.setup(post({ token, password: pw, display_name: "Again" }))).status).toBe(
      403,
    ); // single use
    expect((await new Client("first.admin").login(pw)).status).toBe(200);
    expect(await bootstrapAdmin(empty)).toBeNull(); // an admin exists now
    expect(JSON.stringify(empty.listAudit())).not.toContain(token);
    delete process.env["SIGNAL_BOOTSTRAP_ADMIN"];
  });
  it("never runs with SIGNAL_USERS (read-only users)", async () => {
    const { bootstrapAdmin } = await import("@/server/security/store").then(
      () => import("@/server/security/bootstrap"),
    );
    process.env["SIGNAL_BOOTSTRAP_ADMIN"] = "first.admin";
    const { MemorySignalStore } = await import("@/server/security/store");
    expect(
      await bootstrapAdmin(new MemorySignalStore(testUsers().filter((u) => u.role !== "admin"))),
    ).toBeNull();
    delete process.env["SIGNAL_BOOTSTRAP_ADMIN"];
  });
});
