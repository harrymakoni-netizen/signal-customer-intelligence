// SIGNAL API v1: one versioned API over the engine's data layer (outputs/engine).
// Every response carries meta {engine_version, dataset, as_of, generated_at, capabilities}.
// All inputs are validated with zod; datasets and dates must exist in index.json.
import { z } from "zod";
import seedDefinitions from "../../config/definitions.json";
import { callScript } from "./call-script";

import {
  getAudit,
  getEvaluation,
  getIndex,
  getRhythm,
  getSummary,
  getTimelines,
  getAlerts,
  getDirectory,
  getRevenue,
  getProfiles,
  getService,
  getTrends,
  getValidation,
  getIntake,
  getDrift,
  getConsistency,
  getModules,
  getManagement,
  getMerchantCustomers,
  getWorklist,
  getSegments,
  isKnown,
  type AuditRowApi,
} from "./engine-data";

export const ACTIONS = ["Help", "Service first", "Sell", "Investigate", "Wait"] as const;
const PID = /^C-\d{5}$/;
const SLOPE_MOVERS = 12;

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
export const fail = (status: number, error: string, issues?: unknown) =>
  json({ error, ...(issues ? { issues } : {}) }, status);

const params = (req: Request) =>
  Object.fromEntries([...new URL(req.url).searchParams].filter(([, v]) => v !== ""));
const pathParams = z.object({
  dataset: z.string().regex(/^[a-z0-9_]{1,64}$/),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function meta(dataset: string, asOf: string) {
  const [idx, s] = await Promise.all([getIndex(), getSummary(dataset, asOf)]);
  return {
    engine_version: s?.engine_version ?? idx.engine_version,
    dataset,
    as_of: asOf,
    generated_at: idx.generated_at,
    capabilities: s?.capabilities ?? {},
    engineering_test_only: s?.engineering_test_only ?? false,
  };
}

/** Validates {dataset, asOf}; returns a 400/404 Response, or the checked values. */
export async function scope(p: { dataset?: string; asOf?: string }) {
  const r = pathParams.safeParse(p);
  if (!r.success) return fail(400, "invalid dataset or date", r.error.issues);
  if (!(await isKnown(r.data.dataset, r.data.asOf)))
    return fail(404, "unknown dataset or scoring date");
  return r.data;
}

export function health(): Response {
  return json({ status: "ok" });
}

export async function datasets(): Promise<Response> {
  const idx = await getIndex();
  return json({
    meta: { engine_version: idx.engine_version, generated_at: idx.generated_at },
    default_dataset: idx.default_dataset,
    datasets: idx.datasets,
  });
}

export async function summary(
  p: { dataset?: string; asOf?: string },
  extra: Record<string, unknown> = {},
) {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const [s, w] = await Promise.all([
    getSummary(sc.dataset, sc.asOf),
    getWorklist(sc.dataset, sc.asOf),
  ]);
  const distinct = (xs: (string | null)[]) =>
    [...new Set(xs.filter((x): x is string => !!x))].sort();
  const TIER_ORDER = ["Top value", "High value", "Core"];
  const tiers = distinct((w?.rows ?? []).map((r) => r.tier_segment));
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    ...s,
    segments: distinct((w?.rows ?? []).map((r) => r.segment)),
    tiers: [
      ...TIER_ORDER.filter((t) => tiers.includes(t)),
      ...tiers.filter((t) => !TIER_ORDER.includes(t)),
    ],
    ...extra,
  });
}

const CCYS = ["USD", "EUR", "GBP", "ZAR", "ZWG"];
function mix(rows: AuditRowApi[]) {
  const ccys = [...new Set([...CCYS, ...rows.map((r) => r.currency)])];
  return ccys.map((ccy) => {
    const n = rows.filter((r) => r.currency === ccy).length;
    return { ccy, n, pct: rows.length ? (n / rows.length) * 100 : 0 };
  });
}

