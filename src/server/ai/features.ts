// The five AI features: prompts, parsers, automated checks and deterministic templates.
import { z } from "zod";

import type { AiRequest, AiResponse, FunctionDecl } from "./client";
import type { CaseFacts } from "./facts";
import { groundingCheck, outreachCheck, type GroundingResult } from "./grounding";

const sentences = (t: string) =>
  t
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
const cleanText = (r: AiResponse) => {
  const t = r.text
    .trim()
    .replace(/^```\w*\n?|```$/g, "")
    .trim();
  if (!t) throw new Error("empty");
  return t;
};
const num = (x: number | null, unit = "") => (x === null ? "unavailable" : `${x}${unit}`);

// ------------------------------------------------------------------------------------- 1. case note

const NOTE_RULES = `You write a short case note for a bank relationship manager.
Rules:
- Use ONLY the facts in the JSON. Do not add any number, date, name or event that is not in the facts.
- 3 to 5 plain-English sentences: why this customer is on the list, what the evidence says, what the gates mean, and what to check before acting.
- Refer to the recommended action exactly as written in "action" (for example "Help"), and never name a different action or rule.
- No speculation about the customer's life, circumstances or reasons. No promises.
- If "evidence" is not "Adequate", say plainly that the evidence is limited and the recommendation is uncertain.
- If "experimental" is not empty, say that this part of the recommendation is experimental.
- The action comes from the bank's rules; you explain it, you do not decide it.
- You may mention "possible_reasons" only as written there; never add a reason of your own.
- If "next_step" is not null, end with one sentence that starts "Suggested next step:" followed by "next_step" exactly as written. Never suggest a product offer unless the action is "Sell".
- Plain text only, no lists, no headings.`;

export function caseNoteRequest(facts: CaseFacts, strict: boolean): AiRequest {
  return {
    system:
      NOTE_RULES +
      (strict
        ? "\nSTRICT: your previous note used a number or name that is not in the facts. Copy every number exactly as it appears in the facts, or leave numbers out."
        : ""),
    prompt: `Facts (JSON):\n${JSON.stringify(facts)}\n\nWrite the case note.`,
    temperature: strict ? 0 : 0.2,
    maxOutputTokens: 1200,
  };
}

export function caseNoteCheck(note: string, facts: CaseFacts, ruleIds: string[]): GroundingResult {
  const g = groundingCheck(note, facts, { allowedNames: [facts.action, facts.rule_id], ruleIds });
  const n = sentences(note).length;
  if (n < 2 || n > 8) g.problems.push(`expected 3-6 sentences, got ${n}`);
  if (
    facts.next_step &&
    !note.replace(/\s+/g, " ").includes(`Suggested next step: ${facts.next_step}`)
  )
    g.problems.push("the suggested next step is missing or reworded");
  if (facts.action !== "Sell" && OFFER_WORDS.test(note))
    g.problems.push("suggests an offer although the action is not Sell");
  return { ok: g.problems.length === 0, problems: g.problems };
}

/** Phrases that push a product; "no product offer" and "before any offer" are fine. */
const OFFER_WORDS =
  /\b(cross-?sell|up-?sell|offer (him|her|them|the customer)|sell (him|her|them|the customer)|pitch)\b/i;

/** The engine's next step is part of every note: appended word for word when the model left it out. */
export function withNextStep(note: string, facts: CaseFacts): string {
  if (!facts.next_step) return note;
  const line = `Suggested next step: ${facts.next_step}`;
  return note.replace(/\s+/g, " ").includes(line) ? note : `${note.trim()} ${line}`;
}

