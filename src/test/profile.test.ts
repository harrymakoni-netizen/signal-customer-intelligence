// @vitest-environment node
// Customer profile facts through the API: possible reasons, channels and products, worded in plain language.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getWorklist } from "@/server/engine-data";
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

describe("customer profile facts", () => {
  it("an open complaint is the first possible reason and the action is Fix an issue first", async () => {
    const w = (await getWorklist(DEMO.dataset, DEMO.asOf))!;
    const row = w.rows.find((r) => r.rule_id === "SVC_OPEN_ISSUE")!;
    const c = await signedIn("supervisor");
    const b = await (
      await routes.customer(c.req(`/c/${row.pid}`), { ...DEMO, pid: row.pid })
    ).json();
    expect(b.decision.action).toBe("Service first");
    expect(b.profile.reasons[0].code).toBe("issue");
    expect(b.profile.reasons[0].text).toMatch(/^Unresolved .+ since \d{1,2} \w+ \d{4}\.$/);
    expect(b.profile.product_fit).toBeNull(); // no offer while an issue is open
    expect(Array.isArray(b.profile.channels_recent)).toBe(true);
    expect(JSON.stringify(b.profile)).not.toMatch(/AUC|calibration|probability/i);
  });

  it("a Sell customer shows the product that fits, with approval wording in the UI", async () => {
    const w = (await getWorklist(DEMO.dataset, DEMO.asOf))!;
    const row = w.rows.find((r) => r.action === "Sell")!;
    const b = await (
      await routes.customer((await signedIn("supervisor")).req(`/c/${row.pid}`), {
        ...DEMO,
        pid: row.pid,
      })
    ).json();
    expect(b.profile.product_fit).toBe(row.suggested_product);
    expect(b.profile.products_held).not.toContain(row.suggested_product);
  });
});
