// @vitest-environment node
// Product offers (Part C): suggestions from the engine, propose -> approve with four-eyes, totals only for
// Marketing, no customer data for IT, campaigns by product, and the editable catalogue.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getOffers } from "@/server/engine-data";
import { resetAiForTests } from "@/server/ai/service";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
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

async function customerWithOffer() {
  const o = (await getOffers(DEMO.dataset, DEMO.asOf))!;
  const pid = Object.entries(o.byPid).find(([, [offers]]) => offers.length > 0)![0];
  const product = o.products[Number(o.byPid[pid]![0][0]![0])]!;
  return { pid, product, o };
}
const offers = async (c: C, pid: string) =>
  (await routes.customerOffers(c.req(`/o/${pid}`), { ...DEMO, pid })).json();
const propose = (c: C, pid: string, product: string) =>
  routes.proposeOffer(c.req("/o", { method: "POST", body: { pid, product } }), DEMO);

describe("product offers", () => {
  it("shows a customer's suggested offers with reasons and the revenue at stake", async () => {
    const { pid } = await customerWithOffer();
    const b = await offers(await signedIn("rm"), pid);
    expect(b.offers.length).toBeGreaterThan(0);
    expect(b.offers[0].reason).toMatch(/\.$/);
    expect(b.offers[0].display_name).toBeTruthy();
    expect(b.note).toMatch(/Branch Manager approves/);
    expect(typeof b.estimated_revenue_usd === "number" || b.estimated_revenue_usd === null).toBe(
      true,
    );
  });

  it("an offer is proposed, approved by a different Branch Manager, never by its proposer", async () => {
    const { pid, product } = await customerWithOffer();
    const rm = await signedIn("rm");
    expect((await propose(rm, pid, product)).status).toBe(201);
    expect((await propose(rm, pid, product)).status).toBe(409); // already waiting
    expect(
      (await offers(rm, pid)).offers.find((x: { product: string }) => x.product === product).status,
    ).toBe("proposed");
    const sup = await signedIn("supervisor");
    const q = await (await routes.offersView(sup.req("/q?view=pending"), DEMO)).json();
    const item = q.rows.find((r: { pid: string }) => r.pid === pid);
    expect(item.display_name).toBeTruthy();
    const review = (c: C, decision: string, reason = "") =>
      routes.reviewOffer(c.req("/r", { method: "POST", body: { decision, reason } }), {
        ...DEMO,
        id: item.id,
      });
    expect((await review(sup, "decline")).status).toBe(400); // a reason is needed
    // a Branch Manager who proposed an offer cannot approve it
    const own = await signedIn("supervisor2");
    const o2 = (await customerWithOffer()).o;
    const other = Object.entries(o2.byPid).find(([p, [x]]) => p !== pid && x.length > 0)!;
    const p2 = o2.products[Number(other[1][0][0]![0])]!;
    expect((await propose(own, other[0], p2)).status).toBe(201);
    const q2 = await (await routes.offersView(own.req("/q?view=pending"), DEMO)).json();
    const mine = q2.rows.find((r: { pid: string }) => r.pid === other[0]);
    expect(mine.own).toBe(true);
    expect(
      (
        await routes.reviewOffer(own.req("/r", { method: "POST", body: { decision: "approve" } }), {
          ...DEMO,
          id: mine.id,
        })
      ).status,
    ).toBe(403);
    expect((await review(sup, "approve")).status).toBe(200);
    expect((await review(sup, "approve")).status).toBe(409); // already reviewed
    const after = await offers(rm, pid);
    expect(after.offers.find((x: { product: string }) => x.product === product).status).toBe(
      "approved",
    );
  });

  it("will not propose something that is not a suggested offer", async () => {
    const { pid } = await customerWithOffer();
    expect((await propose(await signedIn("rm"), pid, "Not A Product")).status).toBe(409);
  });

  it("Marketing sees totals per product only, and IT and Marketing see no customer's offers", async () => {
    const { pid } = await customerWithOffer();
    const m = await signedIn("viewer");
    const p = await (await routes.offersView(m.req("/p?view=products"), DEMO)).json();
    expect(p.rows.length).toBeGreaterThan(0);
    for (const r of p.rows) {
      expect(r.fit.suppressed || r.fit.value % 5 === 0).toBe(true);
      expect(JSON.stringify(r)).not.toMatch(/C-\d{3,}/);
    }
    expect((await routes.customerOffers(m.req("/o"), { ...DEMO, pid })).status).toBe(403);
    const it = await signedIn("admin");
    expect((await routes.customerOffers(it.req("/o"), { ...DEMO, pid })).status).toBe(403);
    expect((await routes.offersView(it.req("/p?view=products"), DEMO)).status).toBe(403);
    expect((await routes.offersView(m.req("/p?view=pending"), DEMO)).status).toBe(403);
  });

  it("a campaign for one product gives Relationship Managers the customers who fit it", async () => {
    const { pid, product } = await customerWithOffer();
    const m = await signedIn("viewer");
    const r = await routes.createCampaign(
      m.req("/c", {
        method: "POST",
        body: { name: "Product leads test", criteria: { product } },
      }),
      DEMO,
    );
    expect(r.status).toBe(201);
    const rm = await signedIn("rm");
    const l = await (await routes.campaigns(rm.req("/c?leads=1"), DEMO)).json();
    expect(l.leads.length).toBeGreaterThan(0);
    const o = (await getOffers(DEMO.dataset, DEMO.asOf))!;
    const ix = o.products.indexOf(product);
    for (const x of l.leads as { pid: string; campaigns: string[] }[]) {
      expect(x.campaigns).toContain("Product leads test");
      expect(o.byPid[x.pid]![0].some((r) => Number(r[0]) === ix)).toBe(true);
    }
    void pid;
  });

  it("IT edits the catalogue: a switched-off product disappears from suggestions at once", async () => {
    const { pid, product } = await customerWithOffer();
    const admin = await signedIn("admin");
    const d = await (await routes.getDefinitions(admin.req("/d"))).json();
    const cat = d.effective.products.catalogue.map((p: { name: string }) =>
      p.name === product ? { ...p, active: false, display_name: "Renamed product" } : p,
    );
    const r = await routes.putDefinitions(
      admin.req("/d", { method: "PUT", body: { products: { catalogue: cat } } }),
    );
    expect(r.status).toBe(200);
    const b = await offers(await signedIn("rm"), pid);
    expect(b.offers.some((x: { product: string }) => x.product === product)).toBe(false);
    const bad = await routes.putDefinitions(
      admin.req("/d", {
        method: "PUT",
        body: { products: { catalogue: [{ ...cat[0], rule: { kind: "anything", params: {} } }] } },
      }),
    );
    expect(bad.status).toBe(400);
  });

  it("the AI draft about an offer needs the Branch Manager's approval first", async () => {
    process.env["SIGNAL_AI_ENABLED"] = "true";
    delete process.env["GEMINI_API_KEY"];
    resetAiForTests();
    try {
      const { pid, product } = await customerWithOffer();
      const rm = await signedIn("rm");
      const draft = () =>
        routes.aiOutreach(
          rm.req("/d", {
            method: "POST",
            body: { language: "en", channel: "sms", offer_product: product },
          }),
          { ...DEMO, pid },
        );
      expect((await draft()).status).toBe(409); // not approved
      await propose(rm, pid, product);
      const sup = await signedIn("supervisor");
      const q = await (await routes.offersView(sup.req("/q?view=pending"), DEMO)).json();
      const id = q.rows.find((r: { pid: string }) => r.pid === pid).id;
      await routes.reviewOffer(sup.req("/r", { method: "POST", body: { decision: "approve" } }), {
        ...DEMO,
        id,
      });
      const r = await draft();
      expect(r.status).toBe(200);
      const b = await r.json();
      expect(b.draft).toContain(product); // the template names the approved product
      expect(b.never_sent).toMatch(/never sends/i);
    } finally {
      delete process.env["SIGNAL_AI_ENABLED"];
      resetAiForTests();
    }
  });
});
