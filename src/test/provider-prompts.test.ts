// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { aiConfigured, aiModel, generate } from "@/server/ai/client";
import { caseFacts } from "@/server/ai/facts";
import { unusualCheck, unusualRequest } from "@/server/ai/features";
import { groundingCheck } from "@/server/ai/grounding";
import { AI_BADGE, resetAiForTests } from "@/server/ai/service";
import { getWorklist } from "@/server/engine-data";
import { buildReport } from "@/server/reports";
import * as routes from "@/server/routes";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };

beforeEach(async () => {
  vi.stubEnv("SIGNAL_AI_ENABLED", "true");
  vi.stubEnv("SIGNAL_AI_PROVIDER", "simulator");
  vi.stubEnv("DEMO_MODE", undefined);
  resetAiForTests();
  testUsers();
  await freshStore();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(closeTestStores);

async function helpCase() {
  const worklist = (await getWorklist(DEMO.dataset, DEMO.asOf))!;
  return worklist.rows.find((row) => row.action === "Help")!;
}

describe("provider routing", () => {
  it("defaults to CAIMEX, routes by task, and sends no request without its builder", async () => {
    vi.stubEnv("SIGNAL_AI_PROVIDER", undefined);
    vi.stubEnv("CAIMEX_BASE_URL", "https://example.invalid");
    vi.stubEnv("CAIMEX_MODEL_SMALL", "test-small-route");
    vi.stubEnv("CAIMEX_MODEL_STRONG", "test-strong-route");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(aiModel("outreach")).toBe("test-small-route");
    expect(aiModel("briefing")).toBe("test-strong-route");
    expect(aiConfigured()).toBe(false);
    await expect(generate("diagnostic", { system: "Reply OK", prompt: "OK" })).rejects.toThrow(
      /awaiting setup/,
    );
    const row = await helpCase();
    const rm = await signedIn("rm");
    const reply = await (
      await routes.aiUnusual(rm.req("/unusual"), { ...DEMO, pid: row.pid })
    ).json();
    expect(reply).toMatchObject({
      source: "template",
      label: "AI unavailable, showing standard text",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("provides deterministic, offline usage and restricts the audit summary to IT", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    const input = { system: "Reply OK", prompt: "OK" };
    expect(await generate("diagnostic", input)).toEqual(await generate("diagnostic", input));
    const row = await helpCase();
    const rm = await signedIn("rm");
    await routes.aiUnusual(rm.req("/unusual"), { ...DEMO, pid: row.pid });
    expect((await routes.aiStatus(rm.req("/api/v1/ai/status?usage=1"))).status).toBe(403);
    const st = await (
      await routes.aiStatus((await signedIn("admin")).req("/api/v1/ai/status?usage=1"))
    ).json();
    expect(st.provider).toBe("simulator");
    expect(st.usage.find((item: { task: string }) => item.task === "unusual")).toMatchObject({
      calls: 1,
      tokens_in: expect.any(Number),
      tokens_out: expect.any(Number),
      estimated_cost_usd: 0,
    });
    expect(JSON.stringify(st)).not.toContain(row.pid);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("fixed prompts through the simulator", () => {
  it("explains risk using only the supplied numbers in two sentences", async () => {
    const facts = {
      ...caseFacts(await helpCase(), DEMO.asOf, null),
      recency_days: 36,
      usual_gap_days: 12,
      overdue_ratio: 3,
    };
    const res = await generate("unusual", unusualRequest(facts, false), {
      simulated: {
        text: "Their last activity was 36 days ago. They usually transact every 12 days.",
      },
    });
    expect(res.text.match(/\./g)).toHaveLength(2);
    expect(unusualCheck(res.text, facts).ok).toBe(true);
    expect(unusualCheck("Their last activity was 87 days ago.", facts).ok).toBe(false);
  });

  it("produces an editable WhatsApp draft and rejects an unapproved product before generation", async () => {
    const rm = await signedIn("rm");
    const row = await helpCase();
    const scope = { ...DEMO, pid: row.pid };
    const draft = (offer_product?: string) =>
      routes.aiOutreach(
        rm.req("/outreach", { method: "POST", body: { channel: "whatsapp", offer_product } }),
        scope,
      );
    expect((await draft("Unapproved test product")).status).toBe(409);
    const response = await draft();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      source: "ai",
      verified: true,
      channel: "whatsapp",
      label: `${AI_BADGE} · simulated`,
      draft: expect.stringContaining("[Name]"),
    });
    expect(body.draft).not.toMatch(/\d|Unapproved test product/);
  });

  it("produces grounded weekly and monthly narratives from their distinct reports", async () => {
    const viewer = await signedIn("viewer");
    for (const period of ["weekly", "monthly"] as const) {
      const response = await routes.aiBriefing(
        viewer.req("/brief", { method: "POST", body: { period } }),
        DEMO,
      );
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toMatchObject({
        source: "ai",
        verified: true,
        period,
        label: `${AI_BADGE} · simulated`,
      });
      const report = await buildReport("highrisk", DEMO.dataset, DEMO.asOf, { period }, null);
      expect(body.briefing).toContain(
        `Customers approaching dormancy this ${period === "weekly" ? "week" : "month"}: ${report?.totals?.["customers"] ?? "unavailable"}.`,
      );
      expect(groundingCheck("There are 999999999 eligible customers.", report).ok).toBe(false);
    }
  });

  it("answers from a real aggregate report and cites its source", async () => {
    const viewer = await signedIn("viewer");
    const response = await routes.aiAskReports(
      viewer.req("/ask", {
        method: "POST",
        body: { question: "How much fee revenue is at risk?" },
      }),
      DEMO,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      source: "ai",
      report_kind: "revenue",
      label: `${AI_BADGE} · simulated`,
      report: { kind: "revenue" },
    });
    expect(body.figures_from).toContain(body.report.source);
    expect(groundingCheck(body.answer, body.report).ok).toBe(true);
  });
});

if (process.env["CAIMEX_LIVE_TEST"] === "1") {
  it("checks a documented live CAIMEX connection with synthetic prompts", async () => {
    vi.stubEnv("SIGNAL_AI_PROVIDER", "caimex");
    expect(aiConfigured("unusual")).toBe(true);
    expect(aiConfigured("briefing")).toBe(true);
    const row = await helpCase();
    const rm = await signedIn("rm");
    const viewer = await signedIn("viewer");
    const requests = [
      routes.aiUnusual(rm.req("/unusual"), { ...DEMO, pid: row.pid }),
      routes.aiOutreach(rm.req("/draft", { method: "POST", body: { channel: "sms" } }), {
        ...DEMO,
        pid: row.pid,
      }),
      routes.aiBriefing(
        viewer.req("/brief", { method: "POST", body: { period: "monthly" } }),
        DEMO,
      ),
      routes.aiAskReports(
        viewer.req("/ask", {
          method: "POST",
          body: { question: "How much fee revenue is at risk?" },
        }),
        DEMO,
      ),
    ];
    for (const request of requests) {
      const response = await request;
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        source: "ai",
        verified: true,
        label: AI_BADGE,
      });
    }
  }, 120_000);
}