export function caseNoteTemplate(f: CaseFacts): string {
  const failed = f.gates.filter((g) => g.passed === false).map((g) => g.detail);
  const passed = f.gates.filter((g) => g.passed === true).map((g) => g.detail);
  const parts = [
    `The rules recommend ${f.action} (${f.rule_id}): ${f.reason}.`,
    `Evidence is ${f.evidence ?? "unavailable"}; last activity ${num(f.recency_days, " days")} ago against a usual gap of ${num(f.usual_gap_days, " days")} (overdue ratio ${num(f.overdue_ratio)}), risk band ${f.risk_band ?? "unavailable"}.`,
    passed.length ? `Gates passed: ${passed.slice(0, 4).join("; ")}.` : "",
    failed.length ? `Gates not met: ${failed.slice(0, 4).join("; ")}.` : "",
    f.evidence && f.evidence !== "Adequate"
      ? "The evidence is limited, so treat the recommendation as uncertain."
      : "",
    f.experimental.length ? `Experimental component: ${f.experimental.join(", ")}.` : "",
    f.possible_reasons.length
      ? `Possible reasons in the data: ${f.possible_reasons.join(" ")}`
      : "",
    f.next_step
      ? `Suggested next step: ${f.next_step}`
      : "Check the account history and any restriction before acting.",
  ];
  return parts.filter(Boolean).join(" ");
}

// -------------------------------------------------------------------------------- 2. outreach draft

export const LANGUAGES = { en: "English", sn: "Shona", nd: "Ndebele" } as const;
export type Lang = keyof typeof LANGUAGES;
export const MACHINE_TRANSLATION = "Machine translation: have a fluent speaker check before use";
export const OUTREACH_ACTIONS = ["Help", "Service first", "Sell"] as const;
const SMS_MAX = 320;
const EMAIL_MAX = 1200;

const ACTION_BRIEF: Record<(typeof OUTREACH_ACTIONS)[number], string> = {
  Help: "A friendly service check-in: we noticed the customer has not used their account recently; ask whether there is anything we can help with. Do not mention any internal analysis, monitoring or scores.",
  "Service first":
    "Invite the customer to update their identity documents (KYC) or resolve an issue on their account, and offer help to do so. No product offers.",
  Sell: "Mention the suggested product neutrally, as something they may wish to hear about, subject to eligibility. No pressure language, no urgency, no rates, prices, discounts or offers.",
};

export function outreachRequest(
  facts: CaseFacts,
  lang: Lang,
  channel: "sms" | "email",
  strict: boolean,
): AiRequest {
  const action = facts.action as (typeof OUTREACH_ACTIONS)[number];
  // the customer-facing draft needs only the action's purpose and the suggested product, not the scores
  const brief = {
    purpose: ACTION_BRIEF[action],
    suggested_product: action === "Sell" ? facts.suggested_product : null,
  };
  return {
    system: `You draft a short, respectful message from a bank relationship manager to a customer. The relationship manager edits and sends it; you never send anything.
Rules:
- Language: ${LANGUAGES[lang]}.
- ${channel === "sms" ? `SMS: at most ${SMS_MAX} characters.` : `Short email: at most ${EMAIL_MAX} characters, with a one-line subject first ("Subject: ...").`}
- Start with "Dear [Name]," (or the ${LANGUAGES[lang]} equivalent) and end with "[Your name]". Use only these placeholders.
- Never include customer numbers, scores, statistics, or any digits. Never use the words churn, risk, score, algorithm, flagged, monitoring, AI or model, and never name internal rules.
- No invented rates, offers, deadlines or promises.${strict ? "\nSTRICT: your previous draft broke a rule. Follow every rule exactly." : ""}`,
    prompt: `Message brief (JSON):\n${JSON.stringify(brief)}\n\nWrite the draft only.`,
    temperature: strict ? 0 : 0.4,
    maxOutputTokens: 1200,
  };
}

export function outreachInternals(f: CaseFacts, ruleIds: string[]) {
  return {
    numbers: [
      f.recency_days,
      f.usual_gap_days,
      f.overdue_ratio,
      f.usd_activity_90d,
      f.behaviour_segment,
    ]
      .filter((x): x is number => x !== null)
      .filter((x) => x >= 2 || !Number.isInteger(x)), // tiny integers (0, 1) are too common to police
    ruleIds,
  };
}

