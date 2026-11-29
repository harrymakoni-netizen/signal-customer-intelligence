// @vitest-environment node
// Alerts bell: three groups within the person's portfolio or branch, read state per person and date, roles.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getDirectory, getRevenue } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
beforeAll(() => {
  testUsers();
});
beforeEach(async () => {
  await freshStore();
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

const get = async (c: Awaited<ReturnType<typeof signedIn>>) =>
  (await routes.alertInbox(c.req("/i"), DEMO)).json();

describe("alerts bell", () => {
  it("groups the Branch Manager's own customers and every item is in the branch", async () => {
    const admin = await signedIn("admin");
    const me = await (await routes.me((await signedIn("supervisor")).req("/me"))).json();
    await routes.putUserScope(
      admin.req("/s", { method: "PUT", body: { branch: "Harare Main", officer: null } }),
      me.user.id,
    );
    const c = await signedIn("supervisor");
    const b = await get(c);
    expect(b.groups.map((g: { id: string }) => g.id)).toEqual(["close", "new", "complaints"]);
    expect(b.total).toBeGreaterThan(0);
    expect(b.unread).toBe(b.total);
    const dir = await getDirectory("demo_bank");
    const rev = (await getRevenue(DEMO.dataset, DEMO.asOf))!;
    for (const g of b.groups)
      for (const it of g.items) expect(dir.byPid.get(it.pid)!.branch).toBe("Harare Main");
    const complaints = b.groups.find((g: { id: string }) => g.id === "complaints");
    for (const it of complaints.items) {
      expect(rev.byPid.get(it.pid)!.tier).toBe("High");
      expect(it.detail).toMatch(/^Unresolved .+ since \d{1,2} \w+ \d{4}$/);
    }
    const close = b.groups.find((g: { id: string }) => g.id === "close");
    expect(close.items[0].detail).toMatch(/to go · silent/);
  });

  it("mark all as read clears the badge for that person only", async () => {
    const a = await signedIn("supervisor");
    expect((await get(a)).unread).toBeGreaterThan(0);
    const r = await routes.alertInboxRead(a.req("/r", { method: "POST" }), DEMO);
    expect(r.status).toBe(200);
    expect((await get(a)).unread).toBe(0);
    const other = await signedIn("supervisor2");
    expect((await get(other)).unread).toBeGreaterThan(0);
  });

  it("is only for Relationship and Branch Managers", async () => {
    for (const u of ["viewer", "admin"])
      expect((await routes.alertInbox((await signedIn(u)).req("/i"), DEMO)).status).toBe(403);
  });
});

describe("alerts are kept in the database", () => {
  it("remembers each customer's stage and the date it changed, and marks 'new today'", async () => {
    const store = await freshStore();
    const c = await signedIn("supervisor");
    const b = await get(c);
    const me = await (await routes.me(c.req("/me"))).json();
    const saved = JSON.parse((await store.getSetting(`alerts_inbox:${me.user.id}:demo_bank`))!);
    expect(Object.keys(saved).length).toBe(b.total);
    const first = Object.values(saved)[0] as { stage: string; since: string };
    expect(first.since).toBe(DEMO.asOf);
    for (const g of b.groups)
      for (const it of g.items) expect(it.stage_changed_on).toBe(saved[it.pid].since);
    const fresh = b.groups.find((g: { id: string }) => g.id === "new");
    for (const it of fresh.items) expect(it.new_today).toBe(true);
    expect(b.new_today).toBeGreaterThanOrEqual(fresh.count);
  });
});
