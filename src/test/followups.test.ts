// @vitest-environment node
// Follow-ups (contact log): staff record contacts they made, SIGNAL sends nothing; scope, privacy and audit hold.
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getRevenue, getWorklist } from "@/server/engine-data";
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
afterEach(() => setClockForTests());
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

describe("simulated contact limits and outcomes", () => {
  const message = "Hello, is there anything we can help you with?";
  const at = (instant: string) => setClockForTests(() => Date.parse(instant));
  const simulated = async (pid: string, who?: Awaited<ReturnType<typeof signedIn>>) =>
    log(who ?? (await signedIn("rm")), {
      pid,
      channel: "whatsapp",
      outcome: "sent",
      simulated: true,
      message_text: message,
    });

  for (const [time, expected] of [
    ["20:59", 201],
    ["21:00", 409],
    ["06:59", 409],
    ["07:00", 201],
  ] as const) {
    it(`enforces the quiet-hour boundary at ${time} CAT`, async () => {
      at(`2026-07-01T${time}:00+02:00`);
      const response = await simulated(await pidOf());
      expect(response.status).toBe(expected);
      if (expected === 201)
        expect((await response.json()).follow_up).toMatchObject({
          simulated: true,
          message_text: message,
          contacted_at_cat: `2026-07-01T${time}:00.000+02:00`,
          contacted_at: new Date(Date.parse(`2026-07-01T${time}:00+02:00`)).toISOString(),
        });
      else expect((await response.json()).error).toContain("Quiet hours");
    });
  }

  it("blocks on day six and permits exactly seven elapsed days", async () => {
    const pid = await pidOf();
    at("2026-07-01T10:00:00+02:00");
    expect((await simulated(pid)).status).toBe(201);
    at("2026-07-07T10:00:00+02:00");
    const early = await simulated(pid);
    expect(early.status).toBe(409);
    expect((await early.json()).error).toMatch(/within seven days/);
    at("2026-07-08T10:00:00+02:00");
    expect((await simulated(pid)).status).toBe(201);
  });

  it("blocks simulated contact after opt-out but flags a real contact already made", async () => {
    const pid = await pidOf();
    at("2026-07-01T10:00:00+02:00");
    const rm = await signedIn("rm");
    expect((await log(rm, { pid, channel: "call", outcome: "opt_out" })).status).toBe(201);
    at("2026-07-09T22:00:00+02:00");
    const blocked = await simulated(pid);
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).error).toContain("Customer asked not to be contacted");
    const actual = await log(await signedIn("rm"), {
      pid,
      channel: "call",
      outcome: "reached",
      note: "Customer answered",
    });
    expect(actual.status).toBe(201);
    const { follow_up } = await actual.json();
    expect(follow_up).toMatchObject({ simulated: false, responded: true });
    expect(follow_up.outside_contact_limits).toHaveLength(2);
    expect(follow_up.outside_contact_limits.join(" ")).toMatch(
      /asked not to be contacted.*Quiet hours/,
    );
  });

  it("blocks a concurrent simulated send and keeps message or note text out of audit", async () => {
    at("2026-07-01T10:00:00+02:00");
    const rm = await signedIn("rm");
    const pid = await pidOf();
    const responses = await Promise.all([simulated(pid, rm), simulated(pid, rm)]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    const admin = await signedIn("admin");
    const audit = await (await routes.auditLog(admin.req("/l?event=followup_logged"))).json();
    expect(audit.events).toHaveLength(1);
    expect(JSON.stringify(audit.events)).not.toContain(message);
    expect(
      (
        await log(rm, {
          pid,
          channel: "message",
          outcome: "reached",
          message_text: `Account ${pid}`,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await log(rm, {
          pid,
          channel: "message",
          outcome: "reached",
          message_text: "a".repeat(601),
        })
      ).status,
    ).toBe(400);
  });

  it("reports returned and pending contacts from the engine and keeps management totals private", async () => {
    at("2026-07-31T12:00:00+02:00");
    const activity = JSON.parse(
      readFileSync("outputs/engine/demo_bank/contact_activity.json", "utf8"),
    ) as {
      byPid: Record<string, string[]>;
    };
    const start = "2026-05-01";
    const end = "2026-05-31";
    const returned = Object.keys(activity.byPid).find(
      (pid) =>
        activity.byPid[pid]?.includes("2026-05-12") &&
        activity.byPid[pid]?.every((d) => d <= start || d === "2026-05-12" || d > end),
    )!;
    const pending = Object.keys(activity.byPid).find(
      (pid) =>
        pid !== returned && activity.byPid[pid]?.every((d) => d <= "2026-07-24" || d > DEMO.asOf),
    )!;
    const rm = await signedIn("rm");
    for (const [pid, date] of [
      [returned, start],
      [pending, "2026-07-24"],
    ])
      expect(
        (
          await log(rm, {
            pid,
            channel: "call",
            outcome: "interested",
            contacted_at: `${date}T10:00:00+02:00`,
          })
        ).status,
      ).toBe(201);
    const u = url("/followups?view=winback");
    const data = await (await routes.followUpsView(rm.req(u), DEMO)).json();
    expect(data.contacted.value).toBe(2);
    expect(data.returned.value).toBe(1);
    const revenue = (await getRevenue(DEMO.dataset, DEMO.asOf))?.byPid.get(
      returned,
    )?.estimated_revenue_usd;
    expect(data.yearly_fee_usd.value).toBe(revenue == null ? null : Math.round(revenue));
    expect(data.contacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pid: returned,
          return_status: "returned",
          returned_on: "2026-05-12",
        }),
        expect.objectContaining({ pid: pending, return_status: "pending", returned_on: null }),
      ]),
    );
    const viewer = await signedIn("viewer");
    expect((await routes.followUpsView(viewer.req(u), DEMO)).status).toBe(403);
    const report = await (
      await routes.followUpsView(viewer.req(url("/followups?view=summary")), DEMO)
    ).json();
    expect(report.returned).toEqual({ value: null, suppressed: true });
    expect(report.yearly_fee_usd).toEqual({ value: null, suppressed: true });
    expect(JSON.stringify(report)).not.toContain(returned);
  });
});
