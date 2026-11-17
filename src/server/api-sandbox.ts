// J4 threshold sandbox (supervisors). Runs the engine's rules with changed thresholds, server-side, without
// touching the live configuration. "Propose config change" stores an audited proposal; ANOTHER supervisor must
// approve it (four-eyes). Only then is the change written to $SIGNAL_DATA_DIR/config/<dataset>.json, which the
// engine applies on the next local rebuild (SIGNAL_APPROVED_CONFIG_DIR). Committed outputs never use it.
import { z } from "zod";

import { getIndex, isKnown } from "./engine-data";
import { ipHash, type Auth } from "./security/session";
import type { SignalStore } from "./security/store";
import { capability, runPython } from "./upload";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
const fail = (status: number, error: string, issues?: unknown) =>
  json({ error, ...(issues ? { issues } : {}) }, status);

export const SANDBOX_KEYS: Record<string, [number, number]> = {
  help_gap_excess_min: [0.5, 10],
  "early_warning.min_overdue_ratio": [1, 10],
  "early_warning.max_recency": [1, 89],
  sell_max_products: [0, 10],
  investigate_recent_days: [1, 89],
  "risk_band_edges.Normal": [1, 88],
  "risk_band_edges.Watch": [1, 88],
  "risk_band_edges.Elevated": [1, 88],
};
const overrides = z
  .record(z.string(), z.number().finite())
  .refine(
    (o) => Object.keys(o).length > 0 && Object.keys(o).length <= 8,
    "between 1 and 8 thresholds",
  )
  .refine(
    (o) => Object.keys(o).every((k) => k in SANDBOX_KEYS),
    "only the sandbox thresholds can change",
  )
  .refine(
    (o) =>
      Object.entries(o).every(
        ([k, v]) => !SANDBOX_KEYS[k] || (v >= SANDBOX_KEYS[k][0] && v <= SANDBOX_KEYS[k][1]),
      ),
    "a value is outside its allowed range",
  );

async function audit(store: SignalStore, req: Request, a: Auth, event: string, details: unknown) {
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event,
    pid: null,
    details: JSON.stringify(details),
  });
}
async function body(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}
const yamlPath = (ds: string) =>
  ds.startsWith("up_")
    ? `${process.env["SIGNAL_DATA_DIR"] ?? "data"}/datasets/${ds}.yaml`
    : `datasets/${ds}.yaml`;

export async function run(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
) {
  if (!p.dataset || !p.asOf || !(await isKnown(p.dataset, p.asOf)))
    return fail(404, "unknown dataset or scoring date");
  const cap = await capability();
  if (!cap.enabled) return fail(503, `The sandbox needs the Python engine. ${cap.reason}`);
  const b = z
    .object({ overrides })
    .strict()
    .safeParse(await body(req));
  if (!b.success) return fail(400, "invalid thresholds", b.error.issues);
  // the engine validates again (ranges, increasing band edges); only validated numbers reach the argument
  const bundled = !p.dataset.startsWith("up_");
  if (bundled) {
    const fs = await import("node:fs");
    if (!fs.existsSync(`data/cache/${p.dataset}/canonical.parquet`))
      return fail(
        503,
        "The sandbox needs this dataset's ingested data on this machine (run `make all` with the data files).",
      );
  }
  // the engine validates again (ranges, increasing band edges); only validated numbers reach the argument
  const r = await runPython(
    [
      "sandbox",
      "--dataset",
      yamlPath(p.dataset),
      "--as-of",
      p.asOf,
      "--overrides",
      JSON.stringify(b.data.overrides),
    ],
    undefined,
    { bundled },
  );
  if (r.code !== 0)
    return fail(400, (r.stderr.trim().split("\n").at(-1) ?? "sandbox failed").slice(0, 300));
  await audit(store, req, a, "sandbox_run", {
    dataset: p.dataset,
    as_of: p.asOf,
    overrides: b.data.overrides,
  });
  return json(JSON.parse(r.stdout));
}

