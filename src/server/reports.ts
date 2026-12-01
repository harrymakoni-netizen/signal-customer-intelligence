// Run 3: three management reports, built only from engine outputs, with the same small-cell rules as the
// engine (counts rounded to 5, groups under 10 shown as "<10", US dollars rounded to 1,000).
//   dormancy  monthly churn into dormancy (trends.json), one group at a time
//   revenue   estimated fee revenue, revenue at risk and revenue lost (revenue.json + directory)
//   worklist  what the worklist asks staff to do, by branch or segment (worklist.json + directory)
// The same functions answer "Ask SIGNAL" (src/server/api-ai.ts), so a chatbot figure always equals a report.
import { z } from "zod";

import { fail, json, meta, scope, type Allowed } from "./api-v1";
import {
  getAlerts,
  getOffers,
  getDirectory,
  getRevenue,
  getTrends,
  getWorklist,
  type Cell,
} from "./engine-data";

export const REPORT_KINDS = [
  "dormancy",
  "revenue",
  "worklist",
  "highrisk",
  "products",
  "stages",
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const REPORT_TITLES: Record<ReportKind, string> = {
  dormancy: "Dormancy trend",
  revenue: "Revenue at risk and lost",
  worklist: "Worklist summary",
  highrisk: "High-risk customers",
  products: "Products: who fits",
  stages: "Alert stages",
};
const name = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{N} &/().,'-]+$/u);
const month = z.string().regex(/^\d{4}-\d{2}$/);
export const reportFilters = z
  .object({
    segment: name.optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    branch: name.optional(),
    from: month.optional(),
    to: month.optional(),
    /** High-risk list: weekly = reaching their dormancy threshold within 7 days, monthly = within 30 days. */
    period: z.enum(["weekly", "monthly"]).optional(),
    product: z.string().trim().min(1).max(80).optional(), // a product from the offers list
    format: z.enum(["json", "csv"]).optional(),
  })
  .strict();
export type ReportFilters = z.infer<typeof reportFilters>;

export interface Report {
  kind: ReportKind;
  title: string;
  subtitle: string;
  filters: Omit<ReportFilters, "format">;
  columns: { key: string; label: string; kind: "text" | "count" | "usd" | "pct" }[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, string | number | null> | null;
  notes: string[];
  source: string;
}

const MIN = 10;
const count = (n: number): number | null => (n < MIN ? null : 5 * Math.round(n / 5));
const usdAgg = (v: number, n: number): number | null =>
  n < MIN ? null : 1000 * Math.round(v / 1000);
const cellVal = (c: Cell | undefined): number | null => (!c || c.suppressed ? null : c.value);

const REVENUE_LABEL = "Estimated fee revenue; excludes interest, balances and float.";

// ------------------------------------------------------------------------------------------ dormancy
interface TrendPoint {
  month: string;
  partial: boolean;
  sparse?: boolean;
  all: Record<string, Cell | number | null>;
  by: Record<string, Record<string, Record<string, Cell | number | null>>>;
}
export async function dormancyReport(ds: string, f: ReportFilters): Promise<Report | null> {
  const t = await getTrends(ds);
  if (!t) return null;
  const tt = t as unknown as {
    first_full_month?: string;
    points: TrendPoint[];
    definition: string;
  };
  const pick: [string, string] | null = f.segment
    ? ["segment", f.segment]
    : f.currency
      ? ["currency", f.currency]
      : f.branch
        ? ["branch", f.branch]
        : null;
  const from = f.from ?? tt.first_full_month ?? "0000-00";
  const pts = tt.points.filter((p) => p.month >= from && (!f.to || p.month <= f.to) && !p.partial);
  const notes = [tt.definition];
  const several = [f.segment, f.currency, f.branch].filter(Boolean).length > 1;
  if (several)
    notes.push(`The dormancy trend shows one group at a time; showing ${pick![0]} ${pick![1]}.`);
  if (!f.from && tt.first_full_month)
    notes.push(
      `Starts at ${tt.first_full_month}: earlier months hold about one transaction per customer, so silence cannot be told apart from missing rows.`,
    );
  const rows = pts.map((p) => {
    const c = pick ? p.by[pick[0]]?.[pick[1]] : p.all;
    const g = (k: string) => (c ? cellVal(c[k] as Cell) : null);
    const rate = c && typeof c["churn_rate"] === "number" ? (c["churn_rate"] as number) : null;
    const share =
      c && typeof c["share_dormant"] === "number" ? (c["share_dormant"] as number) : null;
    return {
      month: p.month,
      active_start: g("active_start"),
      newly_dormant: g("newly_dormant"),
      churn_rate: rate,
      returned: g("returned"),
      share_dormant: share,
    };
  });
  return {
    kind: "dormancy",
    title: REPORT_TITLES.dormancy,
    subtitle: pick
      ? pick[0] === "segment"
        ? `${pick[1]} segment`
        : pick[0] === "currency"
          ? `${pick[1]} accounts`
          : `${pick[1]} branch`
      : "All customers",
    filters: strip(f),
    columns: [
      { key: "month", label: "Month", kind: "text" },
      { key: "active_start", label: "Active at start of month", kind: "count" },
      { key: "newly_dormant", label: "Went dormant", kind: "count" },
      { key: "churn_rate", label: "Churn rate", kind: "pct" },
      { key: "returned", label: "Came back", kind: "count" },
      { key: "share_dormant", label: "Share dormant at month end", kind: "pct" },
    ],
    rows,
    totals: null,
    notes: [
      ...notes,
      "Churn rate = customers who crossed their dormancy threshold in the month ÷ customers active at its start.",
    ],
    source: "SIGNAL engine: trends.json (python -m engine build)",
  };
}

// ------------------------------------------------------------------------------------------- revenue
interface Acc {
  n: number;
  est: number;
  fees: number;
  risk: number;
  lostN: number;
  lost: number;
}
const acc = (): Acc => ({ n: 0, est: 0, fees: 0, risk: 0, lostN: 0, lost: 0 });
export async function revenueReport(
  ds: string,
  asOf: string,
  f: ReportFilters,
  allowed: Allowed,
  who: string | null = null,
): Promise<Report | null> {
  const [rev, dir] = await Promise.all([getRevenue(ds, asOf), getDirectory(ds)]);
  if (!rev) return null;
  const groupBy = f.branch ? "segment" : "branch";
  const groups = new Map<string, Acc>();
  const total = acc();
  for (const [pid, m] of rev.byPid) {
    const p = dir.byPid.get(pid) ?? null;
    if (allowed && !allowed(pid, p)) continue;
    if (f.segment && p?.segment !== f.segment) continue;
    if (f.branch && p?.branch !== f.branch) continue;
    const g = (groupBy === "branch" ? p?.branch : p?.segment) ?? "Not recorded";
    const a = groups.get(g) ?? acc();
    for (const x of [a, total]) {
      if (m.revenue_lost_usd === null) {
        x.n += 1;
        x.est += m.estimated_revenue_usd ?? 0;
        x.fees += m.actual_fees_usd ?? 0;
        x.risk += m.revenue_at_risk_usd ?? 0;
      } else {
        x.lostN += 1;
        x.lost += m.revenue_lost_usd;
      }
    }
    groups.set(g, a);
  }
  const row = (label: string, a: Acc) => ({
    group: label,
    active_customers: count(a.n),
    estimated_revenue_usd: usdAgg(a.est, a.n),
    arpu_usd: a.n >= MIN ? Math.round(a.est / a.n) : null,
    revenue_at_risk_usd: usdAgg(a.risk, a.n),
    lost_customers: count(a.lostN),
    revenue_lost_usd: usdAgg(a.lost, a.lostN),
  });
  const notes = [REVENUE_LABEL];
  if (f.currency)
    notes.push(
      "Revenue is shown in US dollars across all currencies; the currency choice applies to the dormancy trend.",
    );
  if (!rev.summary.actual_fees_plausible) notes.push(rev.summary.actual_fees_note);
  notes.push(
    "Revenue at risk = estimated revenue × the share of similar customers who were still silent 90 days later. Revenue lost = estimated revenue of customers who went dormant in the last 12 months.",
  );
  return {
    kind: "revenue",
    title: REPORT_TITLES.revenue,
    subtitle: [who, f.segment, f.branch].filter(Boolean).join(" · ") || "All customers",
    filters: strip(f),
    columns: [
      { key: "group", label: groupBy === "branch" ? "Branch" : "Segment", kind: "text" },
      { key: "active_customers", label: "Active customers", kind: "count" },
      { key: "estimated_revenue_usd", label: "Estimated revenue / year", kind: "usd" },
      { key: "arpu_usd", label: "Per customer", kind: "usd" },
      { key: "revenue_at_risk_usd", label: "Revenue at risk", kind: "usd" },
      { key: "lost_customers", label: "Went dormant (12 months)", kind: "count" },
      { key: "revenue_lost_usd", label: "Revenue lost", kind: "usd" },
    ],
    rows: [...groups.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([g, a]) => row(g, a)),
    totals: row("Total", total),
    notes,
    source: `SIGNAL engine: revenue.json for ${asOf} (python -m engine build)`,
  };
}

// ------------------------------------------------------------------------------------------ worklist
const ACTIONS = ["Help", "Service first", "Sell", "Investigate"] as const;
export async function worklistReport(
  ds: string,
  asOf: string,
  f: ReportFilters,
  allowed: Allowed,
  exact: boolean,
  who: string | null = null,
): Promise<Report | null> {
  const [w, dir] = await Promise.all([getWorklist(ds, asOf), getDirectory(ds)]);
  if (!w) return null;
  const groupBy = f.branch ? "segment" : "branch";
  const groups = new Map<string, Record<string, number>>();
  const total: Record<string, number> = {};
  for (const r of w.rows) {
    if (!(ACTIONS as readonly string[]).includes(r.action)) continue;
    const p = dir.byPid.get(r.pid) ?? null;
    if (allowed && !allowed(r.pid, p)) continue;
    const seg = p?.segment ?? r.segment;
    const br = p?.branch ?? r.branch;
    if (f.segment && seg !== f.segment) continue;
    if (f.branch && br !== f.branch) continue;
    const g = (groupBy === "branch" ? br : seg) ?? "Not recorded";
    const c = groups.get(g) ?? {};
    for (const x of [c, total]) {
      x[r.action] = (x[r.action] ?? 0) + 1;
      x["all"] = (x["all"] ?? 0) + 1;
      if (r.early_warning) x["early"] = (x["early"] ?? 0) + 1;
    }
    groups.set(g, c);
  }
  // staff with a portfolio see their own customers exactly; aggregate viewers get rounded counts
  const n = (v: number | undefined) => (exact ? (v ?? 0) : count(v ?? 0));
  const row = (label: string, c: Record<string, number>) => ({
    group: label,
    help: n(c["Help"]),
    service_first: n(c["Service first"]),
    sell: n(c["Sell"]),
    investigate: n(c["Investigate"]),
    early_warning: n(c["early"]),
    all: n(c["all"]),
  });
  return {
    kind: "worklist",
    title: REPORT_TITLES.worklist,
    subtitle: [who, f.segment, f.branch].filter(Boolean).join(" · ") || "All customers",
    filters: strip(f),
    columns: [
      { key: "group", label: groupBy === "branch" ? "Branch" : "Segment", kind: "text" },
      { key: "help", label: "Check in: gone quiet", kind: "count" },
      { key: "service_first", label: "Fix an issue first", kind: "count" },
      { key: "sell", label: "Offer a product", kind: "count" },
      { key: "investigate", label: "Account control check", kind: "count" },
      { key: "early_warning", label: "Early warnings", kind: "count" },
      { key: "all", label: "All to contact", kind: "count" },
    ],
    rows: [...groups.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([g, c]) => row(g, c)),
    totals: row("Total", total),
    notes: [
      exact
        ? "Your own customers, exact counts."
        : "Counts rounded to the nearest 5; groups under 10 customers are shown as <10.",
      "Customers on Wait (nothing to do yet) are not counted.",
    ],
    source: `SIGNAL engine: worklist.json for ${asOf} (python -m engine build)`,
  };
}

// ------------------------------------------------------------------------------------------- high risk
/** Days ahead of the as-of date that each period covers (built at request time; no new engine output). */
export const PERIOD_DAYS = { weekly: 7, monthly: 30 } as const;
/**
 * High-risk = alert stage "At risk" (silent for two-thirds of their own dormancy threshold, not dormant yet),
 * and reaching the threshold within the period counted from the as-of date. Staff get customer rows (their own
 * portfolio or branch); aggregate roles get totals only, with the usual rounding and small-cell rule.
 */
export async function highRiskReport(
  ds: string,
  asOf: string,
  f: ReportFilters,
  allowed: Allowed,
  who: string | null = null,
  staff: boolean = allowed !== null, // Relationship and Branch Managers get customer rows, even with no portfolio set
): Promise<Report | null> {
  const [al, dir] = await Promise.all([getAlerts(ds, asOf), getDirectory(ds)]);
  if (!al) return null;
  const period = f.period ?? "monthly";
  const horizon = PERIOD_DAYS[period];
  const until = new Date(`${asOf}T00:00:00Z`);
  until.setUTCDate(until.getUTCDate() + horizon);
  const inScope = al.rows.filter((r) => {
    if (r.stage !== "At risk" || r.days_to_dormancy > horizon) return false;
    const p = dir.byPid.get(r.pid) ?? null;
    if (allowed && !allowed(r.pid, p)) return false;
    if (f.segment && p?.segment !== f.segment) return false;
    if (f.branch && p?.branch !== f.branch) return false;
    return true;
  });
  const sub = [who, f.segment, f.branch].filter(Boolean).join(" · ") || "All customers";
  const label = period === "weekly" ? "this week" : "this month";
  const notes = [
    `High-risk customers: silent for two-thirds of their own dormancy threshold or more, and reaching it within ${horizon} days of ${asOf} (${label}).`,
    REVENUE_LABEL,
  ];
  if (staff) {
    const rows = inScope
      .sort(
        (a, b) =>
          a.days_to_dormancy - b.days_to_dormancy ||
          (b.revenue_at_risk_usd ?? 0) - (a.revenue_at_risk_usd ?? 0),
      )
      .slice(0, 300)
      .map((r) => {
        const p = dir.byPid.get(r.pid) ?? null;
        return {
          customer: p?.display_name ? `${p.display_name} (${r.pid})` : r.pid,
          branch: p?.branch ?? "Not recorded",
          segment: p?.segment ?? "Not recorded",
          days_silent: r.days_silent,
          days_to_dormancy: r.days_to_dormancy,
          tier: r.tier ?? "—",
          revenue_at_risk_usd: Math.round(r.revenue_at_risk_usd ?? 0),
        };
      });
    if (inScope.length > rows.length)
      notes.push(`The ${rows.length} most urgent of ${inScope.length} are listed.`);
    notes.push(
      "Your own customers: exact figures. Staff contact customers themselves; SIGNAL contacts nobody.",
    );
    return {
      kind: "highrisk",
      title: REPORT_TITLES.highrisk,
      subtitle: `${sub} · ${period}`,
      filters: strip(f),
      columns: [
        { key: "customer", label: "Customer", kind: "text" },
        { key: "branch", label: "Branch", kind: "text" },
        { key: "segment", label: "Segment", kind: "text" },
        { key: "days_silent", label: "Days silent", kind: "count" },
        { key: "days_to_dormancy", label: "Days to dormancy", kind: "count" },
        { key: "tier", label: "Value tier", kind: "text" },
        { key: "revenue_at_risk_usd", label: "Revenue at risk / year", kind: "usd" },
      ],
      rows,
      totals: {
        customer: `Total: ${inScope.length} customers`,
        customers: inScope.length, // the total as a number, for the assistant's answer
        branch: "",
        segment: "",
        days_silent: "",
        days_to_dormancy: "",
        tier: "",
        revenue_at_risk_usd: Math.round(
          inScope.reduce((t, r) => t + (r.revenue_at_risk_usd ?? 0), 0),
        ),
      },
      notes,
      source: `SIGNAL engine: alerts.json for ${asOf} (python -m engine build)`,
    };
  }
  // totals only
  const groupBy = f.branch ? "segment" : "branch";
  const groups = new Map<string, { n: number; soon: number; usd: number }>();
  const total = { n: 0, soon: 0, usd: 0 };
  for (const r of inScope) {
    const p = dir.byPid.get(r.pid) ?? null;
    const g = (groupBy === "branch" ? p?.branch : p?.segment) ?? "Not recorded";
    const a = groups.get(g) ?? { n: 0, soon: 0, usd: 0 };
    for (const x of [a, total]) {
      x.n += 1;
      if (r.days_to_dormancy <= PERIOD_DAYS.weekly) x.soon += 1;
      x.usd += r.revenue_at_risk_usd ?? 0;
    }
    groups.set(g, a);
  }
  const row = (g: string, a: { n: number; soon: number; usd: number }) => ({
    group: g,
    customers: count(a.n),
    within_week: count(a.soon),
    revenue_at_risk_usd: usdAgg(a.usd, a.n),
  });
  notes.push(
    "Totals only: no customer is listed. Counts rounded to the nearest 5; groups under 10 customers are shown as <10; US dollars to the nearest 1,000.",
  );
  return {
    kind: "highrisk",
    title: REPORT_TITLES.highrisk,
    subtitle: `${sub} · ${period} · totals only`,
    filters: strip(f),
    columns: [
      { key: "group", label: groupBy === "branch" ? "Branch" : "Segment", kind: "text" },
      { key: "customers", label: "High-risk customers", kind: "count" },
      { key: "within_week", label: "Reaching dormancy within 7 days", kind: "count" },
      { key: "revenue_at_risk_usd", label: "Revenue at risk / year", kind: "usd" },
    ],
    rows: [...groups.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([g, a]) => row(g, a)),
    totals: row("Total", total),
    notes,
    source: `SIGNAL engine: alerts.json for ${asOf} (python -m engine build)`,
  };
}

// ------------------------------------------------------------------------------- products who fit
/** How many customers fit each product (engine offers.json), with their estimated yearly fee revenue. Totals only for
 *  Marketing Head and Head Office (rounded, groups under 10 hidden); exact for the managers' own customers. */
export async function productsReport(
  ds: string,
  asOf: string,
  f: ReportFilters,
  allowed: Allowed,
  who: string | null = null,
  staff: boolean = allowed !== null,
): Promise<Report | null> {
  const [o, dir, rev] = await Promise.all([
    getOffers(ds, asOf),
    getDirectory(ds),
    getRevenue(ds, asOf),
  ]);
  if (!o) return null;
  const agg = new Map<string, { n: number; usd: number }>();
  for (const [pid, [offers]] of Object.entries(o.byPid))
    for (const r of offers) {
      const p = dir.byPid.get(pid) ?? null;
      if (allowed && !allowed(pid, p)) continue;
      if (f.segment && p?.segment !== f.segment) continue;
      if (f.branch && p?.branch !== f.branch) continue;
      const name = o.products[Number(r[0])]!;
      if (f.product && name !== f.product) continue;
      const a = agg.get(name) ?? { n: 0, usd: 0 };
      a.n += 1;
      a.usd += rev?.byPid.get(pid)?.estimated_revenue_usd ?? 0;
      agg.set(name, a);
    }
  const n = (v: number) => (staff ? v : count(v));
  const rows = [...agg.entries()]
    .sort(([, x], [, y]) => y.n - x.n)
    .map(([name, a]) => ({
      product: name,
      customers_who_fit: n(a.n),
      estimated_revenue_usd: staff ? Math.round(a.usd) : usdAgg(a.usd, a.n),
    }));
  const sub = [who, f.segment, f.branch].filter(Boolean).join(" · ") || "All customers";
  return {
    kind: "products",
    title: REPORT_TITLES.products,
    subtitle: sub,
    filters: strip(f),
    columns: [
      { key: "product", label: "Product", kind: "text" },
      { key: "customers_who_fit", label: "Customers who fit", kind: "count" },
      { key: "estimated_revenue_usd", label: "Their fee revenue / year", kind: "usd" },
    ],
    rows,
    totals: null,
    notes: [
      "Customers whose profile fits each product. Suggested only: a Branch Manager approves every offer, and nobody is contacted automatically.",
      REVENUE_LABEL,
      staff
        ? "Your own customers, exact counts."
        : "Counts rounded to the nearest 5; groups under 10 customers are shown as <10.",
    ],
    source: `SIGNAL engine: offers.json for ${asOf} (python -m engine build)`,
  };
}

// ----------------------------------------------------------------------------- alert stages by days silent
/** How many customers are in each alert stage (Early warning, At risk, Dormant). Totals only for Marketing and Head Office. */
export async function stagesReport(
  ds: string,
  asOf: string,
  f: ReportFilters,
  allowed: Allowed,
  who: string | null = null,
  staff: boolean = allowed !== null,
): Promise<Report | null> {
  const [al, dir] = await Promise.all([getAlerts(ds, asOf), getDirectory(ds)]);
  if (!al) return null;
  const STAGES = ["Early warning", "At risk", "Dormant"];
  const counts = new Map<string, number>(STAGES.map((st) => [st, 0]));
  for (const r of al.rows) {
    const p = dir.byPid.get(r.pid) ?? null;
    if (allowed && !allowed(r.pid, p)) continue;
    if (f.segment && p?.segment !== f.segment) continue;
    if (f.branch && p?.branch !== f.branch) continue;
    counts.set(r.stage, (counts.get(r.stage) ?? 0) + 1);
  }
  const n = (v: number) => (staff ? v : count(v));
  const rows = STAGES.map((st) => ({
    stage: st,
    meaning:
      st === "Early warning"
        ? "Silent for a third of their threshold (30 days on a 90-day account)"
        : st === "At risk"
          ? "Silent for two-thirds of their threshold (60 days on a 90-day account)"
          : "Reached their threshold in the last 30 days",
    customers: n(counts.get(st) ?? 0),
  }));
  return {
    kind: "stages",
    title: REPORT_TITLES.stages,
    subtitle: [who, f.segment, f.branch].filter(Boolean).join(" · ") || "All customers",
    filters: strip(f),
    columns: [
      { key: "stage", label: "Stage", kind: "text" },
      { key: "meaning", label: "What it means", kind: "text" },
      { key: "customers", label: "Customers", kind: "count" },
    ],
    rows,
    totals: null,
    notes: [
      staff
        ? "Your own customers, exact counts."
        : "Counts rounded to the nearest 5; groups under 10 customers are shown as <10.",
      "Stages are measured in days silent against each customer's own dormancy threshold.",
    ],
    source: `SIGNAL engine: alerts.json for ${asOf} (python -m engine build)`,
  };
}

const strip = (f: ReportFilters) => {
  const { format: _format, ...rest } = f;
  return rest;
};

export async function buildReport(
  kind: ReportKind,
  ds: string,
  asOf: string,
  f: ReportFilters,
  allowed: Allowed,
  who: string | null = null, // the person's portfolio or branch, e.g. "Harare Main branch"
  staff: boolean = allowed !== null,
): Promise<Report | null> {
  if (kind === "dormancy") return dormancyReport(ds, f);
  if (kind === "revenue") return revenueReport(ds, asOf, f, allowed, allowed ? who : null);
  if (kind === "highrisk") return highRiskReport(ds, asOf, f, allowed, allowed ? who : null, staff);
  if (kind === "products") return productsReport(ds, asOf, f, allowed, allowed ? who : null, staff);
  if (kind === "stages") return stagesReport(ds, asOf, f, allowed, allowed ? who : null, staff);
  return worklistReport(ds, asOf, f, allowed, allowed !== null, allowed ? who : null);
}

/** The choices for the report picker: segments, currencies, branches and months in this dataset. */
export async function reportOptions(ds: string, asOf?: string) {
  const [t, dir, offers] = await Promise.all([
    getTrends(ds),
    getDirectory(ds),
    asOf ? getOffers(ds, asOf) : null,
  ]);
  const tt = t as unknown as { points: TrendPoint[]; first_full_month?: string } | null;
  const last = tt?.points.at(-2);
  const uniq = (k: "segment" | "branch") =>
    [...new Set([...dir.byPid.values()].map((p) => p[k]).filter((v): v is string => !!v))].sort();
  return {
    segments: uniq("segment"),
    branches: uniq("branch"),
    products: [...(offers?.products ?? [])].sort(),
    currencies: last
      ? Object.keys(last.by["currency"] ?? {}).filter((c) => /^[A-Z]{3}$/.test(c))
      : [],
    months: tt ? tt.points.filter((p) => !p.partial).map((p) => p.month) : [],
    first_full_month: tt?.first_full_month ?? null,
  };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // no spreadsheet formulas
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function reportCsv(r: Report): string {
  const head = r.columns.map((c) => c.label);
  const body = [...r.rows, ...(r.totals ? [r.totals] : [])].map((row) =>
    r.columns.map((c) =>
      row[c.key] === null && (c.kind === "count" || c.kind === "usd") ? "<10" : row[c.key],
    ),
  );
  return [
    [`# ${r.title}: ${r.subtitle}`],
    ...r.notes.map((n) => [`# ${n}`]),
    [`# Source: ${r.source}`],
    head,
    ...body,
  ]
    .map((l) => l.map(csvCell).join(","))
    .join("\n");
}

/** GET /api/v1/:dataset/:asOf/reports/:kind[?segment&currency&branch&from&to&format=csv] */
export async function report(
  p: { dataset?: string; asOf?: string; kind?: string },
  url: URL,
  allowed: Allowed,
  who: string | null = null,
  staff: boolean = allowed !== null,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  if (!(REPORT_KINDS as readonly string[]).includes(p.kind ?? ""))
    return fail(404, "unknown report (dormancy, revenue, worklist or highrisk)");
  if (url.searchParams.get("options") === "1") {
    return json({
      meta: await meta(sc.dataset, sc.asOf),
      ...(await reportOptions(sc.dataset, sc.asOf)),
    });
  }
  const q = reportFilters.safeParse(Object.fromEntries(url.searchParams));
  if (!q.success) return fail(400, "invalid report filters", q.error.issues);
  const r = await buildReport(
    p.kind as ReportKind,
    sc.dataset,
    sc.asOf,
    q.data,
    allowed,
    who,
    staff,
  );
  if (!r) return fail(404, "this report is not available for this dataset (run engine build)");
  if (q.data.format === "csv")
    return new Response(reportCsv(r), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="signal_${r.kind}_${sc.dataset}_${sc.asOf}.csv"`,
        "cache-control": "no-store",
      },
    });
  return json({ meta: await meta(sc.dataset, sc.asOf), ...r });
}
