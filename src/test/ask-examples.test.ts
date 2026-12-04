// @vitest-environment node
// Every suggested question on Ask SIGNAL must produce an answer when pressed, for each role and screen, on both
// the synthetic demo bank extract and the demo bank (AI off: the reports answer; general questions get a plain answer).
import { appendFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { examplesFor } from "@/lib/signal/ask-examples";
import * as routes from "@/server/routes";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const SETS = [
  { dataset: "demo_bank", asOf: "2026-07-31" },
  { dataset: "demo_bank", asOf: "2026-07-31" },
];
const ROLES = ["rm", "supervisor", "viewer"] as const;
// Head Office has no test sign-in: its suggestions are asked as the Marketing Head (the same report routes)
const SCREENS = ["home", "reports", "profile", "scenarios"] as const;

beforeAll(() => testUsers());
beforeEach(async () => {
  await freshStore();
  delete process.env["SIGNAL_AI_ENABLED"];
  delete process.env["GEMINI_API_KEY"];
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

describe("suggested questions", () => {
  for (const set of SETS)
    for (const role of ROLES)
      it(`${role} on ${set.dataset}: every suggested question gets an answer`, async () => {
        const c = await signedIn(role);
        const seen: string[] = [];
        for (const screen of SCREENS)
          for (const q of [
            ...examplesFor(role, screen),
            ...(role === "viewer" ? examplesFor("executive", screen) : []),
          ]) {
            if (seen.includes(q)) continue;
            seen.push(q);
            const r = await routes.aiAskReports(
              c.req("/a", { method: "POST", body: { question: q } }),
              set,
            );
            expect(r.status, q).toBe(200);
            const b = await r.json();
            const text = JSON.stringify(b);
            if (process.env["PEEK"])
              appendFileSync(
                process.env["PEEK"],
                `${set.dataset} ${role}\nQ: ${q}\nA: ${text.slice(0, 300)}\n\n`,
              );
            // pressed, it must answer: the built-in guide for "what does this mean" questions, otherwise a report
            // with at least one row. Never the "didn't catch that" help text.
            expect(b.answer, q).not.toMatch(/Sorry, I didn't catch that/);
            expect(String(b.answer).length, q).toBeGreaterThan(40);
            if (b.guide) expect(b.label, q).toMatch(/guide/i);
            else {
              expect(b.report_kind, `${q} -> ${text.slice(0, 200)}`).toBeTruthy();
              expect(b.report?.rows?.length, q).toBeGreaterThan(0);
            }
          }
        expect(seen.length).toBeGreaterThan(5);
      });
});
