// @vitest-environment node
// Demo scenarios: picked from engine output by fixed rules, within the viewer's portfolio, synthetic data only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getDirectory } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
const SAMPLE = { dataset: "demo_bank", asOf: "2026-07-31" };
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

describe("demo scenarios", () => {
  it("finds all four stories inside the demo Relationship Manager's portfolio", async () => {
    const admin = await signedIn("admin");
    const me = await (await routes.me((await signedIn("rm")).req("/me"))).json();
    await routes.putUserScope(
      admin.req("/s", { method: "PUT", body: { branch: "Harare Main", officer: "T. Mlambo" } }),
      me.user.id,
    );
    const rm = await signedIn("rm");
    const b = await (await routes.scenarios(rm.req("/s"), DEMO)).json();
    expect(b.available).toBe(true);
    type Cust = {
      pid: string;
      action: string | null;
      next_step: string;
      stage: string | null;
      days_silent: number | null;
      revenue_lost_usd: number | null;
      top_offer: string | null;
    };
    const by = Object.fromEntries(
      b.scenarios.map((s: { id: string; customer: unknown }) => [s.id, s.customer]),
    ) as Record<string, Cust | null>;
    expect(Object.keys(by)).toEqual([
      "open_complaint",
      "early_warning",
      "valuable_dormant",
      "cross_sell",
    ]);
    const dir = await getDirectory("demo_bank");
    for (const c of Object.values(by)) {
      expect(c).not.toBeNull();
      expect(dir.byPid.get(c!.pid)!.relationship_officer).toBe("T. Mlambo");
    }
    // (a) an open complaint: fix it first, no offer
    expect(by["open_complaint"]!.action).toBe("Service first");
    expect(by["open_complaint"]!.next_step).toMatch(
      /^Resolve the open .+ first\. No product offer yet\.$/,
    );
    // (b) early warning at about 30 days silent
    expect(by["early_warning"]!.stage).toBe("Early warning");
    expect(by["early_warning"]!.days_silent).toBeGreaterThanOrEqual(30);
    expect(by["early_warning"]!.days_silent).toBeLessThanOrEqual(38);
    // (c) a high-value customer who has gone dormant (not on the worklist, so no action)
    expect(by["valuable_dormant"]!.stage).toBe("Dormant");
    expect(by["valuable_dormant"]!.action).toBeNull();
    expect(by["valuable_dormant"]!.revenue_lost_usd).toBeGreaterThan(0);
    // (d) a healthy customer with a product that fits and no alert
    expect(by["cross_sell"]!.stage).toBeNull();
    expect(by["cross_sell"]!.top_offer).toBeTruthy();
    expect(new Set(Object.values(by).map((c) => c!.pid)).size).toBe(4);
    // each one opens as a full profile
    const full = await routes.customer(rm.req("/c"), { ...DEMO, pid: by["valuable_dormant"]!.pid });
    expect(full.status).toBe(200);
  });

  it("is only for synthetic data and only for RM and BM", async () => {
    const sup = await signedIn("supervisor");
    const bad = await routes.scenarios(sup.req("/s"), { ...SAMPLE, dataset: "unknown_dataset" });
    expect(bad.status).toBe(404);
    for (const u of ["viewer", "admin"])
      expect((await routes.scenarios((await signedIn(u)).req("/s"), DEMO)).status).toBe(403);
  });
});
