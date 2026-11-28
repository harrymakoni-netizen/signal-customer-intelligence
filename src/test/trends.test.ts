// @vitest-environment node
// Monthly dormancy trend API: BancABC's definition, month-ends, privacy suppression, roles.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const SCOPE = { dataset: "bancabc_2026", asOf: "2026-08-01" };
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

describe("dormancy trend", () => {
  it("returns the monthly churn series with the definition word for word", async () => {
    const c = await signedIn("viewer");
    const res = await routes.trends(c.req("/t"), SCOPE);
    expect(res.status).toBe(200);
    const t = await res.json();
    expect(t.definition).toBe(
      "A customer is dormant after 90 days with no customer-initiated transaction.",
    );
    expect(t.headline).toMatch(/divided by customers active at the start of the month/);
    expect(t.dimensions).toEqual(
      expect.arrayContaining(["currency", "branch", "province", "segment"]),
    );
    const months: string[] = t.points.map((p: { month: string }) => p.month);
    expect(months.at(-1)).toBe("2026-10"); // the data ends 30 Oct 2026
    expect(t.points.at(-1).partial).toBe(true);
    expect([...months].sort()).toEqual(months);
    // the extract holds about one row per customer per month before Oct 2025: those months are marked sparse
    expect(t.first_full_month).toBe("2025-11");
    const firstFull = months.indexOf("2025-11");
    expect(t.points.slice(0, firstFull).every((p: { sparse: boolean }) => p.sparse)).toBe(true);
    expect(t.points.slice(firstFull).some((p: { sparse: boolean }) => p.sparse)).toBe(false);
  });

  it("keeps every rate between 0 and 100% and suppresses small cells", async () => {
    const c = await signedIn("supervisor");
    const t = await (await routes.trends(c.req("/t"), SCOPE)).json();
    for (const p of t.points) {
      const all = [p.all, ...Object.values(p.by).flatMap((g) => Object.values(g as object))];
      for (const x of all as {
        churn_rate: number | null;
        newly_dormant: { value: number | null; suppressed: boolean };
      }[]) {
        if (x.churn_rate != null) {
          expect(x.churn_rate).toBeGreaterThanOrEqual(0);
          expect(x.churn_rate).toBeLessThanOrEqual(1);
          expect(x.newly_dormant.suppressed).toBe(false);
        }
        if (x.newly_dormant.suppressed) expect(x.newly_dormant.value).toBeNull();
        if (x.newly_dormant.value != null) expect(x.newly_dormant.value % 5).toBe(0);
      }
    }
    const last = t.points.at(-2);
    expect(last.by.currency.USD.churn_rate).not.toBeNull();
    expect(last.by.currency.ZWG.churn_rate).not.toBeNull();
    expect(JSON.stringify(t)).not.toMatch(/C-\d{5}/);
  });

  it("is open to viewers and supervisors only", async () => {
    expect((await routes.trends((await signedIn("viewer")).req("/t"), SCOPE)).status).toBe(200);
    expect((await routes.trends((await signedIn("supervisor")).req("/t"), SCOPE)).status).toBe(200);
    expect((await routes.trends((await signedIn("rm")).req("/t"), SCOPE)).status).toBe(403);
    expect((await routes.trends((await signedIn("admin")).req("/t"), SCOPE)).status).toBe(403);
    expect((await routes.trends(new Request("http://local/t"), SCOPE)).status).toBe(401);
  });

  it("is available for the synthetic engineering-test datasets and 404 for an unknown one", async () => {
    const c = await signedIn("viewer");
    expect(
      (await routes.trends(c.req("/t"), { dataset: "synthetic_alt", asOf: "2025-10-02" })).status,
    ).toBe(200);
    expect((await routes.trends(c.req("/t"), { dataset: "nope", asOf: "2026-08-01" })).status).toBe(
      404,
    );
  });
});
