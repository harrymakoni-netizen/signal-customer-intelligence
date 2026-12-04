import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { getIndex, runtimeEngineDir } from "./engine-data";
import { runPython } from "./upload";

export interface ReturnWindow {
  id: string;
  pid: string;
  start: string;
}

export interface ReturnOutcome {
  status: "returned" | "pending" | "not_returned";
  returned_on: string | null;
}

export interface ReturnResults {
  observed_through: string;
  window_days: number;
  outcomes: Record<string, ReturnOutcome>;
}

/** Both the contact log and campaigns give the same Python engine evaluator a date window. */
export async function measureReturns(
  dataset: string,
  asOf: string,
  windows: ReturnWindow[],
): Promise<ReturnResults | null> {
  const entry = (await getIndex()).datasets.find((item) => item.name === dataset);
  if (!entry) return null;
  const root = entry.uploaded
    ? runtimeEngineDir()
    : (process.env["SIGNAL_OUTPUTS_DIR"] ?? "outputs/engine");
  const activity = resolve(root, dataset, "contact_activity.json");
  if (!existsSync(activity)) return null;
  const result = await runPython(
    ["contact-outcomes", "--activity", activity, "--as-of", asOf],
    (child) => {
      child.stdin?.on("error", () => {}); // a failed or timed-out child may close stdin early
      child.stdin?.end(JSON.stringify(windows));
    },
    { readOnly: true, timeoutMs: 15_000 },
  ).catch(() => null);
  if (result?.code !== 0) return null;
  try {
    return JSON.parse(result.stdout) as ReturnResults;
  } catch {
    return null;
  }
}
