// npm run ai:eval — runs the AI quality evaluation (tests/ai_eval) and writes outputs/engine/ai_eval.json.
// Gemini metrics need GEMINI_API_KEY in the environment; without it they are recorded as "not run".
import { spawnSync } from "node:child_process";

const r = spawnSync(
  process.execPath,
  ["node_modules/vitest/vitest.mjs", "run", "src/test/ai-eval.test.ts"],
  {
    stdio: "inherit",
    env: { ...process.env, AI_EVAL: "1" },
  },
);
process.exit(r.status ?? 1);
