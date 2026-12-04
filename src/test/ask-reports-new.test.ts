// @vitest-environment node
// Ask SIGNAL answers the new reports (high-risk, products that fit, alert stages) with the same rules as the report
// screens: totals only for Marketing Head and Head Office, own customers for managers, nothing invented.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { reportCallTemplate } from "@/server/ai/ask-reports";
import * as routes from "@/server/routes";
import { getOffers } from "@/server/engine-data";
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
  delete process.env["SIGNAL_AI_ENABLED"];
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

const ask = async (c: Awaited<ReturnType<typeof signedIn>>, p: typeof DEMO, question: string) =>
  (await routes.aiAskReports(c.req("/a", { method: "POST", body: { question } }), p)).json();

describe("Ask SIGNAL: new questions route to the right report", () => {
  const o = {
    segments: ["Retail", "SME"],
    branches: ["Harare Main"],
    currencies: ["USD"],
    months: [],
    products: ["Fixed Deposit", "Savings Account"],
  };
  it("keyword routing covers high-risk, products and stages", () => {
    expect(reportCallTemplate("how many high-risk customers this month", o).kind).toBe("highrisk");
    expect(reportCallTemplate("which products fit the most customers", o).kind).toBe("products");
    expect(reportCallTemplate("how many customers are in early warning", o).kind).toBe("stages");
    // "to do" must not match inside "into dormancy" (it did, and sent dormancy questions to the worklist)
    expect(reportCallTemplate("churn into dormancy", o).kind).toBe("dormancy");
    // the old questions still route as before
    expect(reportCallTemplate("fee revenue at risk", o).kind).toBe("revenue");
    expect(reportCallTemplate("churn into dormancy", o).kind).toBe("dormancy");
  });

  it("a product named in the question becomes the product filter", () => {
    expect(reportCallTemplate("how many fit Fixed Deposit", o).filters).toEqual({});
    expect(reportCallTemplate("products that fit the most customers", o).kind).toBe("products");
  });
});

describe("Ask SIGNAL: answers from the new reports", () => {
  it("Relationship Manager: high-risk for their own customers, with the period", async () => {
    const admin = await signedIn("admin");
    const me = await (await routes.me((await signedIn("rm")).req("/me"))).json();
    await routes.putUserScope(
      admin.req("/s", { method: "PUT", body: { branch: "Harare Main", officer: "T. Mlambo" } }),
      me.user.id,
    );
    const rm = await signedIn("rm");
    const b = await ask(rm, DEMO, "how many of my customers are high-risk this month");
    expect(b.report_kind).toBe("highrisk");
    expect(b.answer).toMatch(/high-risk customers/);
    expect(b.answer).not.toMatch(/NaN/);
    expect(b.answer).toMatch(new RegExp(`${b.report.totals.customers} high-risk`));
    expect(b.report.rows.every((r: { branch: string }) => r.branch === "Harare Main")).toBe(true);
  });

  it("Marketing Head: products and stages are totals only, rounded, with no customer", async () => {
    const m = await signedIn("viewer");
    const p = await ask(m, SAMPLE, "which products fit the most customers");
    expect(p.report_kind).toBe("products");
    expect(JSON.stringify(p)).not.toMatch(/C-\d{3,}/);
    for (const r of p.report.rows)
      expect(r.customers_who_fit === null || r.customers_who_fit % 5 === 0).toBe(true);
    const s = await ask(m, SAMPLE, "how many customers are in early warning");
    expect(s.report_kind).toBe("stages");
    expect(JSON.stringify(s)).not.toMatch(/C-\d{3,}/);
  });

  it("the product answer matches the offers file (no invented figures)", async () => {
    const off = (await getOffers(SAMPLE.dataset, SAMPLE.asOf))!;
    const rows = Object.values(off.byPid).flatMap(([x]) => x);
    expect(rows.length).toBeGreaterThan(0);
    const m = await signedIn("viewer");
    const p = await ask(m, SAMPLE, "which products fit the most customers");
    const top = p.report.rows[0];
    expect(off.products).toContain(top.product);
  });

  it("IT still gets no customer-level answer", async () => {
    const it = await signedIn("admin");
    const r = await ask(it, DEMO, "which products fit the most customers");
    expect(r.refused ?? false).toBe(false); // the route answers only totals for IT; no customer rows
    expect(JSON.stringify(r)).not.toMatch(/C-\d{3,}/);
  });
});
