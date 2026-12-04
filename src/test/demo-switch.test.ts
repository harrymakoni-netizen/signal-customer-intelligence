// @vitest-environment node
// Demo role switch: off by default; only demo accounts; a real session for the target account, so role checks
// and portfolios still apply; the old session stops working; every switch is audited.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { generatePassword, hashPassword } from "@/server/security/crypto";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests, type SignalStore } from "@/server/security/store";
import { closeTestStores, freshStore, passwords, signedIn, testUsers } from "./helpers/auth";

const SAMPLE = { dataset: "demo_bank", asOf: "2026-07-31" };
let store: SignalStore;
beforeAll(() => {
  testUsers();
});
beforeEach(async () => {
  store = await freshStore();
  for (const [u, role] of [
    ["rm.demo", "rm"],
    ["supervisor.demo", "supervisor"],
    ["viewer.demo", "viewer"],
    ["it.demo", "admin"],
  ] as const) {
    passwords[u] ??= generatePassword();
    const { salt, hash } = hashPassword(passwords[u]!);
    await store.createUser({
      id: `t:${u}`,
      username: u,
      display_name: `Demo ${role}`,
      role,
      salt,
      hash,
    });
  }
});
afterEach(() => {
  delete process.env["SIGNAL_DEMO_SWITCH"];
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

describe("demo role switch", () => {
  it("is off by default and hidden from me", async () => {
    const c = await signedIn("viewer.demo");
    const me = await (await routes.me(c.req("/me"))).json();
    expect(me.demo_switch).toBeNull();
    const r = await routes.switchRole(c.req("/s", { method: "POST", body: { role: "rm" } }));
    expect(r.status).toBe(404);
  });

  it("switches a demo account to another role with a real session; the old session ends", async () => {
    process.env["SIGNAL_DEMO_SWITCH"] = "true";
    const c = await signedIn("viewer.demo");
    const me = await (await routes.me(c.req("/me"))).json();
    expect(me.demo_switch).toEqual(["rm", "viewer", "supervisor", "admin", "executive"]); // created if missing, in display order
    const r = await routes.switchRole(c.req("/s", { method: "POST", body: { role: "admin" } }));
    expect(r.status).toBe(200);
    expect((await r.json()).user.username).toBe("it.demo");
    // the old Marketing Head session is revoked
    const old = c.req("/me");
    // the new session is the IT Administrator: still refused customer data
    expect((await routes.me(old)).status).toBe(401);
    c.absorb(r);
    const req = (path: string) => c.req(path);
    const me2 = await (await routes.me(req("/me"))).json();
    expect(me2.user.role).toBe("admin");
    expect((await routes.worklist(req("/w"), SAMPLE)).status).toBe(403);
    const ev = await store.listAudit({ event: "demo_role_switch" });
    expect(ev).toHaveLength(1);
  });

  it("is refused for accounts that are not demo accounts", async () => {
    process.env["SIGNAL_DEMO_SWITCH"] = "true";
    const c = await signedIn("supervisor");
    expect((await (await routes.me(c.req("/me"))).json()).demo_switch).toBeNull();
    const r = await routes.switchRole(c.req("/s", { method: "POST", body: { role: "admin" } }));
    expect(r.status).toBe(403);
  });
});