export async function audit(
  p: { dataset?: string; asOf?: string },
  req: Request,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const q = z
    .object({ k: z.coerce.number().int().min(1).max(500).default(20) })
    .strict()
    .safeParse(params(req));
  if (!q.success) return fail(400, "invalid query", q.error.issues);
  const k = q.data.k;
  const { file, byRaw, byUsd } = await getAudit(sc.dataset);
  const m = await meta(sc.dataset, sc.asOf);
  if (!file?.enabled)
    return json({
      meta: m,
      enabled: false,
      reason: file?.reason ?? "currency audit not available",
    });
  const raw = byRaw.slice(0, k),
    usd = byUsd.slice(0, k);
  const usdSet = new Set(usd.map((r) => r.pid));
  const common = raw.filter((r) => usdSet.has(r.pid)).length;
  // Rank-shift movers: the largest |raw_rank - usd_rank| among the union of both top-K lists.
  const pool = [...new Map([...raw, ...usd].map((r) => [r.pid, r])).values()];
  const movers = pool
    .sort(
      (a, b) =>
        Math.abs(b.raw_rank - b.usd_rank) - Math.abs(a.raw_rank - a.usd_rank) ||
        a.pid.localeCompare(b.pid),
    )
    .slice(0, SLOPE_MOVERS);
  const { columns: _c, rows: _r, topk, ...rest } = file;
  return json({
    meta: m,
    ...rest,
    topk_all: topk,
    k,
    topk: {
      common,
      replaced: k - common,
      replaced_pct: ((k - common) / k) * 100,
      raw_mix: mix(raw),
      usd_mix: mix(usd),
    },
    raw,
    usd,
    movers,
  });
}

export async function evaluation(p: { dataset?: string; asOf?: string }): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const [ev, validation] = await Promise.all([
    getEvaluation(sc.dataset),
    getValidation(sc.dataset),
  ]);
  return json({ meta: await meta(sc.dataset, sc.asOf), ...ev, validation_v2: validation });
}

export async function modules(
  p: { dataset?: string; asOf?: string },
  allowed: Allowed = null,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const m = await getModules(sc.dataset, sc.asOf);
  if (!m) return fail(404, "no module report for this date (run engine build)");
  const { evidence, ...rest } = m;
  // the win-back list shows only the signed-in person's own customers (portfolio or branch)
  let winback = rest.winback;
  if (allowed) {
    const dir = await getDirectory(sc.dataset);
    const rows = winback.rows.filter((r) => allowed(r.pid, dir.byPid.get(r.pid) ?? null));
    winback = { ...winback, rows, silent: rows.length };
  }
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    ...rest,
    winback,
    evidence_customers: Object.keys(evidence).length,
  });
}

export async function consistency(p: { dataset?: string; asOf?: string }): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const c = await getConsistency(sc.dataset, sc.asOf);
  if (!c) return fail(404, "no consistency review for this date (run engine build)");
  return json({ meta: await meta(sc.dataset, sc.asOf), ...c });
}

export async function drift(p: { dataset?: string; asOf?: string }): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const d = await getDrift(sc.dataset);
  if (!d) return fail(404, "no monitoring report for this dataset (run engine build)");
  return json({ meta: await meta(sc.dataset, sc.asOf), ...d });
}

/** Monthly dormancy trend for the dataset (default definition: 90 days with no customer-initiated transaction). */
export async function trends(p: { dataset?: string; asOf?: string }): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const t = await getTrends(sc.dataset);
  if (!t) return fail(404, "no dormancy trend for this dataset (run engine build)");
  return json({ meta: await meta(sc.dataset, sc.asOf), ...t });
}

export async function intake(p: { dataset?: string; asOf?: string }): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const i = await getIntake(sc.dataset);
  if (!i) return fail(404, "no intake report for this dataset (run engine build)");
  return json({ meta: await meta(sc.dataset, sc.asOf), ...i });
}

/**
 * Demo path: pinned customers chosen deterministically from the engine worklist (rank_usd order):
 * the top-ranked customer of each action (for Help: the top-ranked one with the account-restriction caution,
 * if any), the top-ranked early-warning flag, and the top-ranked Insufficient-evidence customer whose action is
 * Wait (abstention) at the dataset's evidence-demo date.
 */
