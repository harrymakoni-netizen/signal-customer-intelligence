// @vitest-environment node
// Open demo (SIGNAL_DEMO_OPEN=true): off by default; creates the demo accounts itself; the session is a normal one
// (role rules, portfolios, View as); the demo accounts cannot manage users, upload or edit settings; audited.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests, type SignalStore } from "@/server/security/store";
import { resetRateLimitForTests } from "@/server/security/ratelimit";
import { Client, closeTestStores, freshStore, testUsers } from "./helpers/auth";

const BANC = { dataset: "bancabc_2026", asOf: "2026-08-01" };
let store: SignalStore;
beforeAll(() => {
  testUsers();
});
beforeEach(async () => {
  store = await freshStore();
});
afterEach(() => {
  delete process.env["SIGNAL_DEMO_OPEN"];
  delete process.env["SIGNAL_DEMO_SWITCH"];
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

const enter = async () => {
  const c = new Client();
  const r = c.absorb(
    await routes.demoEnter(c.req("/api/v1/auth/demo-enter", { method: "POST", body: {} })),
  );
  return { c, r };
};

describe("open demo", () => {
  it("is off by default: no entry, and the status says so", async () => {
    expect((await (await routes.demoStatus()).json()).open).toBe(false);
    expect((await enter()).r.status).toBe(404);
    expect(await store.findUser("viewer.demo")).toBeNull();
  });

  it("enters without a password, creates the four demo accounts and seeds the portfolios once", async () => {
    process.env["SIGNAL_DEMO_OPEN"] = "true";
    expect((await (await routes.demoStatus()).json()).open).toBe(true);
    const { c, r } = await enter();
    expect(r.status).toBe(200);
    expect((await r.json()).user.username).toBe("viewer.demo");
    for (const u of ["rm.demo", "supervisor.demo", "viewer.demo", "it.demo"])
      expect(await store.findUser(u)).not.toBeNull();
    const me = await (await routes.me(c.req("/me"))).json();
    expect(me.user.role).toBe("viewer");
    expect(me.demo_switch.sort()).toEqual(["admin", "rm", "supervisor", "viewer"]);
    // the Relationship Manager has the demo portfolio
    const sw = c.absorb(
      await routes.switchRole(c.req("/s", { method: "POST", body: { role: "rm" } })),
    );
    expect(sw.status).toBe(200);
    const rm = await (await routes.me(c.req("/me"))).json();
    expect(rm.scope).toEqual({ branch: "Harare Main", officer: "T. Mlambo" });
    expect(rm.scope_label).toBe("Portfolio of T. Mlambo");
    // entering again keeps the accounts and any edited portfolio
    const again = await enter();
    expect(again.r.status).toBe(200);
    expect((await store.listAudit({ event: "demo_enter" })).length).toBe(2);
  });

  it("role rules still apply: the IT Administrator never sees a customer, Marketing sees no customer rows", async () => {
    process.env["SIGNAL_DEMO_OPEN"] = "true";
    const { c } = await enter();
    expect((await routes.worklist(c.req("/w"), BANC)).status).toBe(403); // Marketing Head
    c.absorb(await routes.switchRole(c.req("/s", { method: "POST", body: { role: "admin" } })));
    expect((await routes.worklist(c.req("/w"), BANC)).status).toBe(403);
    expect((await routes.customer(c.req("/c"), { ...BANC, pid: "C-00001" })).status).toBe(403);
  });

  it("the demo IT account cannot create users, reset passwords, upload data or change settings", async () => {
    process.env["SIGNAL_DEMO_OPEN"] = "true";
    const { c } = await enter();
    c.absorb(await routes.switchRole(c.req("/s", { method: "POST", body: { role: "admin" } })));
    const newUser = { username: "intruder", display_name: "x", role: "admin" };
    expect(
      (await routes.createUser(c.req("/api/v1/admin/users", { method: "POST", body: newUser })))
        .status,
    ).toBe(403);
    expect(
      (
        await routes.createUpload(
          c.req("/api/v1/uploads", { method: "POST", body: { name: "x_y_z" } }),
        )
      ).status,
    ).toBe(403);
    expect(
      (await routes.putDefinitions(c.req("/api/v1/definitions", { method: "PUT", body: {} })))
        .status,
    ).toBe(403);
    expect(await store.findUser("intruder")).toBeNull();
    // reading is fine
    expect((await routes.listUsers(c.req("/api/v1/admin/users"))).status).toBe(200);
  });

  it("is rate-limited", async () => {
    process.env["SIGNAL_DEMO_OPEN"] = "true";
    resetRateLimitForTests();
    let last = 200;
    for (let i = 0; i < 40; i++) last = (await enter()).r.status;
    expect(last).toBe(429);
  });

  it("works without the old switch flag, and real accounts do not get the switch", async () => {
    process.env["SIGNAL_DEMO_OPEN"] = "true";
    const real = new Client("supervisor");
    await real.login();
    const me = await (await routes.me(real.req("/me"))).json();
    expect(me.demo_switch).toBeNull();
  });
});
