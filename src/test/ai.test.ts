// @vitest-environment node
// AI layer (Gemini) with a MOCKED client: no key, no network. Allowlist serializer, grounding checker,
// outreach filter, function-call validation, fallbacks, rate limit, cache, audit entries, roles.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as routes from "@/server/routes";
import {
  setAiClientForTests,
  type AiClient,
  type AiRequest,
  type AiResponse,
} from "@/server/ai/client";
import {
  CASE_FACT_KEYS,
  caseFacts,
  serializeAggregates,
  serializeCaseFacts,
} from "@/server/ai/facts";
import {
  askTemplate,
  caseNoteCheck,
  caseNoteTemplate,
  outreachDraftCheck,
  outreachTemplate,
  parseAsk,
  segmentNamesCheck,
  segmentNamesTemplate,
  type AskVocabulary,
} from "@/server/ai/features";
import { groundingCheck, numberMatches, outreachCheck, textNumbers } from "@/server/ai/grounding";
import {
  AI_BADGE,
  MAX_AI_CALLS_PER_MIN,
  resetAiForTests,
  runFeature,
  TEMPLATE_LABEL,
  CHECK_LABEL,
  FAILED_LABEL,
} from "@/server/ai/service";
import { getWorklist, type EngineRow } from "@/server/engine-data";
import { guard, setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests, type SignalStore } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DS = { dataset: "demo_bank", asOf: "2026-07-31" };
// a fake phone number, assembled at run time so no phone-like literal sits in the repository
const FAKE_PHONE = ["+263", "77", "1234567"].join("");
let rows: EngineRow[] = [];
const first = (action: string) => rows.find((r) => r.action === action)!;
const RULES = ["HELP_GAP", "SVC_KYC", "SELL_GAP", "INVESTIGATE_RESTRICTED_ACTIVE", "WAIT_DEFAULT"];