export async function demoPath(p: { dataset?: string; asOf?: string }): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const w = await getWorklist(sc.dataset, sc.asOf);
  const rows = [...(w?.rows ?? [])].sort((a, b) => a.rank_usd - b.rank_usd);
  const pins: { pid: string; as_of: string; why: string; action: string }[] = [];
  const add = (r: (typeof rows)[number] | undefined, why: string, asOf = sc.asOf) => {
    if (r && !pins.some((x) => x.pid === r.pid && x.as_of === asOf))
      pins.push({ pid: r.pid, as_of: asOf, why, action: r.action });
  };
  for (const a of ACTIONS) {
    const restricted =
      a === "Help"
        ? rows.find((r) => r.action === a && r.gates.some((g) => g.name === "account_restriction"))
        : undefined;
    add(
      restricted ?? rows.find((r) => r.action === a),
      restricted ? "Top-ranked Help with the restriction caution" : `Top-ranked ${a}`,
    );
  }
  add(
    rows.find((r) => r.early_warning),
    "Top-ranked early-warning flag",
  );
  const ds = (await getIndex()).datasets.find((d) => d.name === sc.dataset)!;
  const demo = ds.dates.find((d) => d.role === "evidence_demo")?.as_of;
  if (demo) {
    const dw = await getWorklist(sc.dataset, demo);
    const ins = [...(dw?.rows ?? [])]
      .sort((a, b) => a.rank_usd - b.rank_usd)
      .filter((r) => r.evidence === "Insufficient");
    // prefer the abstention case (Wait); a restricted, recently active one shows Investigate instead
    add(ins.find((r) => r.action === "Wait") ?? ins[0], `Insufficient evidence at ${demo}`, demo);
  }
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    rule: "Top-ranked customer (USD order) for each action (Help: the top-ranked one with the restriction caution, if any), the top-ranked early-warning flag, and the top-ranked Insufficient-evidence customer (action Wait: abstention) at the evidence-demo date.",
    pins,
  });
}

/** Small-cell rule shared with the engine: counts rounded to 5, under 10 shown as suppressed. */
export const mgmtCell = (n: number) =>
  n < 10 ? { value: null, suppressed: true } : { value: 5 * Math.round(n / 5), suppressed: false };

/** Management view: engine aggregates for this date, the previous scoring date's KPIs, and decision counts. */
export async function management(
  p: { dataset?: string; asOf?: string },
  decisions: { decision: string; status: string }[],
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const m = await getManagement(sc.dataset, sc.asOf);
  if (!m) return fail(404, "no management view for this date (run engine build)");
  const ds = (await getIndex()).datasets.find((d) => d.name === sc.dataset)!;
  const earlier = ds.dates
    .map((d) => d.as_of)
    .filter((d) => d < sc.asOf)
    .sort();
  const prevDate = earlier.at(-1) ?? null;
  const prev = prevDate ? await getManagement(sc.dataset, prevDate) : null;
  const count = (f: (d: { decision: string; status: string }) => boolean) =>
    mgmtCell(decisions.filter(f).length);
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    ...m,
    previous: prev ? { as_of: prevDate, kpis: (prev as { kpis: unknown }).kpis } : null,
    decisions: {
      total: count(() => true),
      by_decision: Object.fromEntries(
        ["approve", "reject", "defer", "propose"].map((k) => [k, count((d) => d.decision === k)]),
      ),
      by_status: Object.fromEntries(
        ["final", "pending_approval", "approved", "rejected"].map((k) => [
          k,
          count((d) => d.status === k),
        ]),
      ),
      note: "Decisions recorded by staff for this dataset and scoring date (no customer is contacted); same small-cell rule.",
    },
  });
}

/** Plain words a user may type for what to do (search by status). */
const ACTION_WORDS: Record<string, string> = {
  Help: "check in gone quiet",
  "Service first": "fix an issue first",
  Sell: "offer a product",
  Investigate: "account control check",
  Wait: "no action needed yet",
};

