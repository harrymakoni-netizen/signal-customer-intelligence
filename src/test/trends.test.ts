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
  it("returns the monthly series with the definition word for word", async () => {
    const c = await signedIn("viewer");
    const res = await routes.trends(c.req("/t"), SCOPE);
    expect(res.status).toBe(200);
    const t = await res.json();
    expect(t.definition).toBe(
      "A customer is dormant after 90 days with no customer-initiated transaction.",
    );
    expect(t.dormant_after_days).toBe(90);
    expect(t.dimensions).toEqual(
      expect.arrayContaining(["currency", "branch", "province", "segment"]),
    );
    const dates: string[] = t.points.map((p: { as_of: string }) => p.as_of);
    expect(dates[0]).toBe("2022-12-31"); // first activity 1 Oct 2022 + 90 days
    expect(dates.at(-1)).toBe("2026-10-30"); // the data end
    expect(t.points.at(-1).partial).toBe(true);
    expect([...dates].sort()).toEqual(dates);
  });

  it("keeps every rate between 0 and 100% and suppresses small cells", async () => {
    const c = await signedIn("supervisor");
    const t = await (await routes.trends(c.req("/t"), SCOPE)).json();
    for (const p of t.points) {
      const all = [p.all, ...Object.values(p.by).flatMap((g) => Object.values(g as object))];
      for (const x of all as {
        dormancy_rate: number | null;
        dormant: { value: number | null; suppressed: boolean };
      }[]) {
        if (x.dormancy_rate != null) {
          expect(x.dormancy_rate).toBeGreaterThanOrEqual(0);
          expect(x.dormancy_rate).toBeLessThanOrEqual(1);
          expect(x.dormant.suppressed).toBe(false);
        }
        if (x.dormant.suppressed) expect(x.dormant.value).toBeNull();
        if (x.dormant.value != null) expect(x.dormant.value % 5).toBe(0); // rounded to the nearest 5
      }
    }
    const last = t.points.at(-1);
    expect(last.by.currency).toHaveProperty("USD");
    expect(last.by.currency).toHaveProperty("ZWG");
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