interface Proposal {
  id: string;
  dataset: string;
  as_of: string;
  overrides: Record<string, number>;
  reason: string;
  proposed_by: string;
  proposed_name: string;
  proposed_at: string;
  engine_version: string;
  status: "pending" | "approved" | "rejected";
  reviewed_by?: string;
  reviewed_name?: string;
  reviewed_at?: string;
  review_reason?: string;
  result?: unknown;
}
const KEY = "config_proposals";
/** The stored proposals plus the raw value they came from (for compare-and-set writes). */
async function load(s: SignalStore): Promise<{ raw: string | null; ps: Proposal[] }> {
  const raw = await s.getSetting(KEY);
  return { raw, ps: JSON.parse(raw ?? "[]") as Proposal[] };
}
/** Atomic save: false if someone else changed the proposals since `raw` was read. */
const save = (s: SignalStore, raw: string | null, ps: Proposal[]) =>
  s.casSetting(KEY, raw, JSON.stringify(ps));
const CONFLICT = "the proposals changed at the same time; reload and try again";

export async function list(store: SignalStore, dataset?: string) {
  return json({
    proposals: (await load(store)).ps.filter((p) => !dataset || p.dataset === dataset).reverse(),
  });
}

const proposeBody = z
  .object({ overrides, reason: z.string().trim().min(1).max(500), result: z.unknown().optional() })
  .strict();

export async function propose(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
) {
  if (!p.dataset || !p.asOf || !(await isKnown(p.dataset, p.asOf)))
    return fail(404, "unknown dataset or scoring date");
  const b = proposeBody.safeParse(await body(req));
  if (!b.success) return fail(400, "thresholds and a reason are required", b.error.issues);
  const { raw, ps } = await load(store);
  const pr: Proposal = {
    id: `cp${ps.length + 1}`,
    dataset: p.dataset,
    as_of: p.asOf,
    overrides: b.data.overrides,
    reason: b.data.reason,
    proposed_by: a.user.id,
    proposed_name: a.user.display_name,
    proposed_at: new Date().toISOString(),
    engine_version: (await getIndex()).engine_version,
    status: "pending",
    result: b.data.result,
  };
  if (!(await save(store, raw, [...ps, pr]))) return fail(409, CONFLICT);
  await audit(store, req, a, "config_proposed", {
    proposal: pr.id,
    dataset: pr.dataset,
    overrides: pr.overrides,
  });
  return json({ proposal: pr }, 201);
}

const reviewBody = z
  .object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().min(1).max(500) })
  .strict();

export async function review(req: Request, store: SignalStore, a: Auth, id: string | undefined) {
  const b = reviewBody.safeParse(await body(req));
  if (!b.success) return fail(400, "a decision and a reason are required", b.error.issues);
  const { raw, ps } = await load(store);
  const pr = ps.find((x) => x.id === id);
  if (!pr) return fail(404, "no such proposal");
  if (pr.status !== "pending") return fail(409, "this proposal is not pending");
  if (pr.proposed_by === a.user.id)
    return fail(403, "four-eyes rule: you cannot approve or reject your own proposal");
  pr.status = b.data.decision === "approve" ? "approved" : "rejected";
  pr.reviewed_by = a.user.id;
  pr.reviewed_name = a.user.display_name;
  pr.reviewed_at = new Date().toISOString();
  pr.review_reason = b.data.reason;
  // compare-and-set first: of two simultaneous reviews exactly one wins, and only the winner writes the file
  if (!(await save(store, raw, ps))) return fail(409, CONFLICT);
  if (pr.status === "approved") {
    // record the approved change for the next local rebuild; the running outputs are not touched
    const fs = await import("node:fs");
    const dir = `${process.env["SIGNAL_DATA_DIR"] ?? "data"}/config`;
    fs.mkdirSync(dir, { recursive: true });
    const nested: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(pr.overrides)) {
      const parts = k.split(".");
      let node = nested;
      for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
      node[parts.at(-1)!] = v;
    }
    fs.writeFileSync(
      `${dir}/${pr.dataset}.json`,
      JSON.stringify(
        {
          proposal: pr.id,
          approved_by: pr.reviewed_name,
          approved_at: pr.reviewed_at,
          engine_version: pr.engine_version,
          overrides: nested,
        },
        null,
        1,
      ),
    );
  }
  await audit(store, req, a, pr.status === "approved" ? "config_approved" : "config_rejected", {
    proposal: pr.id,
    dataset: pr.dataset,
  });
  return json({ proposal: pr });
}