const worklistQuery = z
  .object({
    action: z.enum(ACTIONS).optional(),
    risk_band: z.enum(["High", "Elevated", "Watch", "Normal"]).optional(),
    segment: z.string().min(1).max(50).optional(),
    tier: z.enum(["Top value", "High value", "Core"]).optional(),
    early_warning: z.enum(["true", "false"]).optional(),
    branch: z.string().min(1).max(60).optional(),
    province: z.string().min(1).max(60).optional(),
    recency_min: z.coerce.number().int().min(0).max(3650).optional(),
    recency_max: z.coerce.number().int().min(0).max(3650).optional(),
    overdue_min: z.coerce.number().min(0).max(1000).optional(),
    overdue_max: z.coerce.number().min(0).max(1000).optional(),
    behaviour_segment: z.coerce.number().int().min(1).max(20).optional(), // engine k-means segment
    product: z.string().trim().min(1).max(60).optional(), // a product the customer holds (exact name from the extract)
    stage: z.enum(["Early warning", "At risk", "Dormant"]).optional(), // alert stage
    q: z
      .string()
      .trim()
      .max(60)
      .regex(/^[\p{L}\p{N} .'-]*$/u)
      .optional(), // search: a full or partial pseudonym ("C-06389", "6389"), a synthetic name, or a branch
    enrich: z.enum(["1"]).optional(), // add each row's directory entry, money and alert
    order: z.enum(["usd", "raw"]).default("usd"),
    page: z.coerce.number().int().min(0).default(0),
    size: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

/** The filtered, ordered worklist for a query (shared by the JSON page and the CSV export). */
export type Allowed =
  ((pid: string, person: import("./engine-data").Person | null) => boolean) | null;

async function filteredWorklist(
  p: { dataset?: string; asOf?: string },
  req: Request,
  hidden: Set<string>,
  allowed: Allowed = null,
) {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const q = worklistQuery.safeParse(params(req));
  if (!q.success) return fail(400, "invalid query", q.error.issues);
  const w = await getWorklist(sc.dataset, sc.asOf);
  const { action, risk_band, segment, tier, early_warning, order, page, size } = q.data;
  const {
    branch,
    province,
    recency_min,
    recency_max,
    overdue_min,
    overdue_max,
    behaviour_segment,
  } = q.data;
  if (province)
    return fail(400, "province is not available in this dataset's worklist; try branch");
  const labels = behaviour_segment ? (await getSegments(sc.dataset))?.dates[sc.asOf]?.labels : "";
  if (behaviour_segment && !labels)
    return fail(400, "behavioural segments are not built for this dataset and date");
  const needle = q.data.q?.toUpperCase();
  const { product, stage } = q.data;
  const dir = allowed || needle ? await getDirectory(sc.dataset) : null;
  // search words: ID, name, branch, segment, product (held or suggested), what to do and the alert stage
  const [prof, alr] =
    needle || product || stage
      ? await Promise.all([getProfiles(sc.dataset, sc.asOf), getAlerts(sc.dataset, sc.asOf)])
      : [null, null];
  const heldNames = (pid: string): string[] => {
    const e = prof?.byPid[pid];
    return e ? e[2].map((i) => prof!.products[i] ?? "").filter(Boolean) : [];
  };
  const matches = (
    pid: string,
    r: {
      segment: string | null;
      branch: string | null;
      suggested_product: string | null;
      action: string;
    },
  ) => {
    if (!needle) return true;
    if (pid.includes(needle) || pid.replace("C-", "").includes(needle.replace(/^C-?/, "")))
      return true;
    const who = dir?.byPid.get(pid);
    const hay = [
      who?.display_name,
      who?.branch,
      r.segment,
      r.branch,
      r.suggested_product,
      ACTION_WORDS[r.action],
      alr?.byPid.get(pid)?.stage,
      ...heldNames(pid),
    ];
    return hay.some((v) => !!v && String(v).toUpperCase().includes(needle));
  };
  const filtered = (w?.rows ?? [])
    .filter(
      (r) =>
        (!action || r.action === action) &&
        (!branch || r.branch === branch) &&
        (recency_min === undefined || r.recency >= recency_min) &&
        (recency_max === undefined || r.recency <= recency_max) &&
        (overdue_min === undefined || r.overdue_ratio > overdue_min) &&
        (overdue_max === undefined || r.overdue_ratio <= overdue_max) &&
        (!behaviour_segment || labels![Number(r.pid.slice(2)) - 1] === String(behaviour_segment)) &&
        (!risk_band || r.risk_band === risk_band) &&
        (!segment || r.segment === segment) &&
        (!tier || r.tier_segment === tier) &&
        (!early_warning || r.early_warning === (early_warning === "true")) &&
        matches(r.pid, r) &&
        (!product || heldNames(r.pid).includes(product)) &&
        (!stage || alr?.byPid.get(r.pid)?.stage === stage) &&
        (!allowed || allowed(r.pid, dir?.byPid.get(r.pid) ?? null)) &&
        !hidden.has(r.pid),
    )
    .sort((a, b) => (order === "usd" ? a.rank_usd - b.rank_usd : a.rank_raw - b.rank_raw));
  return { sc, q: q.data, filtered };
}

export async function worklist(
  p: { dataset?: string; asOf?: string },
  req: Request,
  hidden: Set<string> = new Set(), // J2: pilot holdout customers (normal service, not on the worklist)
  allowed: Allowed = null, // the user's portfolio or branch
  leads?: Map<string, string[]>, // Run 3: campaign names per customer (enrich only)
): Promise<Response> {
  const r = await filteredWorklist(p, req, hidden, allowed);
  if (r instanceof Response) return r;
  const { sc, filtered } = r;
  const { order, page, size } = r.q;
  const pageRows = filtered.slice(page * size, page * size + size);
  if (r.q.enrich) {
    const [rev, al, dir] = await Promise.all([
      getRevenue(sc.dataset, sc.asOf),
      getAlerts(sc.dataset, sc.asOf),
      getDirectory(sc.dataset),
    ]);
    return json({
      meta: await meta(sc.dataset, sc.asOf),
      total: filtered.length,
      page,
      size,
      order,
      pilot_holdout_hidden: hidden.size,
      rows: pageRows.map((row) => ({
        ...row,
        person: dir.byPid.get(row.pid) ?? null,
        money: rev?.byPid.get(row.pid) ?? null,
        alert: al?.byPid.get(row.pid) ?? null,
        campaigns: leads?.get(row.pid) ?? [],
      })),
    });
  }
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    total: filtered.length,
    page,
    size,
    order,
    pilot_holdout_hidden: hidden.size,
    rows: pageRows,
  });
}

const csvCell = (v: unknown) => {
  const t = v === null || v === undefined ? "" : String(v);
  // quote everything that could break the row; neutralise spreadsheet formulas
  const safe = /^[=+\-@]/.test(t) ? `'${t}` : t;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The filtered worklist as CSV (same filters as the JSON page, all rows, pseudonyms only). */
export async function worklistCsv(
  p: { dataset?: string; asOf?: string },
  req: Request,
  hidden: Set<string> = new Set(),
  allowed: Allowed = null,
): Promise<Response> {
  const r = await filteredWorklist(p, req, hidden, allowed);
  if (r instanceof Response) return r;
  const cols = [
    "rank_usd",
    "pid",
    "action",
    "reason",
    "rule_id",
    "risk_band",
    "recency",
    "med_gap",
    "overdue_ratio",
    "evidence",
    "segment",
    "branch",
    "tier_segment",
    "suggested_product",
  ] as const;
  const lines = [cols.join(",")];
  for (const row of r.filtered) lines.push(cols.map((c) => csvCell(row[c])).join(","));
  return new Response(lines.join("\n") + "\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="signal-worklist-${r.sc.dataset}-${r.sc.asOf}.csv"`,
    },
  });
}

export async function customer(
  p: {
    dataset?: string;
    asOf?: string;
    pid?: string;
  },
  allowed: Allowed = null,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  if (!p.pid || !PID.test(p.pid)) return fail(400, "invalid pid");
  const pid = p.pid;
  if (allowed && !allowed(pid, (await getDirectory(sc.dataset)).byPid.get(pid) ?? null))
    return fail(403, "This customer is outside your portfolio.");
  const [w, rhythm, timelines, a] = await Promise.all([
    getWorklist(sc.dataset, sc.asOf),
    getRhythm(sc.dataset, sc.asOf),
    getTimelines(sc.dataset),
    getAudit(sc.dataset),
  ]);
  const decision = w?.byPid.get(pid) ?? null;
  const rh = rhythm.get(pid) ?? null;
  const timeline = timelines.get(pid) ?? null;
  const auditRow = a.byPid.get(pid) ?? null;
  const mods = await getModules(sc.dataset, sc.asOf);
  const inModules =
    !!mods && (pid in mods.evidence || mods.winback.rows.some((r) => r.pid === pid));
  if (!decision && !rh && !timeline && !auditRow && !inModules)
    return fail(404, "customer not in this dataset's outputs");
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    pid,
    info: {
      segment: decision?.segment ?? rh?.segment ?? null,
      branch: decision?.branch ?? rh?.branch ?? null,
      currency: auditRow?.currency ?? timeline?.find((t) => t.qualifying)?.currency ?? null,
    },
    decision,
    rhythm: rh,
    timeline,
    audit: auditRow,
    ...(await customerExtras(sc.dataset, sc.asOf, pid)),
    // Stage I: module evidence lines for this customer (only from modules that are ON for this dataset)
    module_evidence: (() => {
      const m = mods;
      if (!m) return [];
      const lines = [...(m.evidence[pid] ?? [])];
      const wb = m.winback.rows.findIndex((r) => r.pid === pid);
      if (wb >= 0)
        lines.push(
          `Win-back track: position ${wb + 1} of the top ${m.winback.rows.length} (${m.winback.mode} mode)`,
        );
      return lines;
    })(),
  });
}

