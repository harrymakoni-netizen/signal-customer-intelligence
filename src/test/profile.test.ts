// @vitest-environment node
// Customer profile facts through the API: possible reasons, channels and products, worded in plain language.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getProfiles, getWorklist } from "@/server/engine-data";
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

describe("call script", () => {
  it("gives a short script that follows the action, and never offers a product while an issue is open", async () => {
    const w = (await getWorklist(DEMO.dataset, DEMO.asOf))!;
    const c = await signedIn("supervisor");
    const svc = w.rows.find((r) => r.rule_id === "SVC_OPEN_ISSUE")!;
    const a = await (
      await routes.customer(c.req(`/c/${svc.pid}`), { ...DEMO, pid: svc.pid })
    ).json();
    expect(a.call_script.title).toBe("Put-it-right call");
    expect(a.call_script.lines.join(" ")).toMatch(/not discuss new products/);
    expect(a.call_script.lines.join(" ")).not.toMatch(/Fixed Deposit|Credit Card|Mortgage/);
    const help = w.rows.find((r) => r.action === "Help")!;
    const h = await (
      await routes.customer(c.req(`/c/${help.pid}`), { ...DEMO, pid: help.pid })
    ).json();
    expect(h.call_script.title).toBe("Check-in call");
    expect(h.call_script.lines.at(-1)).toMatch(/Suggested next step/);
    const wait = w.rows.find((r) => r.action === "Wait");
    if (wait) {
      const x = await (
        await routes.customer(c.req(`/c/${wait.pid}`), { ...DEMO, pid: wait.pid })
      ).json();
      expect(x.call_script).toBeNull();
    }
  });
});

describe("activity pattern facts", () => {
  it("shows a generated customer with a sudden stop in plain words", async () => {
    const c = await signedIn("supervisor");
    const profiles = (await getProfiles(DEMO.dataset, DEMO.asOf))!;
    const entry = Object.entries(profiles.byPid).find(([, row]) =>
      row[3].some((reason) => reason[0] === "sudden"),
    )!;
    expect(entry).toBeDefined();
    const b = await (await routes.customer(c.req("/c"), { ...DEMO, pid: entry[0] })).json();
    const texts = b.profile.reasons.map((r: { text: string }) => r.text).join(" ");
    expect(texts).toMatch(/stopped suddenly rather than tailing off/);
  });
});