export function outreachDraftCheck(
  draft: string,
  f: CaseFacts,
  ruleIds: string[],
  channel: "sms" | "email",
): GroundingResult {
  const r = outreachCheck(draft, outreachInternals(f, ruleIds));
  const max = channel === "sms" ? SMS_MAX : EMAIL_MAX;
  if (draft.length > max) r.problems.push(`too long (${draft.length} > ${max} characters)`);
  return { ok: r.problems.length === 0, problems: r.problems };
}

const TEMPLATES: Record<Lang, Record<(typeof OUTREACH_ACTIONS)[number], (p: string) => string>> = {
  en: {
    Help: () =>
      "Dear [Name], we noticed you haven't used your account recently. Is there anything we can help you with? Please reply or visit your branch at a convenient time. [Your name]",
    "Service first": () =>
      "Dear [Name], please could you update your account details with us, or let us know if there is an issue we can help resolve? Your branch team is happy to assist. [Your name]",
    Sell: (p) =>
      `Dear [Name], you may wish to hear about our ${p} service, subject to eligibility. If you are interested, reply or visit your branch and we will explain the details. [Your name]`,
  },
  sn: {
    Help: () =>
      "Mhoro [Name], taona kuti hamusati mashandisa account yenyu nguva pfupi yapfuura. Pane here chatingakubatsirai nacho? Ndapota tipindurei kana kushanyira bazi renyu. [Your name]",
    "Service first": () =>
      "Mhoro [Name], ndapota gadziridzai ruzivo rweaccount yenyu nesu, kana mutizivise kana pane dambudziko ratingakubatsirai kugadzirisa. Vashandi vebazi renyu vagadzirira kukubatsirai. [Your name]",
    Sell: (p) =>
      `Mhoro [Name], mungada kunzwa nezve ${p} yedu, zvichienderana nekukodzera kwenyu. Kana muchifarira, tipindurei kana kushanyira bazi renyu. [Your name]`,
  },
  nd: {
    Help: () =>
      "Sawubona [Name], sibonile ukuthi kawukasebenzisi i-akhawunti yakho okwesikhathi esithile. Kukhona yini esingakunceda ngakho? Siza uphendule loba uvakatshele igatsha lakho. [Your name]",
    "Service first": () =>
      "Sawubona [Name], siza ulungise imininingwane ye-akhawunti yakho kithi, loba usazise uba kulohlupho esingakunceda ukululungisa. Abasebenzi begatsha lakho bazimisele ukukunceda. [Your name]",
    Sell: (p) =>
      `Sawubona [Name], ungathanda ukuzwa nge-${p} yethu, kuya ngokufaneleka kwakho. Nxa ufisa, phendula loba uvakatshele igatsha lakho. [Your name]`,
  },
};

export function outreachTemplate(f: CaseFacts, lang: Lang, channel: "sms" | "email"): string {
  const action = f.action as (typeof OUTREACH_ACTIONS)[number];
  const body = TEMPLATES[lang][action](f.suggested_product ?? "products");
  return channel === "email"
    ? `Subject: [Bank] ${lang === "en" ? "your account" : "account"}\n\n${body}`
    : body;
}

// ---------------------------------------------------------------------------------- 3. Ask SIGNAL

export const ASK_RISK_BANDS = ["High", "Elevated", "Watch", "Normal"] as const;
export const ASK_TIERS = ["Top value", "High value", "Core"] as const;
export const ASK_ACTIONS = ["Help", "Service first", "Sell", "Investigate", "Wait"] as const;

export interface AskVocabulary {
  segments: string[];
  branches: string[];
  provinces: string[];
  behaviourSegments: number;
}