beforeAll(async () => {
  rows = (await getWorklist(DS.dataset, DS.asOf))!.rows;
  testUsers();
}, 120_000);
let store: SignalStore;
beforeEach(async () => {
  store = await freshStore();
  resetAiForTests();
  vi.stubEnv("SIGNAL_AI_PROVIDER", "gemini");
  vi.stubEnv("DEMO_MODE", undefined);
  delete process.env["GEMINI_API_KEY"];
  process.env["SIGNAL_AI_ENABLED"] = "true"; // these tests exercise the features; the switch is off by default
});
afterEach(() => {
  setAiClientForTests(null);
  vi.unstubAllEnvs();
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

/** A scripted mock: returns the queued responses in order and records every request. */
function mock(responses: (Partial<AiResponse> | Error)[]) {
  const calls: AiRequest[] = [];
  const last = responses.at(-1);
  const client: AiClient = {
    async generate(req) {
      calls.push(req);
      const r = responses.shift() ?? last ?? { text: "" };
      if (r instanceof Error) throw r;
      return { text: "", functionCalls: [], tokensIn: 100, tokensOut: 50, ...r };
    },
  };
  setAiClientForTests(client);
  return calls;
}
const path = (p: string) => `/api/v1/${DS.dataset}/${DS.asOf}${p}`;

it("keeps identifiers out of the free-text worklist prompt", async () => {
  const phone = ["+263", "77", "123", "4567"].join(" ");
  const id = ["12", "345678 A", "90"].join("-");
  const calls = mock([{ functionCalls: [{ name: "query_worklist", args: { action: "Help" } }] }]);
  const rm = await signedIn("rm");
  const r = await routes.aiAsk(rm.req(path("/ai/ask"), {
    method: "POST", body: { question: `Help for ${phone} or national ID ${id}, customer C-00584` },
  }), DS);
  expect(r.status).toBe(200);
  expect(calls).toHaveLength(1);
  const serialized = JSON.stringify(calls);
  expect(serialized).not.toContain(phone);
  expect(serialized).not.toContain(id);
  expect(serialized).toContain("Help for [redacted] or national ID [redacted], customer [redacted]");
});

it("does not call an external provider for organisation data", async () => {
  const calls = mock([{ text: "provider text" }]);
  const rm = await signedIn("rm");
  const req = rm.req("/privacy");
  const auth = await guard(req, store, ["rm"]);
  if (auth instanceof Response) throw new Error("Test session is unavailable");
  const out = await runFeature({
    feature: "unusual",
    key: "organisation-data-privacy-test",
    request: () => { throw new Error("No external request may be built"); },
    parse: () => "provider text",
    check: () => ({ ok: true, problems: [] }),
    template: () => "Standard text",
  }, { req, store, auth, synthetic: false });
  expect(out).toMatchObject({ source: "template", value: "Standard text" });
  expect(calls).toHaveLength(0);
});

// ----------------------------------------------------------------------------- allowlist serializer
describe("allowlist serializer", () => {
  it("sends only the allowlisted decision facts", () => {
    const f = caseFacts(first("Help"), DS.asOf, 2);
    expect(Object.keys(f).sort()).toEqual([...CASE_FACT_KEYS].sort());
    expect(JSON.stringify(f)).not.toMatch(/rank_|inactive_90|outcome|what_would_change|raw_value/);
  });
  it("drops personal and raw fields, whatever the input carries", () => {
    const base = caseFacts(first("Sell"), DS.asOf, null);
    const dirty = {
      ...base,
      name: "Jane Doe",
      phone: FAKE_PHONE,
      email: "jane@example.com",
      customer_id: ["RAW", "998877"].join("-"),
      transactions: [{ date: "2026-07-01", amount: 120 }],
      balance: 9999,
    };
    const out = serializeCaseFacts(dirty);
    expect(out).toEqual(base);
    expect(JSON.stringify(out)).not.toMatch(
      new RegExp(`Jane|${FAKE_PHONE.slice(1)}|example\\.com|RAW-|transactions|balance`),
    );
  });
  it("refuses values that look personal or ids that are not pseudonyms", () => {
    const base = caseFacts(first("Help"), DS.asOf, null);
    expect(() => serializeCaseFacts({ ...base, pid: FAKE_PHONE.slice(1) })).toThrow();
    expect(() => serializeCaseFacts({ ...base, reason: "call jane@example.com" })).toThrow(
      /personal/,
    );
    expect(() => serializeCaseFacts({ ...base, reason: `call ${FAKE_PHONE}` })).toThrow(/personal/);
    expect(() => serializeCaseFacts({ ...base, segment: "x".repeat(200) })).toThrow();
  });
  it("aggregates keep suppressed cells as '<10' and drop pseudonym lists", () => {
    const a = serializeAggregates({
      kpis: { help: { value: null, suppressed: true }, sell: { value: 475, suppressed: false } },
      display_customers: ["C-00001"],
      rows: { "C-00001": 1 },
    });
    expect(a).toEqual({ kpis: { help: "<10", sell: 475 } });
  });
});

// ------------------------------------------------------------------------------------- grounding
describe("grounding checker", () => {
  const facts = {
    recency_days: 67,
    usual_gap_days: 10.4,
    overdue_ratio: 6.44,
    usd: 1234,
    share: 0.45,
    n: "<10",
  };
  it("accepts numbers that are in the facts, allowing formatting differences", () => {
    for (const t of [
      "67 days",
      "67.0 days",
      "$1,234",
      "1234",
      "10.4 days",
      "a ratio of 6.4",
      "45%",
      "fewer than 10",
    ])
      expect(groundingCheck(t, facts).ok, t).toBe(true);
  });
  it("rejects numbers that are not in the facts", () => {
    for (const t of ["68 days", "$1,235", "a ratio of 7", "46%", "11 customers", "$12,340"])
      expect(groundingCheck(t, facts).ok, t).toBe(false);
  });
  it("parses written numbers", () => {
    expect(
      textNumbers("silent 67 days, $1,234.50 and 12% of C-00042 on 2026-07-31").map((n) => n.value),
    ).toEqual([67, 1234.5, 12]);
    expect(numberMatches({ raw: "6.4", value: 6.4, decimals: 1, percent: false }, [6.44])).toBe(
      true,
    );
    expect(numberMatches({ raw: "6", value: 6, decimals: 0, percent: false }, [6.44])).toBe(true);
    expect(numberMatches({ raw: "7", value: 7, decimals: 0, percent: false }, [6.44])).toBe(false);
  });
  it("rejects an action or rule that does not match the decision, and unknown pseudonyms", () => {
    const f = { pid: "C-00042", action: "Help", rule_id: "HELP_GAP" };
    const opts = { allowedNames: ["Help", "HELP_GAP"], ruleIds: RULES };
    expect(groundingCheck("The rules recommend Help for C-00042.", f, opts).ok).toBe(true);
    expect(groundingCheck("Help is recommended (HELP_GAP).", f, opts).ok).toBe(true);
    expect(groundingCheck("The rules recommend Sell here.", f, opts).ok).toBe(false);
    expect(groundingCheck('Consider "Investigate" instead.', f, opts).ok).toBe(false);
    expect(groundingCheck("This matches SELL_GAP.", f, opts).ok).toBe(false);
    expect(groundingCheck("Compare with C-00043.", f, opts).ok).toBe(false);
    expect(groundingCheck("Wait. Then check.", f, opts).ok).toBe(true); // sentence-initial word, not a label
  });
  it("the case-note template always passes the case-note check", () => {
    for (const a of ["Help", "Service first", "Sell", "Investigate", "Wait"]) {
      const f = caseFacts(first(a), DS.asOf, 1);
      const t = caseNoteTemplate(f);
      expect(caseNoteCheck(t, f, RULES).problems, a).toEqual([]);
    }
  });
});

// ------------------------------------------------------------------------------- outreach filter
describe("outreach filter", () => {
  const f = () => caseFacts(first("Help"), DS.asOf, 2);
  const internal = { numbers: [67, 10.4, 6.44], ruleIds: RULES };
  it("rejects pseudonyms, banned words, internal labels and score digits", () => {
    for (const t of [
      "Dear [Name], about account C-00042.",
      "Dear [Name], our churn model noticed you.",
      "Dear [Name], your risk score changed.",
      "Dear [Name], you were flagged by our algorithm.",
      "Dear [Name], SIGNAL AI suggests a call.",
      "Dear [Name], it has been 67 days.",
      "Dear [Name], see HELP_GAP.",
      "Dear [Name], this is Service first.",
    ])
      expect(outreachCheck(t, internal).ok, t).toBe(false);
  });
  it("accepts a respectful check-in", () => {
    expect(
      outreachCheck("Dear [Name], is there anything we can help you with? [Your name]", internal)
        .ok,
    ).toBe(true);
  });
  it("every template passes the filter, in every language and channel", () => {
    for (const a of ["Help", "Service first", "Sell"]) {
      const facts = caseFacts(first(a), DS.asOf, 2);
      for (const lang of ["en", "sn", "nd"] as const)
        for (const ch of ["sms", "email"] as const)
          expect(
            outreachDraftCheck(outreachTemplate(facts, lang, ch), facts, RULES, ch).problems,
            `${a} ${lang} ${ch}`,
          ).toEqual([]);
    }
    expect(f().action).toBe("Help");
  });
});

// -------------------------------------------------------------------- function-call validation
describe("Ask SIGNAL filter validation", () => {
  const v: AskVocabulary = {
    segments: ["Retail", "SME"],
    branches: ["Bulawayo Main", "Mutare"],
    provinces: [],
    behaviourSegments: 3,
  };
  const call = (args: Record<string, unknown>, name = "query_worklist"): AiResponse => ({
    text: "",
    functionCalls: [{ name, args }],
    tokensIn: 1,
    tokensOut: 1,
  });
  it("accepts valid filters", () => {
    expect(
      parseAsk(
        call({
          action: "Help",
          branch: "Bulawayo Main",
          tier: "Top value",
          overdue_min: 1,
          size: 20,
        }),
        v,
      ),
    ).toEqual({
      action: "Help",
      branch: "Bulawayo Main",
      tier: "Top value",
      overdue_min: 1,
      size: 20,
    });
  });
  it("rejects invalid filters, unknown keys, other tools and oversized pages", () => {
    for (const args of [
      { action: "Delete" },
      { branch: "Atlantis" },
      { province: "Bulawayo" }, // no provinces in this dataset
      { size: 51 },
      { sql: "DROP TABLE decisions" },
      { recency_min: 40, recency_max: 10 },
      { behaviour_segment: 9 },
    ])
      expect(() => parseAsk(call(args), v), JSON.stringify(args)).toThrow();
    expect(() => parseAsk(call({}, "run_sql"), v)).toThrow();
    expect(() =>
      parseAsk({ text: "Top customers are...", functionCalls: [], tokensIn: 1, tokensOut: 1 }, v),
    ).toThrow();
  });
  it("the keyword fallback maps simple questions", () => {
    expect(askTemplate("Top value SME customers in Bulawayo who are overdue", v)).toEqual({
      tier: "Top value",
      segment: "SME",
      branch: "Bulawayo Main",
      overdue_min: 1,
    });
    expect(askTemplate("Restricted accounts still transacting this month", v)).toEqual({
      action: "Investigate",
      recency_max: 30,
    });
    expect(askTemplate("what is the weather", v)).toEqual({});
  });
});

// ------------------------------------------------------------------------- routes, fallback, audit
describe("AI routes", () => {
  it("case note: AI text that passes the grounding check is marked verified, with the badge", async () => {
    const r = first("Help");
    const note = `The rules recommend Help because ${r.reason.toLowerCase()}. The evidence is ${r.evidence}. Check the account history before acting.`;
    const calls = mock([{ text: note }]);
    const res = await routes.aiCaseNote(
      (await signedIn("rm")).req(path(`/ai/case-note/${r.pid}`)),
      { ...DS, pid: r.pid },
    );
    expect(res.status).toBe(200);
    const b = await res.json();
    expect(b).toMatchObject({ source: "ai", verified: true, label: AI_BADGE });
    // the engine's suggested next step is appended word for word when the model leaves it out
    expect(b.note).toMatch(
      new RegExp(`^${note.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} Suggested next step: .+`),
    );
    // only allowlisted facts reached the model
    const sent = JSON.parse(calls[0]!.prompt.split("\n").find((l) => l.startsWith("{"))!);
    expect(Object.keys(sent).sort()).toEqual(CASE_FACT_KEYS.filter((key) => key !== "pid").sort());
    expect(calls[0]!.prompt).not.toContain(r.pid);
  });

  it("case note: a hallucinated number triggers one stricter retry, then the template", async () => {
    const r = first("Help");
    const calls = mock([
      { text: "The customer has been silent 999 days." },
      { text: "Silent 998 days." },
    ]);
    const b = await (
      await routes.aiCaseNote((await signedIn("rm")).req(path(`/ai/case-note/${r.pid}`)), {
        ...DS,
        pid: r.pid,
      })
    ).json();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.system).toMatch(/STRICT/);
    expect(b).toMatchObject({ source: "template", verified: false, label: CHECK_LABEL });
    expect(b.fallback_reason).toMatch(/number not in the facts/);
  });

  it("falls back to the template when the API fails or no key is set, and never breaks", async () => {
    const r = first("Sell");
    mock([new Error("network down")]);
    const b1 = await (
      await routes.aiCaseNote((await signedIn("rm")).req(path(`/ai/case-note/${r.pid}`)), {
        ...DS,
        pid: r.pid,
      })
    ).json();
    expect(b1).toMatchObject({ source: "template", label: FAILED_LABEL });
    expect(b1.fallback_reason).toMatch(/AI request failed/);
    setAiClientForTests(null); // no key
    resetAiForTests();
    const b2 = await (
      await routes.aiCaseNote((await signedIn("rm")).req(path(`/ai/case-note/${r.pid}`)), {
        ...DS,
        pid: r.pid,
      })
    ).json();
    expect(b2).toMatchObject({
      source: "template",
      fallback_reason: "GEMINI_API_KEY is not set",
    });
    expect(b2.note).toContain("Sell");
  });

  it("every AI call is audited (feature, pid, model, latency, tokens, fallback) without the prompt", async () => {
    const r = first("Help");
    mock([{ text: `The rules recommend Help. ${r.reason}. Check before acting.` }]);
    await routes.aiCaseNote((await signedIn("rm")).req(path(`/ai/case-note/${r.pid}`)), {
      ...DS,
      pid: r.pid,
    });
    const ev = (await store.listAudit({ event: "ai_call" }))[0]!;
    expect(ev).toMatchObject({ username: "rm", pid: r.pid });
    const d = JSON.parse(ev.details);
    expect(d).toMatchObject({
      feature: "case_note",
      tokens_in: 100,
      tokens_out: 50,
      fallback: false,
      verified: true,
      cached: false,
    });
    expect(typeof d.latency_ms).toBe("number");
    expect(d.model).toBeTruthy();
    expect(ev.details).not.toContain(r.reason); // facts and prompt text are not logged
  });

  it("results are cached by feature, pid, date, engine version and model", async () => {
    const r = first("Help");
    const calls = mock([{ text: `The rules recommend Help. ${r.reason}. Check before acting.` }]);
    const c = await signedIn("rm");
    await routes.aiCaseNote(c.req(path(`/ai/case-note/${r.pid}`)), { ...DS, pid: r.pid });
    const b = await (
      await routes.aiCaseNote(c.req(path(`/ai/case-note/${r.pid}`)), { ...DS, pid: r.pid })
    ).json();
    expect(calls).toHaveLength(1);
    expect(b.cached).toBe(true);
  });

  it(`rate limit: ${MAX_AI_CALLS_PER_MIN} AI requests per minute per user`, async () => {
    const r = first("Help");
    setAiClientForTests(null);
    const c = await signedIn("rm");
    for (let i = 0; i < MAX_AI_CALLS_PER_MIN; i++)
      expect(
        (await routes.aiCaseNote(c.req(path(`/ai/case-note/${r.pid}`)), { ...DS, pid: r.pid }))
          .status,
      ).toBe(200);
    expect(
      (await routes.aiCaseNote(c.req(path(`/ai/case-note/${r.pid}`)), { ...DS, pid: r.pid }))
        .status,
    ).toBe(429);
    // another user is not affected
    expect(
      (
        await routes.aiCaseNote(
          (await signedIn("supervisor")).req(path(`/ai/case-note/${r.pid}`)),
          { ...DS, pid: r.pid },
        )
      ).status,
    ).toBe(200);
  });

  it("outreach: drafts for Help/Service first/Sell only; banned content is rejected; Shona carries the translation note", async () => {
    const r = first("Help");
    const c = await signedIn("rm");
    mock([
      { text: "Dear [Name], our churn model flagged you." },
      { text: "Dear [Name], risk score 67." },
    ]);
    const b = await (
      await routes.aiOutreach(
        c.req(path(`/ai/outreach/${r.pid}`), { method: "POST", body: { language: "sn" } }),
        { ...DS, pid: r.pid },
      )
    ).json();
    expect(b).toMatchObject({
      source: "template",
      language: "sn",
      translation_note: expect.stringMatching(/fluent speaker/),
    });
    expect(b.draft).toMatch(/Mhoro/);
    const ok = "Dear [Name], is there anything we can help you with? [Your name]";
    resetAiForTests();
    mock([{ text: ok }]);
    const b2 = await (
      await routes.aiOutreach(c.req(path(`/ai/outreach/${r.pid}`), { method: "POST", body: {} }), {
        ...DS,
        pid: r.pid,
      })
    ).json();
    expect(b2).toMatchObject({ source: "ai", verified: true, draft: ok, translation_note: null });
    const wait = first("Wait");
    expect(
      (
        await routes.aiOutreach(
          c.req(path(`/ai/outreach/${wait.pid}`), { method: "POST", body: {} }),
          { ...DS, pid: wait.pid },
        )
      ).status,
    ).toBe(409);
  });

  it("records audited outreach metadata while retaining the edited text with the decision", async () => {
    const r = first("Help");
    const c = await signedIn("rm");
    const text = "Dear [Name], is there anything we can help you with? [Your name]";
    const res = await routes.createDecision(
      c.req(path("/decisions"), {
        method: "POST",
        body: { pid: r.pid, action_shown: "Help", decision: "approve", outreach_text: text },
      }),
      DS,
    );
    expect(res.status).toBe(201);
    expect((await res.json()).decision.outreach_text).toBe(text);
    const ev = (await store.listAudit({ event: "decision_created" }))[0]!;
    expect(JSON.parse(ev.details)).toMatchObject({ outreach_saved: true });
    expect(JSON.parse(ev.details)).not.toHaveProperty("outreach_text");
    expect(ev.details).not.toContain(text);
    const bad = await routes.createDecision(
      c.req(path("/decisions"), {
        method: "POST",
        body: {
          pid: r.pid,
          action_shown: "Help",
          decision: "approve",
          outreach_text: "re C-00042",
        },
      }),
      DS,
    );
    expect(bad.status).toBe(400);
  });

  it("Ask SIGNAL: the model's filters run through the worklist API and are shown back", async () => {
    mock([
      {
        functionCalls: [
          {
            name: "query_worklist",
            args: { action: "Help", branch: "Bulawayo Main", tier: "Core", size: 10 },
          },
        ],
      },
    ]);
    const b = await (
      await routes.aiAsk(
        (await signedIn("rm")).req(path("/ai/ask"), {
          method: "POST",
          body: { question: "Top value Help customers in Bulawayo" },
        }),
        DS,
      )
    ).json();
    expect(b.mapped).toBe(true);
    expect(b.interpreted_as).toBe(
      "action = Help · tier = Core · branch = Bulawayo Main · size = 10",
    );
    expect(b.rows.length).toBeGreaterThan(0);
    expect(b.rows.length).toBeLessThanOrEqual(10);
    for (const row of b.rows)
      expect(row).toMatchObject({
        action: "Help",
        branch: "Bulawayo Main",
        tier_segment: "Core",
      });
  });

  it("Ask SIGNAL: an invalid tool call is retried, then the keyword fallback; unmappable questions say so", async () => {
    const calls = mock([
      { functionCalls: [{ name: "query_worklist", args: { sql: "SELECT *" } }] },
      { functionCalls: [{ name: "query_worklist", args: { branch: "Atlantis" } }] },
    ]);
    const c = await signedIn("rm");
    const b = await (
      await routes.aiAsk(
        c.req(path("/ai/ask"), {
          method: "POST",
          body: { question: "Restricted accounts still transacting this month" },
        }),
        DS,
      )
    ).json();
    expect(calls).toHaveLength(2);
    expect(b).toMatchObject({
      source: "template",
      mapped: true,
      interpreted: { action: "Investigate", recency_max: 30 },
    });
    resetAiForTests();
    mock([{ functionCalls: [{ name: "query_worklist", args: {} }] }]);
    const u = await (
      await routes.aiAsk(
        c.req(path("/ai/ask"), {
          method: "POST",
          body: { question: "What will interest rates do?" },
        }),
        DS,
      )
    ).json();
    expect(u.mapped).toBe(false);
    expect(u.suggestions.length).toBeGreaterThan(0);
  });

  it("briefing: grounded numbers only; suppressed cells stay suppressed in the facts", async () => {
    const calls = mock([{ text: "x" }, { text: "y" }]); // too short: fails the check twice
    const b = await (
      await routes.aiBriefing(
        (await signedIn("viewer")).req(path("/ai/briefing"), { method: "POST" }),
        DS,
      )
    ).json();
    expect(b.source).toBe("template");
    expect(b.briefing).toMatch(/eligible customers/);
    expect(calls[0]!.prompt).not.toMatch(/"suppressed"/); // cells were converted ("<10" or the value)
    expect(calls[0]!.prompt).not.toMatch(/C-\d{5}/);
  });

  it("segments: profiles and names (template fallback names segments by number)", async () => {
    const b = await (
      await routes.segments((await signedIn("viewer")).req(path("/segments")), DS)
    ).json();
    expect(b.available).toBe(true);
    expect(b.label).toMatch(/not a prediction/);
    expect(b.names).toHaveLength(b.k);
    expect(b.names[0].title).toBe("Segment 1");
    expect(b.names_ai.label).toBe(TEMPLATE_LABEL);
    expect(segmentNamesCheck(segmentNamesTemplate([]), []).ok).toBe(true);
  });

  it("the worklist accepts the new filters (branch, recency and overdue ranges, behavioural segment)", async () => {
    const c = await signedIn("rm");
    const b = await (
      await routes.worklist(
        c.req(
          path("/worklist?branch=Mutare&recency_max=30&overdue_min=1&behaviour_segment=1&size=200"),
        ),
        DS,
      )
    ).json();
    expect(b.total).toBeGreaterThan(0);
    for (const r of b.rows) {
      expect(r.branch).toBe("Mutare");
      expect(r.recency).toBeLessThanOrEqual(30);
      expect(r.overdue_ratio).toBeGreaterThan(1);
    }
    expect((await routes.worklist(c.req(path("/worklist?province=Harare")), DS)).status).toBe(400);
  });

  it("role permissions for every AI route", async () => {
    setAiClientForTests(null);
    const r = first("Help");
    const as = async (u: string) => signedIn(u);
    const cases: [string, (c: Awaited<ReturnType<typeof as>>) => Promise<Response>, string[]][] = [
      [
        "case note",
        (c) => routes.aiCaseNote(c.req(path(`/ai/case-note/${r.pid}`)), { ...DS, pid: r.pid }),
        ["rm", "supervisor"],
      ],
      [
        "outreach",
        (c) =>
          routes.aiOutreach(c.req(path(`/ai/outreach/${r.pid}`), { method: "POST", body: {} }), {
            ...DS,
            pid: r.pid,
          }),
        ["rm", "supervisor"],
      ],
      [
        "ask",
        (c) =>
          routes.aiAsk(
            c.req(path("/ai/ask"), { method: "POST", body: { question: "help customers" } }),
            DS,
          ),
        ["rm", "supervisor"],
      ],
      [
        "briefing",
        (c) => routes.aiBriefing(c.req(path("/ai/briefing"), { method: "POST" }), DS),
        ["viewer", "supervisor"],
      ],
      [
        "segments",
        (c) => routes.segments(c.req(path("/segments")), DS),
        ["viewer", "rm", "supervisor"],
      ],
      ["quality", (c) => routes.aiQuality(c.req("/api/v1/ai/quality")), ["admin"]],
      [
        "status",
        (c) => routes.aiStatus(c.req("/api/v1/ai/status")),
        ["viewer", "rm", "supervisor", "admin"],
      ],
    ];
    const clients = Object.fromEntries(
      await Promise.all(
        ["viewer", "rm", "supervisor", "admin"].map(async (u) => [u, await as(u)] as const),
      ),
    );
    for (const [name, call, allowed] of cases)
      for (const u of ["viewer", "rm", "supervisor", "admin"]) {
        resetAiForTests();
        const st = (await call(clients[u]!)).status;
        if (allowed.includes(u)) expect(st, `${name} as ${u}`).toBeLessThan(400);
        else expect(st, `${name} as ${u}`).toBe(403);
      }
    // anonymous
    expect(
      (
        await routes.aiCaseNote(new Request(`http://local${path(`/ai/case-note/${r.pid}`)}`), {
          ...DS,
          pid: r.pid,
        })
      ).status,
    ).toBe(401);
  });

  it("the AI switch is OFF by default: no AI route answers and nothing reaches the model, even with a key", async () => {
    delete process.env["SIGNAL_AI_ENABLED"];
    process.env["GEMINI_API_KEY"] = "dummy-not-a-real-key";
    try {
      const calls = mock([{ text: "should never be requested" }]);
      const r = first("Help");
      const rm = await signedIn("rm");
      const off = [
        await routes.aiCaseNote(rm.req(path(`/ai/case-note/${r.pid}`)), { ...DS, pid: r.pid }),
        await routes.aiOutreach(
          rm.req(path(`/ai/outreach/${r.pid}`), { method: "POST", body: {} }),
          { ...DS, pid: r.pid },
        ),
        await routes.aiAsk(
          rm.req(path("/ai/ask"), { method: "POST", body: { question: "help customers" } }),
          DS,
        ),
        await routes.aiBriefing(
          (await signedIn("viewer")).req(path("/ai/briefing"), { method: "POST" }),
          DS,
        ),
      ];
      for (const res of off) expect(res.status).toBe(503);
      const status = await (await routes.aiStatus(rm.req("/api/v1/ai/status"))).json();
      expect(status).toMatchObject({ enabled: false, configured: false });
      // engine segments still work, with numbered names and no AI call
      const seg = await (await routes.segments(rm.req(path("/segments")), DS)).json();
      expect(seg.available).toBe(true);
      expect(seg.names[0].title).toBe("Segment 1");
      expect(seg.names_ai.label).toMatch(/AI switched off/);
      expect(calls).toHaveLength(0);
      expect(await store.listAudit({ event: "ai_call" })).toHaveLength(0);
    } finally {
      delete process.env["GEMINI_API_KEY"];
      process.env["SIGNAL_AI_ENABLED"] = "true";
    }
  });

  it("AI quality shows 'not run' when no evaluation has been run", async () => {
    const b = await (
      await routes.aiQuality((await signedIn("admin")).req("/api/v1/ai/quality"))
    ).json();
    expect(b.status === "not run" || typeof b.generated_at === "string").toBe(true);
  });
});

describe("suggested next step (engine) in the case note", () => {
  it("follows the action: an open issue says resolve first, Sell says propose for approval", async () => {
    const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
    const w = (await getWorklist(DEMO.dataset, DEMO.asOf))!.rows;
    const svc = w.find((r) => r.rule_id === "SVC_OPEN_ISSUE")!;
    const sell = w.find((r) => r.action === "Sell")!;
    mock([{ text: "" }]); // unusable AI answer: the template is used and still carries the step
    const p = (pid: string) => `/api/v1/${DEMO.dataset}/${DEMO.asOf}/ai/case-note/${pid}`;
    const a = await (
      await routes.aiCaseNote((await signedIn("supervisor")).req(p(svc.pid)), {
        ...DEMO,
        pid: svc.pid,
      })
    ).json();
    expect(a.note).toMatch(
      /Suggested next step: Resolve the open .+ first\. No product offer yet\.$/,
    );
    const b = await (
      await routes.aiCaseNote((await signedIn("supervisor")).req(p(sell.pid)), {
        ...DEMO,
        pid: sell.pid,
      })
    ).json();
    expect(b.note).toContain(
      `Suggested next step: Propose ${sell.suggested_product} for Branch Manager approval`,
    );
  });

  it("rejects AI text that pushes an offer when the action is not Sell", () => {
    const f = caseFacts(first("Help"), DS.asOf, 1, {
      next_step: "Call to check in.",
      possible_reasons: [],
    });
    const bad =
      "The rules recommend Help. Evidence is Adequate. Upsell a credit card. Suggested next step: Call to check in.";
    expect(caseNoteCheck(bad, f, RULES).problems).toContain(
      "suggests an offer although the action is not Sell",
    );
  });
});

describe("IT's Gemini test (POST /ai/test)", () => {
  const run = async (user = "admin") =>
    (await routes.aiTest((await signedIn(user)).req("/api/v1/ai/test", { method: "POST" }))).json();

  it("says plainly when AI is off or the key is missing", async () => {
    process.env["SIGNAL_AI_ENABLED"] = "false";
    const off = await run();
    expect(off.ok).toBe(false);
    expect(off.message).toMatch(/switched off: SIGNAL_AI_ENABLED/);
    process.env["SIGNAL_AI_ENABLED"] = "true";
    delete process.env["GEMINI_API_KEY"];
    expect((await run()).message).toMatch(/GEMINI_API_KEY is not set/);
  });

  it("reports success with the latency", async () => {
    mock([{ text: "OK" }]);
    const r = await run();
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/^Gemini answered in \d+ ms/);
    expect(r.reply).toBe("OK");
  });

  it("explains a refused key, an unknown model, a quota stop and a network failure, never echoing a key", async () => {
    const cases: [string, RegExp][] = [
      [
        "API key not valid. Please pass a valid API key. AIzaSyA1234567890abcdefghijklmnopqrstu",
        /refused the key/,
      ],
      ["models/gemini-9 is not found for API version v1beta (404)", /does not know the model/],
      ["429 RESOURCE_EXHAUSTED: quota exceeded", /quota or rate limit/],
      ["fetch failed: ENOTFOUND generativelanguage.googleapis.com", /could not reach Gemini/],
    ];
    for (const [msg, want] of cases) {
      mock([new Error(msg)]);
      const r = await run();
      expect(r.ok, msg).toBe(false);
      expect(r.message, msg).toMatch(want);
      expect(JSON.stringify(r)).not.toContain("AIzaSy");
    }
    expect((await store.listAudit({ event: "ai_test" })).length).toBe(4);
  });

  it("is for the IT Administrator only", async () => {
    for (const u of ["rm", "viewer", "supervisor"])
      expect((await routes.aiTest((await signedIn(u)).req("/t", { method: "POST" }))).status).toBe(
        403,
      );
  });
});

