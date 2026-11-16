// SIGNAL API: serves the engine's build output and stores staff decisions.
// Every input is validated with zod; unknown pids are rejected; reasons are capped at 500 characters.
import { z } from "zod";

import { decisionStore } from "./decision-store";
import { customerFile, engineData } from "./engine-data";
import { DECISIONS } from "./types";

const PID = /^C-\d{5}$/;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
const fail = (status: number, error: string, issues?: unknown) =>
  json({ error, ...(issues ? { issues } : {}) }, status);

const worklistQuery = z
  .object({
    action: z.enum(["Help", "Service first", "Sell", "Investigate", "Wait"]).optional(),
    risk_band: z.enum(["High", "Elevated", "Watch", "Normal"]).optional(),
    segment: z.string().min(1).max(50).optional(),
    early_warning: z.enum(["true", "false"]).optional(),
    q: z
      .string()
      .max(7)
      .regex(/^[Cc]?-?\d*$/)
      .optional(), // pseudonym search: a full or partial pseudonym such as "C-06389" or "6389"
    order: z.enum(["usd", "raw"]).default("usd"),
    page: z.coerce.number().int().min(0).default(0),
    size: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

const params = (req: Request) =>
  Object.fromEntries([...new URL(req.url).searchParams].filter(([, v]) => v !== ""));

export async function getWorklist(req: Request): Promise<Response> {
  const q = worklistQuery.safeParse(params(req));
  if (!q.success) return fail(400, "invalid query", q.error.issues);
  const { rows } = await engineData();
  const { action, risk_band, segment, early_warning, order, page, size } = q.data;
  const needle = q.data.q?.toUpperCase();
  const filtered = rows
    .filter(
      (r) =>
        (!action || r.action === action) &&
        (!risk_band || r.risk_band === risk_band) &&
        (!segment || r.segment === segment) &&
        (!early_warning || r.early_warning === (early_warning === "true")) &&
        (!needle || r.pid.includes(needle)),
    )
    .sort((a, b) => (order === "usd" ? a.rank_usd - b.rank_usd : a.rank_raw - b.rank_raw));
  return json({
    total: filtered.length,
    page,
    size,
    order,
    rows: filtered.slice(page * size, page * size + size),
  });
}

export async function getCustomer(pid: string): Promise<Response> {
  if (!PID.test(pid)) return fail(400, "invalid pid");
  const c = await customerFile(pid);
  if (!c) return fail(404, "customer not in the exported set");
  const { byPid } = await engineData();
  return json({ ...(c as object), worklist: byPid.get(pid) ?? null });
}

export async function getSummary(): Promise<Response> {
  const { summary } = await engineData();
  const store = await decisionStore();
  return json({ ...summary, decision_store: store.mode });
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
  const { byPid, summary } = await engineData();
  const row = byPid.get(b.data.pid);
  if (!row) return fail(404, "unknown pid (not in the worklist)");
  if (row.action !== b.data.action_shown)
    return fail(409, `action_shown does not match the current action (${row.action})`);
  const store = await decisionStore();
  const rec = store.add({
    ...b.data,
    rule_id: row.rule_id,
    engine_version: summary.engine_version,
  });
  return json({ decision: rec, store: store.mode }, 201);
}

const listQuery = z
  .object({
    pid: z.string().regex(PID).optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(100),
  })
  .strict();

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