/** Filters accepted by query_worklist: the same names and limits as GET /api/v1/{ds}/{as_of}/worklist. */
export function askFilterSchema(v: AskVocabulary) {
  const oneOf = (xs: string[]) =>
    z
      .string()
      .refine((s) => xs.includes(s), { message: `must be one of: ${xs.join(", ") || "(none)"}` });
  return z
    .object({
      action: z.enum(ASK_ACTIONS).optional(),
      risk_band: z.enum(ASK_RISK_BANDS).optional(),
      segment: oneOf(v.segments).optional(),
      tier: z.enum(ASK_TIERS).optional(),
      early_warning: z.boolean().optional(),
      branch: oneOf(v.branches).optional(),
      province: oneOf(v.provinces).optional(),
      recency_min: z.number().int().min(0).max(3650).optional(),
      recency_max: z.number().int().min(0).max(3650).optional(),
      overdue_min: z.number().min(0).max(1000).optional(),
      overdue_max: z.number().min(0).max(1000).optional(),
      behaviour_segment: z.number().int().min(1).max(Math.max(1, v.behaviourSegments)).optional(),
      order: z.enum(["usd", "raw"]).optional(),
      size: z.number().int().min(1).max(50).optional(),
    })
    .strict()
    .refine(
      (f) =>
        f.recency_min === undefined ||
        f.recency_max === undefined ||
        f.recency_min <= f.recency_max,
      {
        message: "recency_min must not exceed recency_max",
      },
    )
    .refine(
      (f) =>
        f.overdue_min === undefined ||
        f.overdue_max === undefined ||
        f.overdue_min <= f.overdue_max,
      {
        message: "overdue_min must not exceed overdue_max",
      },
    );
}
export type AskFilters = z.infer<ReturnType<typeof askFilterSchema>>;

export function queryWorklistDecl(v: AskVocabulary): FunctionDecl {
  const e = (xs: readonly string[]) => (xs.length ? { type: "string", enum: [...xs] } : undefined);
  const props: Record<string, unknown> = {
    action: {
      type: "string",
      enum: [...ASK_ACTIONS],
      description: "Recommended action. 'Investigate' = restricted accounts still transacting.",
    },
    risk_band: { type: "string", enum: [...ASK_RISK_BANDS] },
    tier: {
      type: "string",
      enum: [...ASK_TIERS],
      description: "Value tier within the customer segment.",
    },
    early_warning: {
      type: "boolean",
      description: "Early-warning flag: recently active but overdue against their own rhythm.",
    },
    recency_min: { type: "integer", description: "Minimum days since last customer activity." },
    recency_max: {
      type: "integer",
      description: "Maximum days since last customer activity ('this month' = 30).",
    },
    overdue_min: {
      type: "number",
      description: "Minimum overdue ratio (days silent / usual gap). 'Overdue' means > 1.",
    },
    overdue_max: { type: "number" },
    order: {
      type: "string",
      enum: ["usd", "raw"],
      description: "Ranking: 'usd' (value in USD, default) or 'raw'.",
    },
    size: { type: "integer", description: "Rows to return, at most 50." },
  };
  if (e(v.segments)) props["segment"] = { ...e(v.segments), description: "Customer segment." };
  if (e(v.branches)) props["branch"] = { ...e(v.branches), description: "Branch." };
  if (e(v.provinces)) props["province"] = { ...e(v.provinces), description: "Province." };
  if (v.behaviourSegments)
    props["behaviour_segment"] = {
      type: "integer",
      description: `Behavioural segment number 1-${v.behaviourSegments}.`,
    };
  return {
    name: "query_worklist",
    description:
      "Filter the bank's worklist for the selected dataset and date. Call with no arguments if the question cannot be expressed with these filters.",
    parametersJsonSchema: { type: "object", properties: props, additionalProperties: false },
  };
}

