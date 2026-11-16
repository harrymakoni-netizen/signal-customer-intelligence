// SIGNAL API: serves the engine's build output and stores staff decisions.
// Every input is validated with zod; unknown pids are rejected; reasons are capped at 500 characters.
import { z } from "zod";

import { decisionStore } from "./decision-store";
import * as v1 from "./api-v1";
import { getSummary as summaryFile, getWorklist as worklistFile } from "./engine-data";
import { DECISIONS } from "./types";

const PID = /^C-\d{5}$/;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
const fail = (status: number, error: string, issues?: unknown) =>
  json({ error, ...(issues ? { issues } : {}) }, status);

// ---- Unversioned aliases (kept for one release): the default dataset and scoring date of API v1 ----

export async function getWorklist(req: Request): Promise<Response> {
  return v1.worklist(await v1.defaults(), req);
}

export async function getCustomer(pid: string): Promise<Response> {
  return v1.customer({ ...(await v1.defaults()), pid });
}

export async function getSummary(): Promise<Response> {
  const store = await decisionStore();
  return v1.summary(await v1.defaults(), { decision_store: store.mode });
}

const decisionBody = z
  .object({
    pid: z.string().regex(PID),
    action_shown: z.enum(["Help", "Service first", "Sell", "Investigate", "Wait"]),
    decision: z.enum(DECISIONS),
    reason: z.string().trim().max(500).default(""),
    staff_name: z.string().trim().min(1).max(100),
  })
  .strict()
  .refine((b) => b.decision === "approve" || b.reason.length > 0, {
    message: "reason is required for reject and defer",
    path: ["reason"],
  });

export async function postDecision(req: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "body must be JSON");
  }
  const b = decisionBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid decision", b.error.issues);
  const d = await v1.defaults();
  const [w, summary] = await Promise.all([
    worklistFile(d.dataset, d.asOf),
    summaryFile(d.dataset, d.asOf),
  ]);
  const row = w?.byPid.get(b.data.pid);
  if (!row) return fail(404, "unknown pid (not in the worklist)");
  if (row.action !== b.data.action_shown)
    return fail(409, `action_shown does not match the current action (${row.action})`);
  const store = await decisionStore();
  const rec = store.add({
    ...b.data,
    rule_id: row.rule_id,
    engine_version: summary!.engine_version,
  });
  return json({ decision: rec, store: store.mode }, 201);
}

const listQuery = z
  .object({
    pid: z.string().regex(PID).optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(100),
  })
  .strict();

const params = (req: Request) =>
  Object.fromEntries([...new URL(req.url).searchParams].filter(([, v]) => v !== ""));

export async function getDecisions(req: Request): Promise<Response> {
  const q = listQuery.safeParse(params(req));
  if (!q.success) return fail(400, "invalid query", q.error.issues);
  const store = await decisionStore();
  return json({ store: store.mode, decisions: store.list(q.data) });
}

const csvCell = (v: unknown) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formulas
  return `"${s.replace(/"/g, '""')}"`;
};

export async function exportDecisionsCsv(): Promise<Response> {
  const store = await decisionStore();
  const cols = [
    "id",
    "ts",
    "pid",
    "action_shown",
    "decision",
    "reason",
    "staff_name",
    "rule_id",
    "engine_version",
  ] as const;
  const lines = [
    "# SIGNAL decision log (pseudonymised IDs). Decisions are recorded only; no customer is contacted.",
    cols.join(","),
    ...store.list().map((r) => cols.map((c) => csvCell(r[c])).join(",")),
  ];
  return new Response(lines.join("\n") + "\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="signal_decisions.csv"',
    },
  });
}