/** The default dataset and date (for the unversioned aliases). */
export async function defaults() {
  const idx = await getIndex();
  const ds = idx.datasets.find((d) => d.name === idx.default_dataset) ?? idx.datasets[0]!;
  return { dataset: ds.name, asOf: ds.default_as_of };
}

// ---- Final round: money, alerts, service issues and the customer's directory entry ----------------------------------
const TTC = seedDefinitions.time_to_churn;
/** "Of customers like this one, 70% were still silent 30 more days later", or the plain "not enough similar customers". */
const ttcLine = (share: number | null | undefined, days: number) =>
  share === null || share === undefined
    ? TTC.unavailable.replace("{days}", String(days))
    : TTC.template
        .replace("{pct}", String(Math.round(share * 100)))
        .replace("{days}", String(days));

/** Money, alert stage, service issues and directory entry for one customer (null parts when the files are absent). */
const monthName = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
/** Plain words for the engine's profile reason codes (the engine decides which apply; this only words them). */
function reasonText(r: (string | number)[], channels: string[]): string {
  const [code, a, b] = r;
  if (code === "issue") return `Unresolved ${a} since ${monthName(String(b))}.`;
  if (code === "kyc")
    return `KYC is ${String(a).toLowerCase()}: it needs updating before any offer.`;
  if (code === "status") return `Account status is ${String(a).toLowerCase()}.`;
  if (code === "channel")
    return `Stopped using ${channels[Number(a)]}: last used on ${monthName(String(b))}.`;
  if (code === "recurring")
    return `A regular payment is ${a} days overdue while other activity continues: may be paying bills from another bank.`;
  if (code === "fees")
    return `Fees and taxes rose by ${a} percentage points of their activity compared with the 90 days before.`;
  if (code === "balance")
    return `Balance fell ${Math.abs(Number(a))}% over 90 days, down in each month.`;
  if (code === "slowing")
    return `Activity was already slowing before they went quiet: ${b} transactions in their last 3 months of activity, down from ${a} in the 3 months before.`;
  if (code === "sudden")
    return `Activity was steady right up to the end (${a} transactions, then ${b} in the next 3 months), then stopped suddenly rather than tailing off.`;
  if (code === "big_last")
    return `Their last transaction, on ${monthName(String(a))}, was about ${b} times their usual amount.`;
  return String(code);
}
/** Plain words for the engine's next-step codes (the engine chooses the step from the action). */
export function nextStepText(
  n: (string | number | null)[] | undefined,
  channels: string[],
): string {
  const [code, a, b] = n ?? ["none"];
  switch (code) {
    case "resolve_issue":
      return `Resolve the open ${a} first. No product offer yet.`;
    case "update_kyc":
      return `Help them update their KYC (now ${String(a).toLowerCase()}) before anything else. No product offer yet.`;
    case "fix_status":
      return `Sort out the account status (${String(a).toLowerCase()}) before anything else.`;
    case "checkin_channel":
      return `Call to check in and ask about ${channels[Number(a)]} (last used ${monthName(String(b))}).`;
    case "checkin_payment":
      return "Call to check in: a regular payment has stopped while other activity continues.";
    case "checkin_digital":
      return `Call to check in, and offer to help them get started on ${channels[Number(a)]}.`;
    case "visit":
      return "Visit or invite them to the branch: a valuable customer who uses no digital channel.";
    case "checkin":
      return "Call to check in.";
    case "propose":
      return `Propose ${a} for Branch Manager approval; contact them only once it is approved.`;
    case "control_check":
      return "Check the account restriction is applied correctly. Do not contact about products.";
    case "welcome":
      return "Make a welcome call to help them start using their account.";
    case "wait_evidence":
      return "Wait: not enough history to judge yet.";
    default:
      return "No action needed yet.";
  }
}