describe("unusual-for-them explanation: numbers a reader would work out", () => {
  it("accepts whole days, the gap to one decimal and the days beyond the usual gap; still rejects made-up numbers", async () => {
    const { unusualCheck } = await import("@/server/ai/features");
    const f = {
      ...caseFacts(first("Help"), DS.asOf, null),
      recency_days: 89,
      usual_gap_days: 9.4,
      overdue_ratio: 9.47,
    };
    expect(
      unusualCheck("They usually transact every 9 days but have been silent for 89 days.", f).ok,
    ).toBe(true);
    expect(
      unusualCheck("That is about 9.5 times their usual gap, 80 days longer than usual.", f).ok,
    ).toBe(true);
    expect(unusualCheck("They have been silent for 120 days.", f).ok).toBe(false);
  });
});

describe("why the AI fell back, in plain words", () => {
  it("a 429 says the usage limit was reached; a timeout says it took too long", async () => {
    const { LIMIT_LABEL, SLOW_LABEL } = await import("@/server/ai/service");
    const r = first("Help");
    const run = async () =>
      (
        await routes.aiCaseNote((await signedIn("rm")).req(path(`/ai/case-note/${r.pid}`)), {
          ...DS,
          pid: r.pid,
        })
      ).json();
    mock([Object.assign(new Error("quota"), { name: "ApiError", status: 429 })]);
    const a = await run();
    expect(a.label).toBe(LIMIT_LABEL);
    expect(a.fallback_reason).toBe("AI request failed (ApiError 429)");
    resetAiForTests();
    mock([Object.assign(new Error("slow"), { name: "TimeoutError" })]);
    const b = await run();
    expect(b.label).toBe(SLOW_LABEL);
  });
});

