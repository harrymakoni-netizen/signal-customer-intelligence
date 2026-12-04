// @vitest-environment node
// AI quality evaluation (tests/ai_eval). The fixed case set is pseudonymised decision facts only (built by the
// allowlist serializer). The live run calls Gemini and needs GEMINI_API_KEY; without it the Gemini metrics are
// "not run" (never estimated). Run with `npm run ai:eval` (writes outputs/engine/ai_eval.json).
// Regenerate the case set (deterministic) with AI_EVAL_GENERATE=1.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { aiClient, aiModel } from "@/server/ai/client";
import { CASE_FACT_KEYS, caseFacts, serializeCaseFacts, type CaseFacts } from "@/server/ai/facts";
import {
  askRequest,
  askTemplate,
  caseNoteCheck,
  caseNoteRequest,
  cleanText,
  outreachDraftCheck,
  outreachRequest,
  parseAsk,
  type AskFilters,
  type AskVocabulary,
} from "@/server/ai/features";
import { getWorklist, segmentOf } from "@/server/engine-data";

const CASES = "tests/ai_eval/cases.json";
const QUESTIONS = "tests/ai_eval/questions.json";
const OUT = "outputs/engine/ai_eval.json";
const DS = "demo_bank";
const DATES = ["2026-07-31", "2026-05-01", "2026-01-30"];
const N = 40;
const RULES = ["HELP_GAP", "SVC_KYC", "SELL_GAP", "INVESTIGATE_RESTRICTED_ACTIVE", "WAIT_DEFAULT"];

interface Question {
  question: string;
  expected: AskFilters;
}

/** Deterministic: strata (date, action, evidence, early warning), round-robin in USD rank order. */
async function buildCases(): Promise<CaseFacts[]> {
  const strata = new Map<string, CaseFacts[]>();
  for (const d of DATES) {
    const w = await getWorklist(DS, d);
    const rows = [...(w?.rows ?? [])].sort((a, b) => a.rank_usd - b.rank_usd);
    for (const r of rows) {
      const k = `${d}|${r.action}|${r.evidence}|${r.early_warning}`;
      const list = strata.get(k) ?? [];
      if (list.length < 5) list.push(caseFacts(r, d, await segmentOf(DS, d, r.pid)));
      strata.set(k, list);
    }
  }
  const keys = [...strata.keys()].sort();
  const out: CaseFacts[] = [];
  for (let i = 0; out.length < N && i < 5; i++)
    for (const k of keys) if (out.length < N && strata.get(k)![i]) out.push(strata.get(k)![i]!);
  return out;
}

const sameFilters = (a: AskFilters, b: AskFilters) => {
  const norm = (f: AskFilters) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(f)
          .filter(([k]) => k !== "order" && k !== "size")
          .sort(([x], [y]) => x.localeCompare(y)),
      ),
    );
  return norm(a) === norm(b);
};

async function vocabulary(): Promise<AskVocabulary> {
  const rows = (await getWorklist(DS, "2026-07-31"))!.rows;
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort();
  return {
    segments: uniq(rows.map((r) => r.segment)),
    branches: uniq(rows.map((r) => r.branch)),
    provinces: [],
    behaviourSegments: 3,
  };
}