export async function profileFacts(
  ds: string,
  asOf: string,
  pid: string,
  suggested: string | null,
) {
  const p = await getProfiles(ds, asOf);
  const row = p?.byPid[pid];
  if (!p || !row) return null;
  const [recent, before, held, reasons, next] = row;
  const names = (ix: number[]) => ix.map((i) => p.channels[i]!);
  const stopped = before.filter((i) => !recent.includes(i));
  const hl = p.highlight;
  return {
    note: p.note,
    recent_days: p.recent_days,
    channels_recent: names(recent),
    channels_before: names(before),
    channels_stopped: names(stopped),
    highlight:
      hl === null
        ? null
        : { channel: p.channels[hl]!, used: recent.includes(hl) || before.includes(hl) },
    digital_used: p.digital.some((i) => recent.includes(i)),
    products_held: held.map((i) => p.products[i]!),
    product_fit: suggested,
    reasons: reasons.map((r) => ({ code: String(r[0]), text: reasonText(r, p.channels) })),
    next_step: { code: String((next ?? ["none"])[0]), text: nextStepText(next, p.channels) },
  };
}

export async function customerExtras(ds: string, asOf: string, pid: string) {
  const [rev, al, dir, svc, wl] = await Promise.all([
    getRevenue(ds, asOf),
    getAlerts(ds, asOf),
    getDirectory(ds),
    getService(ds),
    getWorklist(ds, asOf),
  ]);
  const row = wl?.byPid.get(pid);
  const m = rev?.byPid.get(pid) ?? null;
  const share = m?.time_to_churn_share ?? null;
  const profile = await profileFacts(
    ds,
    asOf,
    pid,
    row?.action === "Sell" ? (row.suggested_product ?? null) : null,
  );
  return {
    call_script: row
      ? callScript({
          action: row.action,
          recencyDays: row.recency,
          suggestedProduct: row.action === "Sell" ? (row.suggested_product ?? null) : null,
          nextStep: profile?.next_step.text ?? null,
        })
      : null,
    person: dir.byPid.get(pid) ?? null,
    money: m
      ? {
          ...m,
          label: rev!.summary.label,
          actual_fees_note: rev!.summary.actual_fees_note,
          actual_fees_plausible: rev!.summary.actual_fees_plausible,
          time_to_churn_text: share === null ? null : ttcLine(share, 90),
          time_to_churn_horizons: [
            { days: 30, share: m.time_to_churn_30, text: ttcLine(m.time_to_churn_30, 30) },
            { days: 60, share: m.time_to_churn_60, text: ttcLine(m.time_to_churn_60, 60) },
            { days: 90, share, text: ttcLine(share, 90) },
          ],
        }
      : null,
    alert: al?.byPid.get(pid) ?? null,
    profile,
    service_issues: svc?.available
      ? (svc.byPid?.[pid] ?? []).map(([date, type, channel, resolved]) => ({
          date,
          type,
          channel,
          resolved,
        }))
      : null,
  };
}

