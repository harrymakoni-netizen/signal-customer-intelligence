// @vitest-environment node
// Final round, Run 1: revenue, tier, alerts and time to churn through the API; the definitions IT can edit.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const SAMPLE = { dataset: "demo_bank", asOf: "2026-07-31" };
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

describe("revenue and alerts", () => {
  it("revenue aggregates carry the honest label and no customer rows", async () => {
    const c = await signedIn("viewer");
    const r = await (await routes.revenue(c.req("/r"), SAMPLE)).json();
    expect(r.label).toBe("Estimated fee revenue; excludes interest, balances and float.");
    expect(r.totals.arpu_usd).toBeGreaterThan(0);
    expect(r.outcome_date_for_band_rates).toBe("2026-05-01"); // an earlier date whose 90-day outcome is complete
    expect(r.actual_fees_plausible).toBe(true); // linked synthetic service fees
    expect(r).not.toHaveProperty("customers");
    expect(JSON.stringify(r)).not.toMatch(/C-\d{5}/);
  });

  it("a sample customer gets revenue, tier, alert stage and time to churn", async () => {
    const c = await signedIn("rm");
    const a = await (await routes.alerts(c.req("/a?size=1"), SAMPLE)).json();
    const pid = a.rows[0].pid;
    const res = await routes.customer(c.req(`/c/${pid}`), { ...SAMPLE, pid });
    expect(res.status).toBe(200);
    const b = await res.json();
    expect(b.money.estimated_revenue_usd).toBeGreaterThanOrEqual(0);
    expect(["High", "Mid", "Standard"]).toContain(b.money.tier);
    expect(b.money.threshold_days).toBe(90);
    expect(b.money.time_to_churn_text).toMatch(
      /^Of customers like this one, \d+% were still silent 90 more days later\.$/,
    );
    const hz = b.money.time_to_churn_horizons as {
      days: number;
      share: number | null;
      text: string;
    }[];
    expect(hz.map((h) => h.days)).toEqual([30, 60, 90]);
    for (const h of hz)
      expect(h.text).toMatch(
        h.share === null
          ? new RegExp(`^Not enough similar customers to say for ${h.days} more days\\.$`)
          : new RegExp(
              `^Of customers like this one, \\d+% were still silent ${h.days} more days later\\.$`,
            ),
      );
    const shares = hz.map((h) => h.share);
    if (shares.every((x) => x !== null))
      expect(shares[0]! >= shares[1]! && shares[1]! >= shares[2]!).toBe(true);
    expect(b.alert.stage).toBe(a.rows[0].stage);
    expect(b.meta.engineering_test_only).toBe(true);
    expect(typeof b.person.display_name).toBe("string");
  });

  it("alerts filter by stage and new, most urgent first", async () => {
    const c = await signedIn("supervisor");
    const all = await (await routes.alerts(c.req("/a?size=200"), SAMPLE)).json();
    expect(Object.keys(all.stages)).toEqual(["Early warning", "At risk", "Dormant"]);
    expect(all.rows[0].stage).toBe("At risk");
    const risk = await (await routes.alerts(c.req("/a?stage=At%20risk&size=50"), SAMPLE)).json();
    expect(
      risk.rows.every(
        (r: { stage: string; days_to_dormancy: number }) =>
          r.stage === "At risk" && r.days_to_dormancy <= 30,
      ),
    ).toBe(true);
    const fresh = await (await routes.alerts(c.req("/a?new=true&size=50"), SAMPLE)).json();
    expect(fresh.rows.every((r: { new: boolean }) => r.new)).toBe(true);
    expect((await routes.alerts(c.req("/a?size=999"), SAMPLE)).status).toBe(400);
  });

  it("the demo bank carries synthetic names, officers, account types and service issues", async () => {
    const c = await signedIn("rm");
    const pid = "C-02392";
    const b = await (await routes.customer(c.req(`/c/${pid}`), { ...DEMO, pid })).json();
    expect(b.person.display_name).toMatch(/^\S+ \S+$/);
    expect(b.person.relationship_officer).toBeTruthy();
    expect(b.person.account_type).toBeTruthy();
    expect(Array.isArray(b.service_issues)).toBe(true);
    expect(b.service_issues.length).toBeGreaterThan(0);
    expect(b.service_issues[0]).toHaveProperty("resolved");
  });
});

describe("definitions (IT edits thresholds, tariffs and the ZiG rate)", () => {
  it("everyone signed in can read; only the IT administrator can change, with CSRF", async () => {
    const v = await signedIn("viewer");
    const d = await (await routes.getDefinitions(v.req("/d"))).json();
    expect(d.effective.dormancy.by_account_type).toEqual({
      current: 90,
      savings: 180,
      "tobacco farmers": 360,
    });
    expect(d.effective.tariffs.rules.length).toBeGreaterThan(10);
    const put = (c: Awaited<ReturnType<typeof signedIn>>, body: unknown, csrf = true) =>
      routes.putDefinitions(c.req("/d", { method: "PUT", body, csrf }));
    expect((await put(v, { revenue: { zig_per_usd: 30 } })).status).toBe(403);
    const it_ = await signedIn("admin");
    expect((await put(it_, { revenue: { zig_per_usd: 30 } }, false)).status).toBe(403); // no CSRF token
    expect((await put(it_, { revenue: { zig_per_usd: -1 } })).status).toBe(400);
    expect((await put(it_, { dormancy: { by_account_type: { savings: 365 } } })).status).toBe(200);
    const after = await (await routes.getDefinitions(v.req("/d"))).json();
    expect(after.effective.dormancy.by_account_type).toEqual({ savings: 365 }); // the edited table replaces the seed
    expect(after.effective.dormancy.default_days).toBe(90);
  });
});

describe("alert stages by days silent (part D)", () => {
  it("each alert sits at a third and two-thirds of the customer's own threshold, with real day counts", async () => {
    const c = await signedIn("supervisor");
    const seen = new Set<number>();
    for (const ds of [
      { dataset: "demo_bank", asOf: "2026-07-31" },
      { dataset: "demo_bank", asOf: "2026-07-31" },
    ]) {
      const a = await (await routes.alerts(c.req("/a?size=200"), ds)).json();
      for (const r of a.rows as {
        stage: string;
        days_silent: number;
        threshold_days: number;
        days_to_dormancy: number;
      }[]) {
        seen.add(r.threshold_days);
        const early = Math.round(r.threshold_days / 3);
        const risk = Math.round((2 * r.threshold_days) / 3);
        if (r.stage === "Early warning")
          expect(r.days_silent >= early && r.days_silent < risk).toBe(true);
        if (r.stage === "At risk")
          expect(r.days_silent >= risk && r.days_silent < r.threshold_days).toBe(true);
        if (r.stage === "Dormant") expect(r.days_silent >= r.threshold_days).toBe(true);
        expect(r.days_to_dormancy).toBe(Math.max(r.threshold_days - r.days_silent, 0));
      }
    }
    expect(seen.has(90)).toBe(true);
  });
});
