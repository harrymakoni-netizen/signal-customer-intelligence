// @vitest-environment node
// Data unlocks: the summary strip is computed from the engine's module report and the column mapping, per
// dataset; blockers are classified; synthetic previews are stamped; the data request has no customer data.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { classify, summarize } from "@/server/unlocks";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DATES: Record<string, string> = {
  demo_bank: "2026-07-31",
  synthetic_wallet: "2026-08-31",
  synthetic_alt: "2025-10-02",
  synthetic_rich: "2025-10-01",
};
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

async function get(ds: string) {
  const c = await signedIn("viewer");
  const res = await routes.unlocks(c.req(`/u`), { dataset: ds, asOf: DATES[ds]! });
  expect(res.status).toBe(200);
  return res.json();
}

describe("Data unlocks summary strip (computed per dataset)", () => {
  it("synthetic wallet: active win-back excluded, remaining modules explain their blockers", async () => {
    const b = await get("synthetic_wallet");
    expect(b.summary.active).toBe(0);
    expect(b.summary.total).toBe(4);
    expect(b.summary.data_recency.map((m: { id: string }) => m.id)).toEqual(["recurring"]);
    expect(b.summary.missing_field.map((m: { id: string }) => m.id)).toEqual(["onboarding", "fee_tax", "balance"]);
    expect(b.cards.find((c: { id: string }) => c.id === "balance").detail).toContain("no balance_after field");
    expect(b.owner).toBeNull();
  });

  it("synthetic_alt: 4 missing fields", async () => {
    const b = await get("synthetic_alt");
    expect(b.summary.text).toBe(
      "0 of 4 active on this extract · 4 need new fields (onboarding_date; payee_id; fee_for_txn_id/tax_amount; balance_after)",
    );
    expect(b.engineering_test_only).toBe(true);
    expect(b.owner).toBeNull();
  });

  it("synthetic_rich: all 4 active, nothing to request", async () => {
    const b = await get("synthetic_rich");
    expect(b.summary.text).toBe("4 of 4 active on this extract");
    expect(b.cards.every((c: { blocker: unknown }) => c.blocker === null)).toBe(true);
  });

  it("classifies a mapped but inconsistent field as data quality, and a mapped field with too few customers as recency", () => {
    const mods = [
      {
        id: "balance",
        title: "Balance trend",
        enabled: false,
        requirement: "",
        detail: "balance arithmetic consistent for 80.0% of rows",
        adds: "",
        consistency_rate: 0.8,
      },
      {
        id: "recurring",
        title: "Recurring",
        enabled: false,
        requirement: "",
        detail: "only 3 customers hold a recurring payee",
        adds: "",
      },
      { id: "winback", title: "Win-back", enabled: true, requirement: "", detail: "", adds: "" },
    ];
    const cards = classify(mods, new Set(["balance_after", "payee_id"]));
    expect(cards.map((c) => c.blocker?.kind ?? "on")).toEqual([
      "data_quality",
      "data_recency",
      "on",
    ]);
    expect(summarize(cards).text).toBe(
      "1 of 3 active on this extract · 2 need better or more recent data (balance_after fails reconciliation; only 3 customers hold a recurring payee)",
    );
    expect(summarize(classify(mods.slice(1, 2), new Set())).text).toBe(
      "0 of 1 active on this extract · 1 needs a new field (payee_id)",
    );
  });

  it("every synthetic preview number carries the engineering-test stamp", async () => {
    const b = await get("demo_bank");
    expect(b.preview.dataset).toBe("synthetic_rich");
    expect(b.preview.stamp).toBe("Engineering-test data, not evidence of performance");
    expect(Object.keys(b.preview.by_module).sort()).toEqual([
      "balance",
      "fee_tax",
      "onboarding",
      "recurring",
    ]);
  });

  it("the roadmap lists not-built work separately, with no status or preview", async () => {
    const b = await get("demo_bank");
    expect(b.roadmap_not_built.map((r: { title: string }) => r.title)).toEqual([
      "Primary-bank share",
      "Survival models and extra horizons",
      "Adaptive action selection",
    ]);
    for (const r of b.roadmap_not_built) expect(Object.keys(r).sort()).toEqual(["text", "title"]);
  });
});

describe("Data request export", () => {
  it("CSV and printable HTML: one row per blocked module, addressed to the owner, no customer data", async () => {
    const c = await signedIn("supervisor");
    const scope = { dataset: "synthetic_alt", asOf: DATES["synthetic_alt"]! };
    const csv = await (await routes.unlocksRequestCsv(c.req("/r.csv"), scope)).text();
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("module,blocker,fields,data needed,why (engine check),business question");
    expect(lines).toHaveLength(5); // header + 4 blocked modules
    expect(csv).toContain("payee_id");
    expect(csv).toContain("balance_after");
    expect(csv).not.toMatch(/C-\d{5}/);
    const res = await routes.unlocksRequestHtml(c.req("/r.html"), scope);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    const html = await res.text();
    expect(html).toContain("<h1>Data request to the data provider</h1>");
    expect(html).toContain("This request contains no customer data.");
    expect(html).not.toMatch(/C-\d{5}/);
  });

  it("is open to the IT administrator (data view) and closed to anonymous users", async () => {
    const scope = { dataset: "synthetic_alt", asOf: DATES["synthetic_alt"]! };
    expect((await routes.unlocks((await signedIn("admin")).req("/u"), scope)).status).toBe(200);
    expect((await routes.unlocksRequestCsv(new Request("http://local/r.csv"), scope)).status).toBe(
      401,
    );
  });
});
