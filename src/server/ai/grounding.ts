// Automated checks on AI text, run after every response.
//  - groundingCheck: every number in the text must appear in the input facts (formatting differences
//    allowed: 67 vs 67.0, $1,234 vs 1234, 45% vs 0.45, and rounding a fact to the precision written), and
//    every action / rule name mentioned must match the decision.
//  - outreachCheck: customer-facing drafts may not contain a pseudonym, digits from internal scores, or
//    banned words.

export const ACTION_NAMES = ["Service first", "Investigate", "Help", "Sell", "Wait"] as const;

/** All finite numbers anywhere in a facts object (keys ignored; numeric strings such as "<10" -> 10). */
export function factNumbers(facts: unknown, out: number[] = []): number[] {
  if (typeof facts === "number" && Number.isFinite(facts)) out.push(facts);
  else if (typeof facts === "string") {
    for (const m of facts.replace(/C-\d{5}/g, "").matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) {
      const v = Number(m[0].replace(/,/g, ""));
      if (Number.isFinite(v)) out.push(v);
    }
  } else if (Array.isArray(facts)) for (const v of facts) factNumbers(v, out);
  else if (facts && typeof facts === "object")
    for (const v of Object.values(facts as Record<string, unknown>)) factNumbers(v, out);
  return out;
}

export interface TextNumber {
  raw: string;
  value: number;
  decimals: number;
  percent: boolean;
}

/** Numbers written in a text, ignoring pseudonyms and ISO dates (checked separately). */
export function textNumbers(text: string): TextNumber[] {
  const cleaned = text.replace(/C-\d{5}/g, " ").replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  const out: TextNumber[] = [];
  for (const m of cleaned.matchAll(
    /(?<![\w.])\$?(-?\d{1,3}(?:,\d{3})+|-?\d+)(\.\d+)?\s*(%|percent)?/g,
  )) {
    const intPart = m[1]!.replace(/,/g, "");
    const frac = m[2] ?? "";
    out.push({
      raw: m[0].trim(),
      value: Number(intPart + frac),
      decimals: frac ? frac.length - 1 : 0,
      percent: !!m[3],
    });
  }
  return out;
}

const close = (a: number, b: number) =>
  Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const roundTo = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** A written number matches a fact if equal, or equal to the fact rounded to the written precision. */
export function numberMatches(n: TextNumber, facts: number[]): boolean {
  const candidates = n.percent ? [n.value, n.value / 100] : [n.value];
  return facts.some((f) =>
    candidates.some((c, i) => {
      const d = i === 1 ? n.decimals + 2 : n.decimals;
      return close(c, f) || close(c, roundTo(f, d));
    }),
  );
}

export interface GroundingResult {
  ok: boolean;
  problems: string[];
}

/**
 * Grounding check for case notes, briefings and segment descriptions. `allowedNames` are the action/rule
 * names the decision allows (the decision's own action and rule id); any other action name written as a
 * proper noun (capitalised mid-sentence or quoted) or any other RULE_ID fails.
 */
export function groundingCheck(
  text: string,
  facts: unknown,
  opts: { allowedNames?: string[]; ruleIds?: string[]; dates?: string[] } = {},
): GroundingResult {
  const problems: string[] = [];
  const nums = factNumbers(facts);
  for (const n of textNumbers(text))
    if (!numberMatches(n, nums)) problems.push(`number not in the facts: ${n.raw}`);
  const factText = JSON.stringify(facts);
  for (const m of text.matchAll(/\bC-\d{5}\b/g))
    if (!factText.includes(m[0])) problems.push(`pseudonym not in the facts: ${m[0]}`);
  for (const m of text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g))
    if (!factText.includes(m[0]) && !(opts.dates ?? []).includes(m[0]))
      problems.push(`date not in the facts: ${m[0]}`);
  if (opts.allowedNames) {
    const allowed = new Set(opts.allowedNames);
    for (const name of ACTION_NAMES) {
      if (allowed.has(name)) continue;
      // proper-noun use: quoted, or capitalised and not at the start of a sentence
      const re = new RegExp(`(["'“‘]${name}["'”’])|(?<![.!?:]\\s|^)\\b${name}\\b`, "g");
      if (re.test(text)) problems.push(`action name not matching the decision: ${name}`);
    }
    for (const id of opts.ruleIds ?? [])
      if (!allowed.has(id) && new RegExp(`\\b${id}\\b`).test(text))
        problems.push(`rule not matching the decision: ${id}`);
  }
  return { ok: problems.length === 0, problems };
}

/** Words that never appear in a customer-facing draft (any language: these are English internal terms). */
export const BANNED_WORDS = [
  "churn",
  "risk score",
  "risk band",
  "algorithm",
  "flagged",
  "flag",
  "AI",
  "artificial intelligence",
  "machine learning",
  "model",
  "score",
  "monitoring",
  "overdue ratio",
  "early warning",
  "worklist",
  "SIGNAL",
];

/**
 * Post-check for outreach drafts: no pseudonym (or anything shaped like one), no internal rule names or
 * action labels used as labels, no number that equals an internal score, and no banned word.
 */
export function outreachCheck(
  draft: string,
  internal: { numbers: number[]; ruleIds: string[] },
): GroundingResult {
  const problems: string[] = [];
  if (/\bC\s*-?\s*\d{3,}\b/i.test(draft)) problems.push("contains a customer pseudonym");
  for (const w of BANNED_WORDS) {
    const re = w === "AI" || w === "SIGNAL" ? new RegExp(`\\b${w}\\b`) : new RegExp(`\\b${w}`, "i");
    if (re.test(draft)) problems.push(`banned word: ${w}`);
  }
  for (const id of internal.ruleIds)
    if (new RegExp(`\\b${id}\\b`, "i").test(draft)) problems.push(`internal rule name: ${id}`);
  for (const label of ["Service first", "Investigate"])
    if (draft.includes(label)) problems.push(`internal action label: ${label}`);
  const scores = internal.numbers.filter((x) => Number.isFinite(x));
  for (const n of textNumbers(draft))
    if (numberMatches(n, scores)) problems.push(`digits from an internal score: ${n.raw}`);
  return { ok: problems.length === 0, problems };
}
