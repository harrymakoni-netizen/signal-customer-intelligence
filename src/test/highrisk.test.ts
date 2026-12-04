// @vitest-environment node
// High-risk report (part E): weekly or monthly, built at request time from the as-of date; customer rows for
// Relationship and Branch Managers, totals only (rounded, small cells hidden) for Marketing Head and Head Office.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
const SAMPLE = { dataset: "demo_bank", asOf: "2026-07-31" };
type C = Awaited<ReturnType<typeof signedIn>>;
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
const get = async (c: C, p: typeof DEMO, q = "") =>
  (await routes.report(c.req(`/r?${q}`), { ...p, kind: "highrisk" })).json();

describe("high-risk report", () => {
  it("staff get customer rows: weekly is inside monthly and every row is truly high-risk", async () => {
    const c = await signedIn("supervisor");
    const month = await get(c, DEMO, "period=monthly");
    const week = await get(c, DEMO, "period=weekly");
    expect(month.kind).toBe("highrisk");
    expect(month.rows.length).toBeGreaterThan(0);
    expect(week.rows.length).toBeLessThanOrEqual(month.rows.length);
    for (const r of week.rows) expect(r.days_to_dormancy).toBeLessThanOrEqual(7);
    for (const r of month.rows) expect(r.days_to_dormancy).toBeLessThanOrEqual(30);
    // sorted soonest first
    const d = month.rows.map((r: { days_to_dormancy: number }) => r.days_to_dormancy);
    expect(d).toEqual([...d].sort((a: number, b: number) => a - b));
    expect(month.columns.map((x: { key: string }) => x.key)).toContain("customer");
    expect(month.notes.join(" ")).toMatch(/two-thirds/);
  });

  it("a customer's own scope applies: another branch's customers never appear", async () => {
    const admin = await signedIn("admin");
    const me = await (await routes.me((await signedIn("supervisor")).req("/me"))).json();
    await routes.putUserScope(
      admin.req("/s", { method: "PUT", body: { branch: "Harare Main", officer: null } }),
      me.user.id,
    );
    const c = await signedIn("supervisor");
    const r = await get(c, DEMO, "period=monthly");
    expect(r.rows.length).toBeGreaterThan(0);
    for (const x of r.rows) expect(x.branch).toBe("Harare Main");
  });

  it("Marketing Head and Head Office get totals only, rounded, with no customer listed", async () => {
    for (const u of ["viewer"]) {
      const c = await signedIn(u);
      const r = await get(c, SAMPLE, "period=monthly");
      expect(r.subtitle).toMatch(/totals only/);
      expect(JSON.stringify(r)).not.toMatch(/C-\d{3,}/);
      expect(r.columns.map((x: { key: string }) => x.key)).not.toContain("customer");
      for (const row of [...r.rows, r.totals])
        expect(row.customers === null || row.customers % 5 === 0).toBe(true);
      expect(r.totals.customers).toBeGreaterThan(0);
    }
  });

  it("downloads as CSV, rejects a bad period, and is closed to IT", async () => {
    const c = await signedIn("supervisor");
    const csv = await routes.report(c.req("/r?period=weekly&format=csv"), {
      ...DEMO,
      kind: "highrisk",
    });
    expect(csv.headers.get("content-type")).toMatch(/text\/csv/);
    expect(await csv.text()).toMatch(/High-risk customers/);
    expect(
      (await routes.report(c.req("/r?period=daily"), { ...DEMO, kind: "highrisk" })).status,
    ).toBe(400);
    const it = await signedIn("admin");
    expect((await routes.report(it.req("/r"), { ...DEMO, kind: "highrisk" })).status).toBe(403);
  });
});