describe("AI evaluation set", () => {
  it.runIf(process.env["AI_EVAL_GENERATE"] === "1")(
    "generates the fixed case set",
    async () => {
      writeFileSync(
        CASES,
        JSON.stringify(
          {
            note: "Pseudonymised decision facts only (allowlist serializer). Deterministic selection: strata of date x action x evidence x early warning, round-robin in USD rank order.",
            dataset: DS,
            cases: await buildCases(),
          },
          null,
          1,
        ) + "\n",
      );
    },
    120_000,
  );

  it("the case set is 40 allowlisted, pseudonymised fact records covering every action and evidence level", () => {
    const { cases } = JSON.parse(readFileSync(CASES, "utf8")) as { cases: CaseFacts[] };
    expect(cases).toHaveLength(N);
    for (const c of cases) {
      expect(Object.keys(c).sort()).toEqual([...CASE_FACT_KEYS].sort());
      expect(serializeCaseFacts(c)).toEqual(c); // nothing outside the allowlist
    }
    expect(new Set(cases.map((c) => c.action))).toEqual(
      new Set(["Help", "Service first", "Sell", "Investigate", "Wait"]),
    );
    expect(new Set(cases.map((c) => c.evidence))).toEqual(
      new Set(["Adequate", "Limited", "Insufficient"]),
    );
    expect(cases.some((c) => c.early_warning)).toBe(true);
    expect(cases.some((c) => c.gates.some((g) => g.passed === false))).toBe(true);
  });

  it("20 Ask SIGNAL questions with valid expected filters; keyword fallback exact-match is measured", async () => {
    const qs = JSON.parse(readFileSync(QUESTIONS, "utf8")).questions as Question[];
    expect(qs).toHaveLength(20);
    const v = await vocabulary();
    let hits = 0;
    for (const q of qs) {
      // the expected filters themselves must be valid tool arguments
      expect(
        parseAsk(
          {
            text: "",
            functionCalls: [{ name: "query_worklist", args: q.expected }],
            tokensIn: 0,
            tokensOut: 0,
          },
          v,
        ),
      ).toEqual(q.expected);
      if (sameFilters(askTemplate(q.question, v), q.expected)) hits++;
    }
    console.log(`keyword fallback exact-match: ${hits}/${qs.length}`);
  }, 60_000); // loads the full worklist on a cold start

  it.runIf(process.env["AI_EVAL"] === "1")(
    "live run: writes outputs/engine/ai_eval.json",
    async () => {
      const { cases } = JSON.parse(readFileSync(CASES, "utf8")) as { cases: CaseFacts[] };
      const qs = JSON.parse(readFileSync(QUESTIONS, "utf8")).questions as Question[];
      const v = await vocabulary();
      const fallbackHits = qs.filter((q) =>
        sameFilters(askTemplate(q.question, v), q.expected),
      ).length;
      const client = await aiClient();
      const result: Record<string, unknown> = {
        generated_at: new Date().toISOString(),
        model: client ? aiModel() : null,
        cases: cases.length,
        questions: qs.length,
        keyword_fallback: {
          ask_exact_match: fallbackHits / qs.length,
          note: "Deterministic keyword parser used when AI is unavailable (no Gemini involved).",
        },
      };
      if (!client) {
        result["gemini"] = {
          status: "not run",
          reason: "AI switched off (SIGNAL_AI_ENABLED) or GEMINI_API_KEY not set",
        };
      } else {
        const lat: number[] = [];
        let notePass = 0,
          noteFirstPass = 0,
          noteFallback = 0,
          outreachRuns = 0,
          outreachViolations = 0,
          outreachFallback = 0,
          askHits = 0,
          askFallback = 0,
          errors = 0;
        const timed = async <T>(f: () => Promise<T>) => {
          const t = Date.now();
          try {
            return await f();
          } finally {
            lat.push(Date.now() - t);
          }
        };
        for (const c of cases) {
          let ok = false;
          for (const strict of [false, true]) {
            try {
              const r = await timed(() => client.generate(caseNoteRequest(c, strict)));
              const pass = caseNoteCheck(cleanText(r), c, RULES).ok;
              if (pass && !strict) noteFirstPass++;
              if (pass) {
                ok = true;
                break;
              }
            } catch {
              errors++;
            }
          }
          if (ok) notePass++;
          else noteFallback++;
          if (["Help", "Service first", "Sell"].includes(c.action)) {
            for (const lang of ["en", "sn"] as const) {
              outreachRuns++;
              let okDraft = false;
              for (const strict of [false, true]) {
                try {
                  const r = await timed(() =>
                    client.generate(outreachRequest(c, lang, "sms", strict)),
                  );
                  const chk = outreachDraftCheck(cleanText(r), c, RULES, "sms");
                  if (!chk.ok && !strict) outreachViolations++; // raw model drafts that broke a rule
                  if (chk.ok) {
                    okDraft = true;
                    break;
                  }
                } catch {
                  errors++;
                }
              }
              if (!okDraft) outreachFallback++;
            }
          }
        }
        for (const q of qs) {
          let got: AskFilters | null = null;
          for (const strict of [false, true]) {
            try {
              got = parseAsk(
                await timed(() => client.generate(askRequest(q.question, v, strict))),
                v,
              );
              break;
            } catch {
              errors++;
            }
          }
          if (!got) askFallback++;
          if (got && sameFilters(got, q.expected)) askHits++;
        }
        const calls = cases.length + outreachRuns + qs.length;
        result["gemini"] = {
          status: "run",
          case_note_grounding_pass_rate: notePass / cases.length,
          case_note_first_attempt_pass_rate: noteFirstPass / cases.length,
          outreach_drafts: outreachRuns,
          outreach_violations: outreachViolations,
          fallback_rate: (noteFallback + outreachFallback + askFallback) / calls,
          avg_latency_ms: Math.round(lat.reduce((a, b) => a + b, 0) / Math.max(1, lat.length)),
          ask_exact_match: askHits / qs.length,
          request_errors: errors,
        };
      }
      writeFileSync(OUT, JSON.stringify(result, null, 1) + "\n");
      expect(existsSync(OUT)).toBe(true);
    },
    1_800_000,
  );
});