/** Revenue aggregates for the date (no customer-level rows). */
export async function revenue(p: { dataset?: string; asOf?: string }): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const r = await getRevenue(sc.dataset, sc.asOf);
  if (!r) return fail(404, "no revenue estimate for this date (run engine build)");
  return json({ meta: await meta(sc.dataset, sc.asOf), ...r.summary });
}

export async function merchants(p: { dataset?: string; asOf?: string }, allowed: Allowed): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const [source, directory] = await Promise.all([
    getMerchantCustomers(sc.dataset, sc.asOf), getDirectory(sc.dataset),
  ]);
  if (!source?.available) return json({ available: false });
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    available: true,
    synthetic: true,
    gap_days: source.gap_days,
    merchants: (source.merchants ?? []).map((group) => ({
      id: group.id,
      label: group.label,
      customers: group.rows
        .filter((row) => !allowed || allowed(row.pid, directory.byPid.get(row.pid) ?? null))
        .map((row) => ({ ...row, display_name: directory.byPid.get(row.pid)?.display_name ?? null })),
    })),
  });
}

const alertQuery = z
  .object({
    stage: z.string().max(40).optional(),
    new: z.enum(["true", "false"]).optional(),
    unusual: z.enum(["true", "false"]).optional(),
    tier: z.string().max(20).optional(),
    page: z.coerce.number().int().min(0).default(0),
    size: z.coerce.number().int().min(1).max(200).default(25),
  })
  .strict();

