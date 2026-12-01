// Run 3 "Ask SIGNAL" for managers: Gemini only chooses which report function to call and with which filters
// (function calling, values restricted to the dataset's own lists). The figures always come from the report
// functions in src/server/reports.ts, so an answer equals the matching report exactly.
import type { Report, ReportFilters, ReportKind } from "../reports";
import type { AiRequest, AiResponse, FunctionDecl } from "./client";

export interface ReportOptions {
  segments: string[];
  branches: string[];
  currencies: string[];
  months: string[];
  products?: string[];
}
export interface ReportCall {
  /** null: no report fits (a greeting, thanks, frustration, or a question the reports cannot answer). */
  kind: ReportKind | null;
  filters: Omit<ReportFilters, "format">;
}
const FN: Record<string, ReportKind | null> = {
  get_dormancy_trend: "dormancy",
  get_revenue_at_risk: "revenue",
  get_worklist_summary: "worklist",
  get_high_risk_list: "highrisk",
  get_product_fit: "products",
  get_alert_stages: "stages",
  no_report: null,
};

function params(o: ReportOptions, withPeriod: boolean, extra: Record<string, unknown> = {}) {
  const props: Record<string, unknown> = {
    segment: { type: "string", enum: o.segments, description: "Customer segment" },
    branch: { type: "string", enum: o.branches, description: "Branch" },
  };
  Object.assign(props, extra);
  if (withPeriod) {
    props["currency"] = { type: "string", enum: o.currencies, description: "Account currency" };
    props["from"] = { type: "string", enum: o.months, description: "First month (YYYY-MM)" };
    props["to"] = { type: "string", enum: o.months, description: "Last month (YYYY-MM)" };
  }
  return { type: "object", properties: props };
}
export function reportDecls(o: ReportOptions): FunctionDecl[] {
  return [
    {
      name: "get_dormancy_trend",
      description:
        "Monthly churn into dormancy: share of customers active at the start of a month who reached the dormancy threshold in it. One group (segment, currency or branch) at a time.",
      parametersJsonSchema: params(o, true),
    },
    {
      name: "get_revenue_at_risk",
      description:
        "Estimated fee revenue, revenue at risk and revenue lost from customers who went dormant in the last 12 months, by branch or segment.",
      parametersJsonSchema: params(o, false),
    },
    {
      name: "get_worklist_summary",
      description:
        "How many customers the worklist asks staff to contact, by action (check in, fix an issue first, offer a product, account control check).",
      parametersJsonSchema: params(o, false),
    },
    {
      name: "get_high_risk_list",
      description:
        "Customers silent for two-thirds of their dormancy threshold and reaching it within a week (weekly) or a month (monthly). Totals for managers' own customers; totals by branch or segment for others.",
      parametersJsonSchema: params(o, false, {
        period: { type: "string", enum: ["weekly", "monthly"], description: "Weekly or monthly" },
      }),
    },
    {
      name: "get_product_fit",
      description:
        "How many customers fit each product and their estimated yearly fee revenue. Optionally one product.",
      parametersJsonSchema: params(o, false, {
        product: {
          type: "string",
          enum: o.products ?? [],
          description: "One product, or leave out for all",
        },
      }),
    },
    {
      name: "get_alert_stages",
      description:
        "How many customers are in each alert stage: Early warning, At risk and Dormant.",
      parametersJsonSchema: params(o, false),
    },
    {
      name: "no_report",
      description:
        "Call this when none of the reports fits: a greeting, thanks, small talk, a complaint about the assistant, or a question the reports cannot answer.",
      parametersJsonSchema: { type: "object", properties: {} },
    },
  ];
}

export function askReportRequest(question: string, o: ReportOptions, strict: boolean): AiRequest {
  return {
    system: `You route a bank manager's question to exactly one report function. If the message is a greeting, thanks, small talk or not a question the reports can answer, call no_report. Call one function; use only the listed values; leave a filter out when the question does not name it. Never answer from your own knowledge.${strict ? "\nSTRICT: your previous call was invalid. Use only the schema's function names and allowed values." : ""}`,
    prompt: question,
    temperature: 0,
    maxOutputTokens: 400,
    functions: reportDecls(o),
  };
}

