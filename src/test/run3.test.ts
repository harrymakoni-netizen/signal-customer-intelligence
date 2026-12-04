// @vitest-environment node
// Run 3: reports, campaign lists and leads, Ask SIGNAL for managers (mocked Gemini, no key, no network),
// "unusual for them" explanations, and the portfolio limit on every AI customer route.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as routes from "@/server/routes";
import { setAiClientForTests, type AiClient, type AiResponse } from "@/server/ai/client";
import { asksForCustomers, reportCallTemplate } from "@/server/ai/ask-reports";
import { resetAiForTests } from "@/server/ai/service";
import { getDirectory, getRevenue, getTrends } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
const SAMPLE = { dataset: "demo_bank", asOf: "2026-07-31" };
const url = (ds: typeof DEMO, rest: string) => `/api/v1/${ds.dataset}/${ds.asOf}${rest}`;

beforeAll(() => {
  testUsers();
});
beforeEach(async () => {
  await freshStore();
  resetAiForTests();
  vi.stubEnv("SIGNAL_AI_PROVIDER", "gemini");
  vi.stubEnv("DEMO_MODE", undefined);
  process.env["SIGNAL_AI_ENABLED"] = "true";
  delete process.env["GEMINI_API_KEY"];
});
afterEach(() => {
  setAiClientForTests(null);
  vi.unstubAllEnvs();
});
afterAll(async () => {
  delete process.env["SIGNAL_AI_ENABLED"];
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

function mock(responses: Partial<AiResponse>[]) {
  const client: AiClient = {
    async generate() {
      const r = responses.shift() ?? responses.at(-1) ?? {};
      return { text: "", functionCalls: [], tokensIn: 10, tokensOut: 5, ...r };
    },
  };
  setAiClientForTests(client);
}
async function setScope(user: string, scope: { branch: string | null; officer: string | null }) {
  const admin = await signedIn("admin");
  const me = await (await routes.me((await signedIn(user)).req("/me"))).json();
  const r = await routes.putUserScope(admin.req("/s", { method: "PUT", body: scope }), me.user.id);
  expect(r.status).toBe(200);
}

describe("reports", () => {
  it("revenue report for the Marketing Head matches the engine totals", async () => {
    const v = await signedIn("viewer");
    const r = await routes.report(v.req(url(SAMPLE, "/reports/revenue")), {
      ...SAMPLE,
      kind: "revenue",
    });
    expect(r.status).toBe(200);
    const b = await r.json();
    const rev = (await getRevenue(SAMPLE.dataset, SAMPLE.asOf))!.summary.totals;
    expect(b.totals.active_customers).toBe(rev.active_customers.value);
    expect(
      Math.abs(b.totals.estimated_revenue_usd - rev.estimated_revenue_usd.value!),
    ).toBeLessThanOrEqual(1000);
    expect(b.notes[0]).toBe("Estimated fee revenue; excludes interest, balances and float.");
    expect(JSON.stringify(b)).not.toMatch(/C-\d{5}/);
  });

  it("a Branch Manager's revenue and worklist reports cover their branch only", async () => {
    const v = await signedIn("viewer");
    const all = await (
      await routes.report(v.req(url(SAMPLE, "/reports/worklist")), { ...SAMPLE, kind: "worklist" })
    ).json();
    await setScope("supervisor", { branch: "Gweru", officer: null });
    const s = await signedIn("supervisor");
    const mine = await (
      await routes.report(s.req(url(SAMPLE, "/reports/worklist")), { ...SAMPLE, kind: "worklist" })
    ).json();
    expect(mine.rows.map((r: { group: string }) => r.group)).toEqual(["Gweru"]);
    expect(mine.totals.all).toBeLessThan(all.totals.all);
    expect(mine.notes[0]).toBe("Your own customers, exact counts.");
  });

  it("dormancy report starts after the sparse months and follows one group", async () => {
    const v = await signedIn("viewer");
    const b = await (
      await routes.report(v.req(url(SAMPLE, "/reports/dormancy?segment=SME")), {
        ...SAMPLE,
        kind: "dormancy",
      })
    ).json();
    expect(b.subtitle).toBe("SME segment");
    const source = (await getTrends(SAMPLE.dataset)) as { first_full_month?: string };
    expect(b.rows[0].month >= String(source.first_full_month)).toBe(true);
    expect(
      b.rows.every(
        (r: { churn_rate: number | null }) =>
          r.churn_rate === null || (r.churn_rate >= 0 && r.churn_rate <= 1),
      ),
    ).toBe(true);
  });

  it("CSV export carries the title, notes and source, with no spreadsheet formulas", async () => {
    const v = await signedIn("viewer");
    const r = await routes.report(v.req(url(SAMPLE, "/reports/worklist?format=csv")), {
      ...SAMPLE,
      kind: "worklist",
    });
    expect(r.headers.get("content-type")).toContain("text/csv");
    const t = await r.text();
    expect(t.startsWith("# Worklist summary")).toBe(true);
    expect(t).toContain("# Source: SIGNAL engine");
    expect(t.split("\n").some((l) => /^[=+@]/.test(l))).toBe(false);
  });

  it("rejects bad filters and refuses the IT Administrator", async () => {
    const v = await signedIn("viewer");
    expect(
      (
        await routes.report(v.req(url(SAMPLE, "/reports/revenue?segment=%3Cscript%3E")), {
          ...SAMPLE,
          kind: "revenue",
        })
      ).status,
    ).toBe(400);
    expect(
      (await routes.report(v.req(url(SAMPLE, "/reports/nope")), { ...SAMPLE, kind: "nope" })).status,
    ).toBe(404);
    const it_ = await signedIn("admin");
    expect(
      (await routes.report(it_.req(url(SAMPLE, "/reports/revenue")), { ...SAMPLE, kind: "revenue" }))
        .status,
    ).toBe(403);
  });
});

describe("campaign lists", () => {
  it("Marketing creates by criteria and sees only a rounded count; RMs see their own matching leads", async () => {
    const dir = await getDirectory("demo_bank");
    const officer = [
      ...new Set([...dir.byPid.values()].map((p) => p.relationship_officer!)),
    ].sort()[0]!;
    await setScope("rm", { branch: null, officer });
    const v = await signedIn("viewer");
    const c = await routes.createCampaign(
      v.req(url(DEMO, "/campaigns"), {
        method: "POST",
        body: { name: "SME check-in", criteria: { segment: "SME" } },
      }),
      DEMO,
    );
    expect(c.status).toBe(201);
    const vl = await (await routes.campaigns(v.req(url(DEMO, "/campaigns?leads=1")), DEMO)).json();
    expect(vl.leads).toBeUndefined();
    const size = vl.campaigns[0].size;
    expect(size.suppressed || size.value % 5 === 0).toBe(true);

    const rm = await signedIn("rm");
    const rl = await (await routes.campaigns(rm.req(url(DEMO, "/campaigns?leads=1")), DEMO)).json();
    expect(rl.leads.length).toBeGreaterThan(0);
    for (const l of rl.leads) {
      expect(l.person.relationship_officer).toBe(officer);
      expect(l.person.segment).toBe("SME");
      expect(l.campaigns).toContain("SME check-in");
    }
    const w = await (
      await routes.worklist(rm.req(url(DEMO, "/worklist?enrich=1&size=200")), DEMO)
    ).json();
    const tagged = w.rows.filter((r: { campaigns: string[] }) => r.campaigns.length);
    expect(tagged.every((r: { person: { segment: string } }) => r.person.segment === "SME")).toBe(
      true,
    );
  });

  it("only the Marketing Head can create or close a campaign; empty criteria are refused", async () => {
    const rm = await signedIn("rm");
    const body = { name: "Not mine", criteria: { tier: "High" } };
    expect(
      (await routes.createCampaign(rm.req(url(DEMO, "/campaigns"), { method: "POST", body }), DEMO))
        .status,
    ).toBe(403);
    const v = await signedIn("viewer");
    expect(
      (
        await routes.createCampaign(
          v.req(url(DEMO, "/campaigns"), { method: "POST", body: { name: "Empty", criteria: {} } }),
          DEMO,
        )
      ).status,
    ).toBe(400);
    const made = await (
      await routes.createCampaign(v.req(url(DEMO, "/campaigns"), { method: "POST", body }), DEMO)
    ).json();
    const cl = await routes.closeCampaign(
      v.req(url(DEMO, `/campaigns/${made.campaign.id}/close`), { method: "POST" }),
      { ...DEMO, id: made.campaign.id },
    );
    expect(cl.status).toBe(200);
    const after = await (await routes.campaigns(v.req(url(DEMO, "/campaigns")), DEMO)).json();
    expect(after.campaigns[0].active).toBe(false);
  });
});

describe("Ask SIGNAL for managers", () => {
  const ask = async (user: string, question: string) =>
    routes.aiAskReports(
      (await signedIn(user)).req(url(SAMPLE, "/ai/ask-reports"), {
        method: "POST",
        body: { question },
      }),
      SAMPLE,
    );

  it("Gemini picks the report; the figures in the answer are the report's own", async () => {
    mock([{ functionCalls: [{ name: "get_revenue_at_risk", args: { branch: "Harare Main" } }] }]);
    const b = await (await ask("viewer", "How much fee revenue is at risk in Harare Main?")).json();
    expect(b.report_kind).toBe("revenue");
    expect(b.filters).toEqual({ branch: "Harare Main" });
    expect(b.source).toBe("ai");
    const risk = b.report.totals.revenue_at_risk_usd as number;
    expect(b.answer).toContain(`US$${risk.toLocaleString("en-US")}`);
  });

  it("an invalid function call falls back to the keyword template", async () => {
    mock([{ functionCalls: [{ name: "get_revenue_at_risk", args: { branch: "Atlantis" } }] }]);
    const b = await (await ask("viewer", "What is the churn trend for SME customers?")).json();
    expect(b.source).toBe("template");
    expect(b.report_kind).toBe("dormancy");
    expect(b.filters).toEqual({ segment: "SME" });
  });

  it("refuses customer-level questions for the Marketing Head and IT; Relationship Managers cannot use it", async () => {
    mock([{ functionCalls: [] }]);
    for (const u of ["viewer", "admin"]) {
      const b = await (await ask(u, "List the top customers at risk in Gweru")).json();
      expect(b.refused).toBe(true);
      expect(b.report).toBeUndefined();
    }
    expect((await ask("rm", "How is churn moving?")).status).toBe(200); // RM: answered for their portfolio
    expect(asksForCustomers("How much revenue is at risk?")).toBe(false);
    expect(asksForCustomers("show C-01234")).toBe(true);
  });

  it("still answers from the reports by keywords when the AI switch is off (nothing sent to Gemini)", async () => {
    process.env["SIGNAL_AI_ENABLED"] = "false";
    const b = await (await ask("viewer", "How much fee revenue is at risk?")).json();
    expect(b.source).toBe("template");
    expect(b.report_kind).toBe("revenue");
  });

  it("template routing reads report words and exact names", () => {
    const o = {
      segments: ["SME", "Retail"],
      branches: ["Gweru"],
      currencies: ["USD", "ZWG"],
      months: [],
    };
    expect(reportCallTemplate("fee revenue lost in Gweru", o)).toEqual({
      kind: "revenue",
      filters: { branch: "Gweru" },
    });
    expect(reportCallTemplate("how many to contact, Retail", o)).toEqual({
      kind: "worklist",
      filters: { segment: "Retail" },
    });
    expect(reportCallTemplate("dormancy in zwg accounts", o)).toEqual({
      kind: "dormancy",
      filters: { currency: "ZWG" },
    });
  });
});

describe("AI customer routes respect the portfolio", () => {
  it("case note, outreach and unusual explanation refuse a customer outside the portfolio", async () => {
    const dir = await getDirectory("demo_bank");
    const officer = [
      ...new Set([...dir.byPid.values()].map((p) => p.relationship_officer!)),
    ].sort()[0]!;
    const outside = [...dir.byPid.entries()].find(
      ([, p]) => p.relationship_officer !== officer,
    )![0];
    await setScope("rm", { branch: null, officer });
    const rm = await signedIn("rm");
    mock([{ text: "x" }]);
    const p = { ...DEMO, pid: outside };
    expect((await routes.aiCaseNote(rm.req(url(DEMO, `/ai/case-note/${outside}`)), p)).status).toBe(
      403,
    );
    expect((await routes.aiUnusual(rm.req(url(DEMO, `/ai/unusual/${outside}`)), p)).status).toBe(
      403,
    );
    expect(
      (
        await routes.aiOutreach(
          rm.req(url(DEMO, `/ai/outreach/${outside}`), { method: "POST", body: {} }),
          p,
        )
      ).status,
    ).toBe(403);
  });

  it("the unusual explanation is grounded and jargon-free, else the template", async () => {
    const w = await (
      await routes.worklist(
        (await signedIn("supervisor")).req(url(DEMO, "/worklist?size=50&action=Help")),
        DEMO,
      )
    ).json();
    const r = w.rows.find((x: { med_gap: number | null }) => x.med_gap !== null);
    mock([{ text: "The model gives a high score." }, { text: "Their probability is 0.99." }]);
    const b = await (
      await routes.aiUnusual(
        (await signedIn("supervisor")).req(url(DEMO, `/ai/unusual/${r.pid}`)),
        { ...DEMO, pid: r.pid },
      )
    ).json();
    expect(b.source).toBe("template");
    expect(b.explanation).toContain("silent for");
    expect(b.explanation).not.toMatch(/model|score|probability/i);
  });
});

describe("Ask SIGNAL does not force a report onto small talk", () => {
  const ask = async (user: string, question: string) =>
    (
      await routes.aiAskReports(
        (await signedIn(user)).req(url(SAMPLE, "/ai/ask-reports"), {
          method: "POST",
          body: { question },
        }),
        SAMPLE,
      )
    ).json();

  it("greetings, thanks and frustration get a friendly reply with examples, not a report", async () => {
    process.env["SIGNAL_AI_ENABLED"] = "false"; // the keyword router
    for (const q of ["Hie", "hello there", "thanks", "Wtf", "what is the weather"]) {
      const b = await ask("rm", q);
      expect(b.report_kind, q).toBeNull();
      expect(b.report, q).toBeUndefined();
      expect(b.answer, q).toMatch(
        /going dormant, high-risk customers, alert stages.*how many customers to contact/,
      );
      expect(b.answer, q).toMatch(/- How many of my customers are high-risk this month\?/);
    }
    expect((await ask("viewer", "hi")).answer).toMatch(/^Hello! I'm SIGNAL's assistant/);
    expect((await ask("viewer", "thanks")).answer).toMatch(/^You're welcome!/);
    expect((await ask("viewer", "wtf")).answer).toMatch(/^Sorry, I didn't catch that/);
  });

  it("real questions still get their report", async () => {
    process.env["SIGNAL_AI_ENABLED"] = "false";
    expect((await ask("viewer", "How is churn moving?")).report_kind).toBe("dormancy");
    expect((await ask("viewer", "fee revenue at risk")).report_kind).toBe("revenue");
    expect((await ask("rm", "who should I call this week")).report_kind).toBe("worklist");
  });

  it("Gemini can choose no_report, and an invalid choice falls back to the keywords", async () => {
    process.env["SIGNAL_AI_ENABLED"] = "true";
    mock([{ functionCalls: [{ name: "no_report", args: {} }] }]);
    const b = await ask("viewer", "Hie");
    expect(b.report_kind).toBeNull();
    expect(b.source).toBe("ai");
    expect(b.answer).toMatch(/^Hello!/);
  });
});
