// @vitest-environment node
// Demo scenarios: picked from engine output by fixed rules, within the viewer's portfolio, synthetic data only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getDirectory } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
const BANC = { dataset: "bancabc_2026", asOf: "2026-08-01" };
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
    const by = Object.fromEntries(
      b.scenarios.map((s: { id: string; customer: unknown }) => [s.id, s.customer]),
    ) as Record<string, { pid: string; action: string; next_step: string } | null>;
    expect(Object.keys(by)).toEqual([
      "open_complaint",
      "stopped_payment",
      "product_gap",
      "left_online",
    ]);
    const dir = await getDirectory("demo_bank");
    for (const c of Object.values(by)) {
      expect(c).not.toBeNull();
      expect(dir.byPid.get(c!.pid)!.relationship_officer).toBe("T. Mlambo");
    }
    expect(by["open_complaint"]!.action).toBe("Service first");
    expect(by["open_complaint"]!.next_step).toMatch(
      /^Resolve the open .+ first\. No product offer yet\.$/,
    );
    expect(by["product_gap"]!.action).toBe("Sell");
    expect(by["product_gap"]!.next_step).toMatch(/for Branch Manager approval/);
    expect(new Set(Object.values(by).map((c) => c!.pid)).size).toBe(4);
  });

  it("is only for synthetic data and only for RM and BM", async () => {
    const sup = await signedIn("supervisor");
    const b = await (await routes.scenarios(sup.req("/s"), BANC)).json();
    expect(b.available).toBe(false);
    for (const u of ["viewer", "admin"])
      expect((await routes.scenarios((await signedIn(u)).req("/s"), DEMO)).status).toBe(403);
  });
});