function clean(args: Record<string, unknown>, o: ReportOptions, kind: ReportKind | null) {
  if (kind === null) return {};
  const f: ReportCall["filters"] = {};
  const pick = (k: string, list: string[]) => {
    const v = args[k];
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string" || !list.includes(v)) throw new Error(`invalid ${k}`);
    return v;
  };
  const seg = pick("segment", o.segments);
  const br = pick("branch", o.branches);
  if (seg) f.segment = seg;
  if (br) f.branch = br;
  if (kind === "highrisk") {
    const per = args["period"];
    if (per !== undefined && per !== "weekly" && per !== "monthly")
      throw new Error("invalid period");
    if (per) f.period = per as "weekly" | "monthly";
  }
  if (kind === "products") {
    const pr = pick("product", o.products ?? []);
    if (pr) f.product = pr;
  }
  if (kind === "dormancy") {
    const cur = pick("currency", o.currencies);
    const from = pick("from", o.months);
    const to = pick("to", o.months);
    if (cur) f.currency = cur;
    if (from) f.from = from;
    if (to) f.to = to;
  }
  for (const k of Object.keys(args))
    if (!["segment", "branch", "currency", "from", "to", "period", "product"].includes(k))
      throw new Error(`unknown ${k}`);
  return f;
}
export function parseReportCall(r: AiResponse, o: ReportOptions): ReportCall {
  const calls = r.functionCalls.filter((c) => c.name in FN);
  if (calls.length !== 1 || r.functionCalls.length !== 1)
    throw new Error("expected one report call");
  const kind = FN[calls[0]!.name] ?? null;
  return { kind, filters: clean(calls[0]!.args ?? {}, o, kind) };
}

const THANKS = /^\s*(thanks?|thank you|cheers|great|cool|ok(ay)?)\b/i;
const GREETING =
  /^\s*(hi+e*|hie|hey+|hello+|howdy|good (morning|afternoon|evening)|morning|thanks?|thank you|ok(ay)?|cool|great)\b/i;
const DORMANCY_WORDS = /dormant|dormancy|churn|silent|quiet|inactive|lapsed|trend/;
const REVENUE_WORDS = /revenue|fee|money|income|lost|lose|at risk|us\$|dollar|arpu|earn/;
const HIGHRISK_WORDS = /high.?risk|at risk customers|reaching dormancy|about to go dormant/;
const PRODUCT_WORDS = /product|offer|cross.?sell|fits? (the )?(most|best)|which products/;
const STAGE_WORDS = /early warning|alert stage|stages?\b|how many (are )?(in|at) (risk|dormant)/;
const WORKLIST_WORDS =
  /\bworklist|\bcontact|\bcall|\baction|\boffer|\bcheck.?in|\bvisit|\bfollow.?up|\bpriorit|\balert|\bto do\b/;

/** Keyword fallback with no AI: the report from fixed words (none when no word fits), the filters from exact names. */
export function reportCallTemplate(question: string, o: ReportOptions): ReportCall {
  const q = question.toLowerCase();
  const kind: ReportKind | null = HIGHRISK_WORDS.test(q)
    ? "highrisk"
    : PRODUCT_WORDS.test(q)
      ? "products"
      : STAGE_WORDS.test(q)
        ? "stages"
        : REVENUE_WORDS.test(q)
          ? "revenue"
          : WORKLIST_WORDS.test(q)
            ? "worklist"
            : DORMANCY_WORDS.test(q)
              ? "dormancy"
              : null;
  if (kind === null) return { kind, filters: {} };
  const find = (list: string[]) => list.find((v) => q.includes(v.toLowerCase()));
  const f: ReportCall["filters"] = {};
  const seg = find(o.segments);
  const br = find(o.branches);
  if (seg) f.segment = seg;
  if (br) f.branch = br;
  if (kind === "dormancy") {
    const words = q.replace(/\bzig\b/g, "zwg"); // ZiG is the ZWG currency
    const cur = o.currencies.find((c) => new RegExp(`\\b${c.toLowerCase()}\\b`).test(words));
    if (cur) f.currency = cur;
  }
  return { kind, filters: f };
}