export function askRequest(question: string, v: AskVocabulary, strict: boolean): AiRequest {
  return {
    system: `You translate a staff member's question into filters for query_worklist. Only call query_worklist. Use only the listed filter values. Never answer from your own knowledge. If the question cannot be expressed with these filters, call query_worklist with no arguments.${strict ? "\nSTRICT: your previous call used an invalid filter or value. Use only the schema's names and allowed values." : ""}`,
    prompt: question,
    temperature: 0,
    maxOutputTokens: 800,
    functions: [queryWorklistDecl(v)],
  };
}

export function parseAsk(r: AiResponse, v: AskVocabulary): AskFilters {
  const call = r.functionCalls.find((c) => c.name === "query_worklist");
  if (!call) throw new Error("no query_worklist call");
  if (r.functionCalls.some((c) => c.name !== "query_worklist")) throw new Error("unknown tool");
  const p = askFilterSchema(v).safeParse(call.args ?? {});
  if (!p.success)
    throw new Error(
      `invalid filters: ${p.error.issues.map((i) => i.path.join(".") + " " + i.message).join("; ")}`,
    );
  return p.data;
}

/** Deterministic keyword fallback (no AI): exact names from the vocabulary and a few fixed phrases. */
export function askTemplate(question: string, v: AskVocabulary): AskFilters {
  const q = ` ${question.toLowerCase().replace(/[^a-z0-9/ -]/g, " ")} `;
  const has = (w: string) =>
    q.includes(` ${w.toLowerCase()} `) || q.includes(` ${w.toLowerCase()}s `);
  const f: Record<string, unknown> = {};
  if (has("restricted") || has("investigate")) f["action"] = "Investigate";
  else if (has("service first") || has("kyc")) f["action"] = "Service first";
  else if (has("sell") || has("cross-sell") || has("product gap")) f["action"] = "Sell";
  else if (has("help") || has("lapsing") || has("gone quiet")) f["action"] = "Help";
  else if (has("wait")) f["action"] = "Wait";
  for (const b of ASK_RISK_BANDS) if (has(`${b} risk`) || has(`${b}-risk`)) f["risk_band"] = b;
  for (const t of ASK_TIERS) if (has(t)) f["tier"] = t;
  if (has("early warning") || has("early-warning")) f["early_warning"] = true;
  for (const s of v.segments) if (has(s)) f["segment"] = s;
  for (const b of v.branches) {
    const short = b.replace(/\s+main$/i, "");
    if (has(b) || has(short)) f["branch"] = b;
  }
  for (const p of v.provinces) if (has(p)) f["province"] = p;
  if (has("overdue")) f["overdue_min"] = 1;
  if (has("this month") || has("still transacting") || has("last 30 days")) f["recency_max"] = 30;
  const top = /\btop (\d{1,2})\b/.exec(q);
  if (top) f["size"] = Math.min(50, Number(top[1]));
  const seg = /\bbehaviou?r(?:al)? segment (\d)\b/.exec(q);
  if (seg && Number(seg[1]) <= v.behaviourSegments) f["behaviour_segment"] = Number(seg[1]);
  const p = askFilterSchema(v).safeParse(f);
  return p.success ? p.data : {};
}

export function describeFilters(f: AskFilters): string {
  const parts = Object.entries(f).map(([k, v]) => `${k} = ${String(v)}`);
  return parts.length ? parts.join(" · ") : "no filters";
}

// ---------------------------------------------------------------------------- 4. portfolio briefing

export function briefingRequest(factsJson: string, strict: boolean): AiRequest {
  return {
    system: `You write a weekly executive briefing (150 to 250 words) about a bank's customer-retention worklist.
Rules:
- Use ONLY the aggregates in the JSON. Copy numbers exactly as given; do not compute new numbers (no sums, differences or percentages that are not in the data).
- Values shown as "<10" are suppressed small cells: write "fewer than 10" or leave them out; never estimate them.
- Describe transaction activity, not profit or balances. No speculation about causes. No promises.
- Plain text, 2-4 short paragraphs, no headings.${strict ? "\nSTRICT: your previous briefing used a number that is not in the data. Use only numbers copied from the data." : ""}`,
    prompt: `Aggregates (JSON):\n${factsJson}\n\nWrite the briefing.`,
    temperature: strict ? 0 : 0.3,
    maxOutputTokens: 1500,
  };
}

