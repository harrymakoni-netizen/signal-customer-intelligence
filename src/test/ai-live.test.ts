// @vitest-environment node
// Optional live smoke test: runs only when GEMINI_API_KEY is set (never in CI without a key). One case note
// through the real Gemini API, checked by the same grounding rules as the app.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { aiClient, setAiClientForTests } from "@/server/ai/client";
import type { CaseFacts } from "@/server/ai/facts";
import { caseNoteCheck, caseNoteRequest, cleanText } from "@/server/ai/features";

describe.runIf(!!process.env["GEMINI_API_KEY"] && process.env["SIGNAL_AI_ENABLED"] === "true")(
  "Gemini live smoke test",
  () => {
    it("writes a grounded case note for one pseudonymised case", async () => {
      setAiClientForTests(null);
      const c = (await aiClient())!;
      const facts = (
        JSON.parse(readFileSync("tests/ai_eval/cases.json", "utf8")).cases as CaseFacts[]
      )[0]!;
      let ok = false;
      for (const strict of [false, true]) {
        const note = cleanText(await c.generate(caseNoteRequest(facts, strict)));
        expect(note.length).toBeGreaterThan(20);
        if (caseNoteCheck(note, facts, [facts.rule_id]).ok) {
          ok = true;
          break;
        }
      }
      expect(ok).toBe(true);
    }, 120_000);
  },
);