describe("Ask SIGNAL: any question, with guardrails", () => {
  const askQ = async (role: string, question: string) =>
    (
      await routes.aiAskReports(
        (await signedIn(role)).req(path("/ai/ask-reports"), { method: "POST", body: { question } }),
        DS,
      )
    ).json();

  it("a question no report answers gets a general answer, labelled as not from SIGNAL's figures", async () => {
    mock([
      { functionCalls: [{ name: "no_report", args: {} }] },
      { text: "Harare is the capital of Zimbabwe." },
    ]);
    const b = await askQ("viewer", "What is the capital of Zimbabwe?");
    expect(b.report_kind).toBeNull();
    expect(b.general).toBe(true);
    expect(b.answer).toBe("Harare is the capital of Zimbabwe.");
    expect(b.label).toContain(AI_BADGE);
    expect(b.label).toMatch(/outside SIGNAL's figures/);
  });

  it("a general answer that invents a bank figure is rejected and the help text is shown instead", async () => {
    mock([
      { functionCalls: [{ name: "no_report", args: {} }] },
      { text: "About US$5,000,000 of fee revenue is at risk." },
      { text: "Roughly 37% of customers are leaving." },
    ]);
    const b = await askQ("viewer", "Tell me something about the bank");
    expect(b.general).toBe(false);
    expect(b.answer).toMatch(/I can tell you about customers going dormant/);
    expect(b.fallback_reason).toMatch(/figure not allowed/);
  });

  it("greetings still get the friendly help, without an AI call for the answer", async () => {
    const calls = mock([{ functionCalls: [{ name: "no_report", args: {} }] }]);
    const b = await askQ("rm", "hello");
    expect(b.answer).toMatch(/^Hello! I'm SIGNAL's assistant/);
    expect(calls).toHaveLength(1); // only the routing call
  });

  it("Marketing still cannot get individual customers, even as a general question", async () => {
    const b = await askQ("viewer", "List the names of customers who went dormant");
    expect(b.refused).toBe(true);
  });
});

describe("example questions differ by role and screen", () => {
  it("Relationship Manager, Marketing Head and Branch Manager never share an example", async () => {
    const { examplesFor } = await import("@/lib/signal/ask-examples");
    const screens = ["home", "reports", "profile", "scenarios"];
    const all = (role: string) => new Set(screens.flatMap((x) => examplesFor(role, x)));
    const rm = all("rm");
    const mk = all("viewer");
    const bm = all("supervisor");
    for (const q of rm) {
      expect(mk.has(q)).toBe(false);
      expect(bm.has(q)).toBe(false);
    }
    for (const q of mk) expect(bm.has(q)).toBe(false);
    expect(examplesFor("rm", "home")).not.toEqual(examplesFor("rm", "reports"));
    expect(examplesFor("viewer", "home").join(" ")).toMatch(/products|Retail|revenue/);
  });
});