export function briefingCheck(text: string, facts: unknown): GroundingResult {
  const g = groundingCheck(text, facts);
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < 120 || words > 290) g.problems.push(`expected 150-250 words, got ${words}`);
  return { ok: g.problems.length === 0, problems: g.problems };
}

type Cellish = number | string | null | undefined;
const fmt = (v: Cellish) =>
  typeof v === "number" ? v.toLocaleString("en-US") : v === "<10" ? "fewer than 10" : "unavailable";

export function briefingTemplate(m: {
  as_of?: string;
  kpis?: Record<string, unknown>;
  previous?: { as_of?: string; kpis?: Record<string, unknown> } | null;
}): string {
  const k = (m.kpis ?? {}) as Record<string, Cellish | Record<string, Cellish>>;
  const acts = (k["actions"] ?? {}) as Record<string, Cellish>;
  const lines = [
    `Portfolio briefing for ${m.as_of ?? "the selected date"}: ${fmt(k["eligible"] as Cellish)} eligible customers; ${fmt(k["flagged_customers"] as Cellish)} have an action other than Wait.`,
    `Recommended actions: ${Object.entries(acts)
      .map(([a, v]) => `${a} ${fmt(v)}`)
      .join(", ")}.`,
    `Early-warning flags: ${fmt(k["early_warning"] as Cellish)}. USD transaction activity of flagged customers: ${fmt(k["flagged_usd_activity"] as Cellish)}.`,
    m.previous?.as_of ? `Previous scoring date for comparison: ${m.previous.as_of}.` : "",
    "Counts are rounded to the nearest 5 and cells under 10 are suppressed. This describes transaction activity, not profit or balances.",
  ];
  return lines.filter(Boolean).join(" ");
}

// ------------------------------------------------------------------------------- 5. segment names

export interface SegmentProfileFacts {
  segment: number;
  size: Cellish;
  median: Record<string, number | null>;
  value_90_median: number | null;
  action_mix: Record<string, Cellish>;
}
export interface SegmentName {
  segment: number;
  title: string;
  description: string;
}

export function segmentNamesRequest(profiles: SegmentProfileFacts[], strict: boolean): AiRequest {
  return {
    system: `You name customer behaviour segments for bank staff from centroid statistics only.
For each segment give a short title (2-5 words, e.g. "Steady weekly card users") and one sentence describing the behaviour using only the given statistics (recency = days since last activity, med_gap = usual days between activities, iqr_gap = spread of gaps, n_90 = activities in 90 days, value_90_median = median USD activity in 90 days, n_products = products held).
This is descriptive segmentation, not a prediction: do not predict behaviour or speculate about customers.
Return ONLY JSON: [{"segment": 1, "title": "...", "description": "..."}, ...].${strict ? "\nSTRICT: use only numbers copied from the statistics, or none." : ""}`,
    prompt: JSON.stringify(profiles),
    temperature: strict ? 0 : 0.3,
    maxOutputTokens: 1500,
  };
}

export function parseSegmentNames(r: AiResponse, k: number): SegmentName[] {
  const raw = cleanText(r).replace(/^json\s*/i, "");
  const arr = z
    .array(
      z.object({
        segment: z.number().int(),
        title: z.string().min(2).max(60),
        description: z.string().min(5).max(400),
      }),
    )
    .parse(JSON.parse(raw));
  const out = Array.from({ length: k }, (_, i) => arr.find((x) => x.segment === i + 1));
  if (out.some((x) => !x)) throw new Error("a segment is missing");
  return out as SegmentName[];
}