const EXAMPLES: Record<string, string[]> = {
  rm: [
    "How many of my customers are high-risk this month?",
    "Which products fit the most customers?",
    "How many customers are in early warning?",
    "How is churn into dormancy moving?",
  ],
  supervisor: [
    "How many high-risk customers are in my branch this week?",
    "How much fee revenue is at risk in my branch?",
    "Which products fit the most customers in my branch?",
    "How many customers are in early warning?",
  ],
  viewer: [
    "How is churn into dormancy moving for SME customers?",
    "Which products fit the most customers?",
    "How many high-risk customers are there this month?",
    "How much fee revenue is at risk in Harare Main?",
  ],
  executive: [
    "How much fee revenue did we lose to dormancy this year?",
    "How many customers are in each alert stage?",
    "How much fee revenue is at risk across the bank?",
    "How is churn into dormancy moving in ZiG accounts?",
  ],
};

/** The reply when no report fits: greet back, or say what the assistant can answer, with examples for the role. */
export function helpAnswer(question: string, role: string): string {
  const ex = (EXAMPLES[role] ?? EXAMPLES["viewer"]!).map((x) => `- ${x}`).join("\n");
  const lead = THANKS.test(question)
    ? "You're welcome!"
    : GREETING.test(question)
      ? "Hello! I'm SIGNAL's assistant."
      : "Sorry, I didn't catch that. I answer questions about customers going dormant, fee revenue at risk and who to contact.";
  return `${lead} I can tell you about customers going dormant, high-risk customers, alert stages, the products that fit customers, fee revenue at risk and how many customers to contact. For example:\n${ex}`;
}

/** Questions about individual customers (names, lists, account numbers, contact details). */
export function asksForCustomers(question: string): boolean {
  return (
    /\bC-\d{3,}\b/i.test(question) ||
    /\b(list|names?|who (are|is)|which customers|show me (the )?customers|top customers|account numbers?|phone|contact details|addresses?)\b/i.test(
      question,
    )
  );
}

const usd = (v: unknown) =>
  typeof v === "number" ? `US$${v.toLocaleString("en-US")}` : "fewer than 10 customers";
const n = (v: unknown) => (typeof v === "number" ? v.toLocaleString("en-US") : "fewer than 10");
const pct = (v: unknown) => (typeof v === "number" ? `${(v * 100).toFixed(1)}%` : "not shown");

/** The answer in words, built only from the report's own figures. */
export function answerFromReport(r: Report): string {
  if (r.kind === "dormancy") {
    const rows = r.rows.filter((x) => x["churn_rate"] !== null);
    const last = rows.at(-1);
    if (!last) return `No dormancy figures are available for ${r.subtitle}.`;
    const before = rows.at(-4);
    return (
      `${r.subtitle}: in ${last["month"]}, ${pct(last["churn_rate"])} of customers active at the start of the month went dormant (${n(last["newly_dormant"])} of ${n(last["active_start"])}).` +
      (before
        ? ` Three months earlier, in ${before["month"]}, it was ${pct(before["churn_rate"])}.`
        : "") +
      ` ${pct(last["share_dormant"])} of customers were dormant at the end of ${last["month"]}.`
    );
  }
  const t = r.totals ?? {};
  if (r.kind === "highrisk") {
    const total = r.totals ? Number(r.totals["customers"]) : r.rows.length;
    return `${r.subtitle}: ${n(total)} high-risk customers${r.filters.period === "weekly" ? " reaching dormancy within a week" : ""}. ${r.notes[0] ?? ""}`;
  }
  if (r.kind === "products") {
    const top = r.rows
      .slice(0, 3)
      .map((x) => `${x["product"]} (${n(x["customers_who_fit"] as number)} customers)`);
    return `${r.subtitle}: the products that fit the most customers are ${top.join(", ") || "none"}. Suggested only; a Branch Manager approves every offer.`;
  }
  if (r.kind === "stages")
    return `${r.subtitle}: ${r.rows.map((x) => `${x["stage"]}: ${n(x["customers"] as number)}`).join(", ")} (customers in each stage).`;
  if (r.kind === "revenue")
    return `${r.subtitle}: estimated fee revenue of ${usd(t["estimated_revenue_usd"])} a year from ${n(t["active_customers"])} active customers, with ${usd(t["revenue_at_risk_usd"])} at risk. ${n(t["lost_customers"])} customers went dormant in the last 12 months, taking ${usd(t["revenue_lost_usd"])} of yearly fee revenue. Estimated fee revenue excludes interest, balances and float.`;
  return `${r.subtitle}: ${n(t["all"])} customers to contact: ${n(t["help"])} check-ins, ${n(t["service_first"])} to fix an issue first, ${n(t["sell"])} product offers awaiting approval and ${n(t["investigate"])} account control checks.`;
}
