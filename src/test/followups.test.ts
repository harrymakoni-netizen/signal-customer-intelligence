// @vitest-environment node
// Follow-ups (contact log): staff record contacts they made, SIGNAL sends nothing; scope, privacy and audit hold.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getWorklist } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
const url = (rest: string) => `/api/v1/${DEMO.dataset}/${DEMO.asOf}${rest}`;
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

beforeAll(() => testUsers());
beforeEach(async () => {
  await freshStore();
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

const pidOf = async () => (await getWorklist(DEMO.dataset, DEMO.asOf))!.rows[0]!.pid;
async function log(who: Awaited<ReturnType<typeof signedIn>>, body: Record<string, unknown>) {
  return routes.logFollowUp(who.req(url("/followups"), { method: "POST", body }), DEMO);
}

describe("follow-ups", () => {
  it("a Relationship Manager logs a contact and sees it with the next follow-up date", async () => {
    const rm = await signedIn("rm");
    const pid = await pidOf();
    const r = await log(rm, {
      pid,
      channel: "call",
      outcome: "call_back",
      note: "Asked me to ring Friday",
      next_follow_up: tomorrow(),
    });
    expect(r.status).toBe(201);
    const h = await (
      await routes.customerFollowUps(rm.req(url(`/followups/customer/${pid}`)), { ...DEMO, pid })
    ).json();
    expect(h.follow_ups).toHaveLength(1);
    expect(h.follow_ups[0]).toMatchObject({ channel: "call", outcome: "call_back", done: false });
    expect(h.note).toMatch(/SIGNAL sends nothing/);
    const due = await (await routes.followUpsView(rm.req(url("/followups?view=due")), DEMO)).json();
    expect(due.total).toBe(1);
    expect(due.follow_ups[0].next_follow_up).toBe(tomorrow());
  });

  it("a later contact closes the earlier open follow-up, and a follow-up can be marked done", async () => {
    const rm = await signedIn("rm");
    const pid = await pidOf();
    await log(rm, { pid, channel: "call", outcome: "no_answer", next_follow_up: tomorrow() });
    await log(rm, { pid, channel: "message", outcome: "reached", next_follow_up: tomorrow() });
    let due = await (await routes.followUpsView(rm.req(url("/followups?view=due")), DEMO)).json();
    expect(due.total).toBe(1);
    expect(due.follow_ups[0].channel).toBe("message");
    const done = await routes.doneFollowUp(
      rm.req(url(`/followups/${due.follow_ups[0].id}/done`), { method: "POST" }),
      { ...DEMO, id: due.follow_ups[0].id },
    );
    expect(done.status).toBe(200);
    due = await (await routes.followUpsView(rm.req(url("/followups?view=due")), DEMO)).json();
    expect(due.total).toBe(0);
  });

  it("refuses bad input: unknown channel, a date in the past, an unknown customer", async () => {
    const rm = await signedIn("rm");
    const pid = await pidOf();
    expect((await log(rm, { pid, channel: "fax", outcome: "reached" })).status).toBe(400);
    expect(
      (await log(rm, { pid, channel: "call", outcome: "reached", next_follow_up: "2020-01-01" }))
        .status,
    ).toBe(400);
    expect((await log(rm, { pid: "C-99999", channel: "call", outcome: "reached" })).status).toBe(
      404,
    );
  });

  it("only Relationship and Branch Managers log or read contacts; Marketing and Head Office see totals only", async () => {
    const pid = await pidOf();
    const rm = await signedIn("rm");
    await log(rm, { pid, channel: "email", outcome: "interested", note: "secret wording" });
    for (const role of ["viewer", "admin"] as const) {
      const u = await signedIn(role);
      expect((await log(u, { pid, channel: "call", outcome: "reached" })).status).toBe(403);
      expect(
        (await routes.customerFollowUps(u.req(url(`/followups/customer/${pid}`)), { ...DEMO, pid }))
          .status,
      ).toBe(403);
      expect((await routes.followUpsView(u.req(url("/followups?view=due")), DEMO)).status).toBe(
        403,
      );
    }
    for (const role of ["viewer"] as const) {
      const u = await signedIn(role);
      const r = await routes.followUpsView(u.req(url("/followups?view=summary")), DEMO);
      expect(r.status).toBe(200);
      const text = await r.text();
      expect(text).not.toMatch(/\bC-\d{5}\b/);
      expect(text).not.toMatch(/secret wording/);
      expect(JSON.parse(text).total.suppressed).toBe(true); // one contact is under 10
    }
    const sv = await signedIn("supervisor");
    expect((await routes.followUpsView(sv.req(url("/followups?view=summary")), DEMO)).status).toBe(
      403,
    );
  });

  it("is audited without the note text", async () => {
    const rm = await signedIn("rm");
    const pid = await pidOf();
    await log(rm, { pid, channel: "visit", outcome: "reached", note: "private words here" });
    const admin = await signedIn("admin");
    const a = await (await routes.auditLog(admin.req("/l?event=followup_logged"))).json();
    expect(a.events).toHaveLength(1);
    expect(a.events[0].pid).toBe(pid);
    expect(JSON.stringify(a.events[0])).not.toMatch(/private words here/);
    expect(a.events[0].details).toMatch(/visit/);
  });

  it("campaign results count contacts and outcomes recorded since the campaign was created", async () => {
    const v = await signedIn("viewer");
    const made = await (
      await routes.createCampaign(
        v.req(url("/campaigns"), {
          method: "POST",
          body: {
            name: "Call the quiet ones",
            criteria: { stage: "At risk" },
            launch_as_of: "2026-05-01",
            channel: "call",
            message: "Hello, we noticed you have been quiet and wanted to check in.",
          },
        }),
        DEMO,
      )
    ).json();
    expect(made.campaign).toMatchObject({ channel: "call" });
    expect(made.campaign.message).toMatch(/check in/);
    const res = await (
      await routes.campaignResults(v.req(url(`/campaigns/${made.campaign.id}/results`)), {
        ...DEMO,
        id: made.campaign.id,
      })
    ).json();
    expect(res.status).toBe("ok");
    expect(res.follow_up.by_outcome.map((o: { outcome: string }) => o.outcome)).toContain(
      "interested",
    );
  });
});