export function segmentNamesCheck(
  names: SegmentName[],
  profiles: SegmentProfileFacts[],
): GroundingResult {
  const problems: string[] = [];
  for (const n of names) {
    if (n.title.split(/\s+/).length > 6) problems.push(`title too long: ${n.title}`);
    const g = groundingCheck(`${n.title}. ${n.description}`, profiles);
    problems.push(...g.problems);
  }
  return { ok: problems.length === 0, problems };
}

export function segmentNamesTemplate(profiles: SegmentProfileFacts[]): SegmentName[] {
  return profiles.map((p) => ({
    segment: p.segment,
    title: `Segment ${p.segment}`,
    description:
      p.median["recency"] === null || p.median["recency"] === undefined
        ? "Group too small to describe (suppressed)."
        : `At the train date: median ${p.median["recency"]} days since last activity, usual gap ${p.median["med_gap"] ?? "unavailable"} days, ${p.median["n_90"] ?? "unavailable"} activities in 90 days${p.value_90_median !== null ? `, median USD activity ${p.value_90_median}` : ""}.`,
  }));
}

export { cleanText };

// ------------------------------------------------------------------ Run 3: "unusual for them" explanation
const JARGON =
  /\b(auc|calibrat\w*|feature|model|probabilit\w*|algorithm|machine learning|score)\b/i;
/** The numbers the explanation may use: the facts, plus the figures a reader would work out from them (whole days,
 *  the gap as "times their usual gap" to one decimal, and the days beyond their usual gap), so the AI can copy them. */
export function unusualFacts(f: CaseFacts) {
  const gap = f.usual_gap_days === null ? null : Math.round(f.usual_gap_days);
  return {
    recency_days: f.recency_days,
    usual_gap_days: gap,
    times_usual_gap: f.overdue_ratio === null ? null : Math.round(f.overdue_ratio * 10) / 10,
    days_beyond_usual_gap: f.recency_days === null || gap === null ? null : f.recency_days - gap,
    segment: f.segment,
    evidence: f.evidence,
  };
}

export function unusualRequest(f: CaseFacts, strict: boolean): AiRequest {
  return {
    system: `You explain to a bank relationship manager, in one or two short plain sentences, why this customer's current silence is unusual for them. Compare the days since their last activity with their own usual gap between transactions. Use only numbers that appear in the facts, copied exactly. No jargon: never say model, score, feature, probability or calibration. Do not recommend a product.${strict ? "\nSTRICT: your previous text used a number not in the facts or a banned word. Copy numbers exactly or leave them out." : ""}`,
    prompt: `Facts (JSON):\n${JSON.stringify(unusualFacts(f))}\n\nExplain why the silence is unusual for them. Use only these numbers; do not work out new ones.`,
    temperature: strict ? 0 : 0.2,
    maxOutputTokens: 300,
  };
}
export function unusualCheck(text: string, f: CaseFacts): GroundingResult {
  const g = groundingCheck(text, { ...f, ...unusualFacts(f) }, { allowedNames: [], ruleIds: [] });
  const n = sentences(text).length;
  if (n < 1 || n > 3) g.problems.push(`expected 1-2 sentences, got ${n}`);
  if (JARGON.test(text)) g.problems.push("jargon");
  return { ok: g.problems.length === 0, problems: g.problems };
}
export function unusualTemplate(f: CaseFacts): string {
  if (f.usual_gap_days === null || f.recency_days === null)
    return "There is not enough history to say what is usual for this customer.";
  const times =
    f.overdue_ratio !== null && f.overdue_ratio >= 1.5
      ? ` That is about ${Math.round(f.overdue_ratio * 10) / 10} times their usual gap.`
      : "";
  return `They usually transact about every ${num(f.usual_gap_days, " days")}, but have been silent for ${num(f.recency_days, " days")}.${times}`;
}