/** A scoped view of the engine's existing alert order and retention measures. */
export async function retention(p: { dataset?: string; asOf?: string }, allowed: Allowed) {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const [alerts, directory] = await Promise.all([getAlerts(sc.dataset, sc.asOf), getDirectory(sc.dataset)]);
  if (!alerts) return fail(404, "Retention figures are unavailable for this date.");
  const person = (pid: string) => directory.byPid.get(pid) ?? null;
  const rows = alerts.rows.filter((row) => !allowed || allowed(row.pid, person(row.pid)));
  const known = rows.filter((row) => row.monthly_revenue_at_risk_usd !== null);
  const total = known.reduce((sum, row) => sum + row.monthly_revenue_at_risk_usd!, 0);
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    quiet_this_month: alerts.quiet_this_month_pids?.filter((pid) => !allowed || allowed(pid, person(pid))).length ?? null,
    monthly_revenue_at_risk_usd: !rows.length || known.length ? Math.round(total * 100) / 100 : null,
    missing_risk_figures: rows.filter((row) => row.days_to_dormancy > 0 && row.monthly_revenue_at_risk_usd === null).length,
    rows: rows.slice(0, 10).map((row) => ({
      pid: row.pid,
      display_name: person(row.pid)?.display_name ?? null,
      days_silent: row.days_silent,
      monthly_revenue_at_risk_usd: row.monthly_revenue_at_risk_usd,
    })),
  });
}

/** Alerts for the date, most urgent first, with each customer's directory entry. `allowed` limits the customers. */
export async function alerts(
  p: { dataset?: string; asOf?: string },
  url: URL,
  allowed: ((pid: string, person: import("./engine-data").Person | null) => boolean) | null = null,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const q = alertQuery.safeParse(Object.fromEntries(url.searchParams));
  if (!q.success) return fail(400, "invalid alert filters", q.error.issues);
  const [a, dir] = await Promise.all([getAlerts(sc.dataset, sc.asOf), getDirectory(sc.dataset)]);
  if (!a) return fail(404, "no alerts for this date (run engine build)");
  const f = q.data;
  const mine = allowed
    ? a.rows.filter((r) => allowed(r.pid, dir.byPid.get(r.pid) ?? null))
    : a.rows;
  const rows = mine.filter(
    (r) =>
      (!f.stage || r.stage === f.stage) &&
      (!f.new || r.new === (f.new === "true")) &&
      (!f.unusual || r.unusual === (f.unusual === "true")) &&
      (!f.tier || r.tier === f.tier),
  );
  // counts for this person's customers only (a portfolio or a branch), not the whole bank
  const counts = allowed
    ? {
        stages: Object.fromEntries(
          Object.keys(a.meta.stages).map((st) => [
            st,
            { value: mine.filter((r) => r.stage === st).length, suppressed: false },
          ]),
        ),
        new: { value: mine.filter((r) => r.new).length, suppressed: false },
      }
    : {};
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    ...a.meta,
    ...counts,
    total: rows.length,
    page: f.page,
    size: f.size,
    rows: rows
      .slice(f.page * f.size, (f.page + 1) * f.size)
      .map((r) => ({ ...r, person: dir.byPid.get(r.pid) ?? null })),
  });
}
