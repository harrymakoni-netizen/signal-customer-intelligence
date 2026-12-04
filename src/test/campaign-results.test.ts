// @vitest-environment node
// Campaign results: what happened to a campaign's customers by a later data date, from engine outputs only.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { inHoldout } from "@/server/campaigns";
import { getAlerts, getRevenue } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
const LAUNCH = "2026-05-01";
const url = (rest: string) => `/api/v1/${DEMO.dataset}/${DEMO.asOf}${rest}`;

beforeAll(() => testUsers());
beforeEach(async () => {
  await freshStore();
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

async function create(body: Record<string, unknown>) {
  const v = await signedIn("viewer");
  const r = await routes.createCampaign(v.req(url("/campaigns"), { method: "POST", body }), DEMO);
  return { r, v };
}
const results = async (who: Awaited<ReturnType<typeof signedIn>>, id: string) =>
  routes.campaignResults(who.req(url(`/campaigns/${id}/results`)), { ...DEMO, id });

describe("campaign results", () => {
  it("measures who transacted again after the start date, rounded for Marketing, matching the engine", async () => {
    const { r, v } = await create({
      name: "At-risk win-back",
      criteria: { stage: "At risk" },
      launch_as_of: LAUNCH,
    });
    expect(r.status).toBe(201);
    const { campaign } = await r.json();
    expect(campaign.launch_as_of).toBe(LAUNCH);
    const res = await (await results(v, campaign.id)).json();
    expect(res.status).toBe("ok");
    expect(res.launch_as_of).toBe(LAUNCH);
    expect(res.results_as_of).toBe(DEMO.asOf);
    // Independent count from the engine's completed, customer-initiated activity dates.
    const activity = JSON.parse(readFileSync("outputs/engine/demo_bank/contact_activity.json", "utf8")) as {
      byPid: Record<string, string[]>;
    };
    const end = new Date(Date.parse(LAUNCH) + 30 * 86_400_000).toISOString().slice(0, 10);
    const [al, revB] = await Promise.all([
      getAlerts(DEMO.dataset, LAUNCH),
      getRevenue(DEMO.dataset, DEMO.asOf),
    ]);
    const members = al!.rows.filter((x) => x.stage === "At risk").map((x) => x.pid);
    const control = members.filter((p) => inHoldout(campaign, p));
    const tracked = members.filter((p) => revB!.byPid.has(p) && !inHoldout(campaign, p));
    const back = tracked.filter((p) => activity.byPid[p]?.some((d) => d > LAUNCH && d <= end));
    expect(res.days).toBe(30);
    expect(res.simulated).toBe(true);
    for (const [cell, raw] of [
      [res.targeted, members.length],
      [res.control, control.length],
      [res.tracked, tracked.length],
      [res.back, back.length],
    ] as const) {
      if (raw < 10) expect(cell.suppressed).toBe(true);
      else {
        expect(cell.value % 5).toBe(0);
        expect(Math.abs(cell.value - raw)).toBeLessThanOrEqual(2);
      }
    }
    const hidden = [back.length, tracked.length - back.length].some((count) => count > 0 && count < 10);
    if (tracked.length >= 10 && !hidden)
      expect(res.rate).toBeCloseTo(Math.round((1000 * back.length) / tracked.length) / 10, 5);
    else expect(res.rate).toBeNull();
    expect(campaign.holdout_pct).toBe(10);
    const expectedControl = members.filter((pid) =>
      createHash("sha256").update(`${campaign.id}:${pid}`).digest().readUInt32BE() % 100 < 10,
    );
    expect(control).toEqual(expectedControl);
    expect(res.by_stage.map((x: { stage: string }) => x.stage)).toEqual(["At risk"]);
    expect(JSON.stringify(res)).not.toMatch(/\bC-\d{5}\b/); // no customer identifiers for Marketing
  });

  it("compares the campaign group with its control group, and the control group is never a lead", async () => {
    const { r, v } = await create({
      name: "High value check-in",
      criteria: { tier: "High" },
      launch_as_of: LAUNCH,
    });
    const { campaign } = await r.json();
    const res = await (await results(v, campaign.id)).json();
    expect(res.status).toBe("ok");
    expect(res.holdout_pct).toBe(10);
    expect(res.control.value).toBeGreaterThan(0);
    // a rate that would reveal 1 to 9 people is hidden from Marketing, and then so is the effect
    if (res.control_rate === null) expect(res.lift_points).toBeNull();
    else expect(res.lift_points).toBeCloseTo(res.rate - res.control_rate, 0);
    for (const x of res.by_stage)
      if (x.back.suppressed && x.back.value === null) expect([null, 0]).toContain(x.rate);
    expect(res.follow_up.contacted.suppressed).toBe(true); // nobody contacted yet: 0 is under 10
    // the leads staff see at the start date exclude every control-group customer
    const sv = await signedIn("supervisor");
    const at = { dataset: DEMO.dataset, asOf: LAUNCH };
    const leads = await (
      await routes.campaigns(sv.req(`/api/v1/${at.dataset}/${at.asOf}/campaigns?leads=1`), at)
    ).json();
    expect(leads.leads.length).toBeGreaterThan(0);
    for (const l of leads.leads) expect(inHoldout(campaign, l.pid)).toBe(false);
  });

  it("a campaign started on the latest date waits for newer data", async () => {
    const { r, v } = await create({ name: "Starts now", criteria: { stage: "Dormant" } });
    const { campaign } = await r.json();
    expect(campaign.launch_as_of).toBe(DEMO.asOf);
    const res = await (await results(v, campaign.id)).json();
    expect(res.status).toBe("waiting");
    expect(res.later_dates).toEqual([]);
  });

  it("refuses a start date that is unknown or after the date being viewed", async () => {
    for (const d of ["2026-06-15", "2027-01-01"]) {
      const { r } = await create({
        name: "Bad date",
        criteria: { stage: "Dormant" },
        launch_as_of: d,
      });
      expect(r.status).toBe(400);
    }
  });

  it("IT cannot see campaign results", async () => {
    const { r } = await create({
      name: "Any",
      criteria: { stage: "Dormant" },
      launch_as_of: LAUNCH,
    });
    const { campaign } = await r.json();
    const admin = await signedIn("admin");
    expect((await results(admin, campaign.id)).status).toBe(403);
  });
});
