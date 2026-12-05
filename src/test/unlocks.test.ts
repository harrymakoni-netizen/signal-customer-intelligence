// @vitest-environment node
// Data unlocks: the summary strip is computed from the engine's module report and the column mapping, per
// dataset; blockers are classified; synthetic previews are stamped; the data request has no customer data.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { classify, summarize } from "@/server/unlocks";
import { setClockForTests } from "@/server/security/session";
import { generatePassword, hashPassword } from "@/server/security/crypto";
import { setSignalStoreForTests, signalStore } from "@/server/security/store";
import { Client, closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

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
  const c = await signedIn("admin");
  const res = await routes.unlocks(c.req(`/u`), { dataset: ds, asOf: DATES[ds]! });
  expect(res.status).toBe(200);
  return res.json();
}

describe("Data unlocks summary strip (computed per dataset)", () => {
  it("synthetic wallet: active win-back excluded, remaining modules explain their blockers", async () => {
    const b = await get("synthetic_wallet");
    expect(b.summary.active).toBe(2);
    expect(b.summary.total).toBe(6);
    expect(b.summary.data_recency.map((m: { id: string }) => m.id)).toEqual(["recurring"]);
    expect(b.summary.missing_field.map((m: { id: string }) => m.id)).toEqual(["onboarding", "fee_tax", "balance"]);
    expect(b.cards.find((c: { id: string }) => c.id === "balance").detail).toContain("no balance_after field");
    expect(b.owner).toBeNull();
  });

  it("synthetic_alt: five modules need fields and channel shift needs code mapping", async () => {
    const b = await get("synthetic_alt");
    expect([b.summary.active, b.summary.total]).toEqual([0, 6]);
    expect(b.summary.missing_field.map((m: { id: string }) => m.id))
      .toEqual(["onboarding", "recurring", "fee_tax", "balance", "merchant_lapse"]);
    expect(b.summary.data_quality).toEqual([
      { id: "channel_shift", detail: "Channel and cash-out codes are not configured." },
    ]);
    expect(b.engineering_test_only).toBe(true);
    expect(b.owner).toBeNull();
  });

  it("synthetic_rich: the four original features are active", async () => {
    const b = await get("synthetic_rich");
    expect([b.summary.active, b.summary.total]).toEqual([4, 6]);
    expect(b.cards.filter((c: { blocker: unknown }) => c.blocker === null)).toHaveLength(4);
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
      "Primary-bank or wallet share",
      "Survival models and extra horizons",
      "Adaptive action selection",
    ]);
    for (const r of b.roadmap_not_built) expect(Object.keys(r).sort()).toEqual(["text", "title"]);
  });
});

describe("Data request export", () => {
  it("CSV and printable HTML: one row per blocked module, addressed to the owner, no customer data", async () => {
    const c = await signedIn("admin");
    const scope = { dataset: "synthetic_alt", asOf: DATES["synthetic_alt"]! };
    const csv = await (await routes.unlocksRequestCsv(c.req("/r.csv"), scope)).text();
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("module,blocker,fields,data needed,why (engine check),business question");
    expect(lines).toHaveLength(7); // header + six blocked modules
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

describe("Dataset capabilities", () => {
  it("includes every role, protects management counts, and omits previews and identifiers", async () => {
    const password = generatePassword();
    await (await signalStore()).createUser({
      username: "executive", display_name: "Test Head Office", role: "executive",
      ...hashPassword(password),
    });
    const executive = new Client("executive");
    expect((await executive.login(password)).status).toBe(200);
    const scope = { dataset: "synthetic_wallet", asOf: DATES["synthetic_wallet"]! };
    const admin = await signedIn("admin");
    const raw = await (await routes.capabilities(admin.req("/capabilities"), scope)).json();
    const exact = raw.features.find((feature: { id: string }) => feature.id === "channel_shift").customer_count.value;
    expect(exact).toBeGreaterThan(10);
    expect(exact % 5).not.toBe(0);
    for (const client of [await signedIn("viewer"), executive]) {
      const response = await routes.capabilities(client.req("/capabilities"), scope);
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(JSON.stringify(data)).not.toMatch(/C-\d{5}|synthetic_rich|preview|account_number/);
      expect(data.features.map((feature: { id: string }) => feature.id)).not.toContain("winback");
      expect(data.features.find((feature: { id: string }) => feature.id === "channel_shift")).toMatchObject({
        enabled: true,
        customer_count: { value: 5 * Math.round(exact / 5), suppressed: false },
      });
      expect(data.features.find((feature: { id: string }) => feature.id === "recurring").customer_count)
        .toEqual({ value: null, suppressed: true });
      expect(data.features.find((feature: { id: string }) => feature.id === "balance").blocker)
        .toMatchObject({ kind: "missing_field", fields: ["balance_after"] });
      expect((await routes.unlocks(client.req("/unlocks"), scope)).status).toBe(403);
      expect((await routes.unlocksRequestCsv(client.req("/request.csv"), scope)).status).toBe(403);
    }
  });

  it("names missing or unconfigured wallet fields on the alternate extract", async () => {
    const scope = { dataset: "synthetic_alt", asOf: DATES["synthetic_alt"]! };
    const rm = await signedIn("rm");
    const response = await routes.capabilities(rm.req("/capabilities"), scope);
    expect(response.status).toBe(200);
    expect((await response.json()).features).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "channel_shift", enabled: false, blocker: expect.objectContaining({ fields: ["channel"] }) }),
      expect.objectContaining({ id: "merchant_lapse", enabled: false, blocker: expect.objectContaining({ fields: ["payee_id"] }) }),
    ]));
  });
});
