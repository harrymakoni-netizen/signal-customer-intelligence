// The ONLY facts that may be sent to the selected AI provider. Allowlist serializers: anything not listed here is dropped,
// every listed field is type-checked, and the result is checked again for pseudonyms and personal-looking
// values. Never raw transaction rows, never a personal field. Customers appear only as pseudonyms (C-xxxxx).
import { z } from "zod";

import type { EngineRow } from "../engine-data";

const PID = /^C-\d{5}$/;
const ACTIONS = ["Help", "Service first", "Sell", "Investigate", "Wait"] as const;
const short = z.string().max(300);
const label = z.string().max(60).nullable();
const num = z.number().finite().nullable();

/** Per-customer decision facts (case note, outreach). Exactly these keys, nothing else. */
export const CaseFactsSchema = z
  .object({
    pid: z.string().regex(PID),
    as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    action: z.enum(ACTIONS),
    rule_id: z.string().regex(/^[A-Z_]{2,40}$/),
    reason: short,
    gates: z
      .array(
        z
          .object({
            name: z.string().regex(/^[a-z_]{2,40}$/),
            passed: z.boolean().nullable(),
            detail: short,
          })
          .strict(),
      )
      .max(20),
    risk_band: label,
    early_warning: z.boolean(),
    recency_days: num,
    usual_gap_days: num,
    overdue_ratio: num,
    evidence: label,
    segment: label,
    tier: label,
    products_held: num,
    usd_activity_90d: num,
    suggested_product: label,
    behaviour_segment: z.number().int().min(1).max(20).nullable(),
    experimental: z.array(z.string().max(80)).max(10),
    activity_window_days: z.literal(90),
    /** Run 5: the engine's next step and the possible reasons from the profile facts, in plain words. */
    next_step: short.nullable(),
    possible_reasons: z.array(short).max(8),
  })
  .strict();
export type CaseFacts = z.infer<typeof CaseFactsSchema>;
export const CASE_FACT_KEYS = Object.keys(CaseFactsSchema.shape) as (keyof CaseFacts)[];

// Defence in depth: values that look like contact details or account numbers are never sent.
// Zimbabwe national IDs can appear with spaces, hyphens or no separators.
const NATIONAL_ID = /\b\d{2}[\s-]*\d{6,7}[\s-]*[A-Z][\s-]*\d{2}\b/i;
const LOCAL_PHONE = /\b(?:00263|263|0)(?:[ .()-]*\d){8,10}\b/;
const SPACED_INTERNATIONAL_PHONE = /\+\d(?:[ .()-]*\d){7,14}\b/;
const PERSONAL = [
  NATIONAL_ID,
  SPACED_INTERNATIONAL_PHONE,
  LOCAL_PHONE,
  /[\w.+-]+@[\w-]+\.[\w.]+/, // email
  /\+\d{6,}/, // international phone
  /\b\d{3}[\s-]\d{3}[\s-]\d{3,4}\b/, // grouped phone number
  /\b\d{10,}\b/, // account-number-like digit runs (aggregate totals stay far below this)
];
export const maskCustomerReference = (text: string) => text.replace(/\bC-\d{3,}\b/gi, "[redacted]");

/** Remove recognisable identifiers before free-text questions enter the provider or cache. */
export function maskQuestion(text: string): string {
  return PERSONAL.reduce(
    (safe, pattern) => safe.replace(new RegExp(pattern.source, pattern.flags + "g"), "[redacted]"),
    maskCustomerReference(text),
  );
}

function assertNoPersonal(serialized: string) {
  const s = serialized.replace(/\d{4}-\d{2}-\d{2}/g, "DATE");
  for (const re of PERSONAL)
    if (re.test(s)) throw new Error("refused: a value looks like personal data");
  const pids = serialized.match(/C-\d+/g) ?? [];
  if (pids.some((p) => !PID.test(p))) throw new Error("refused: an identifier is not a pseudonym");
}

const round = (x: number | null | undefined, nd = 2) =>
  x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10 ** nd) / 10 ** nd;

/** Build case facts from an engine worklist row: picks allowlisted fields only. */
export function caseFacts(
  row: EngineRow,
  asOf: string,
  behaviourSegment: number | null,
  profile: { next_step: string | null; possible_reasons: string[] } = {
    next_step: null,
    possible_reasons: [],
  },
): CaseFacts {
  const facts = {
    pid: row.pid,
    as_of: asOf,
    action: row.action,
    rule_id: row.rule_id,
    reason: row.reason,
    gates: row.gates.map((g) => ({ name: g.name, passed: g.passed, detail: g.detail })),
    risk_band: row.risk_band,
    early_warning: row.early_warning,
    recency_days: row.recency,
    usual_gap_days: round(row.med_gap, 1),
    overdue_ratio: round(row.overdue_ratio, 2),
    evidence: row.evidence,
    segment: row.segment,
    tier: row.tier_segment,
    products_held: row.n_products,
    usd_activity_90d: round(row.usd_value_90, 0),
    suggested_product: row.suggested_product,
    behaviour_segment: behaviourSegment,
    experimental: row.experimental,
    activity_window_days: 90 as const,
    next_step: profile.next_step,
    possible_reasons: profile.possible_reasons.slice(0, 8),
  };
  return serializeCaseFacts(facts);
}

/**
 * The allowlist serializer: copies only CASE_FACT_KEYS from any input object (extra keys such as names,
 * phone numbers, raw rows or raw customer ids are dropped), validates types, and refuses anything that
 * still looks personal. Throws if a required fact is missing or malformed.
 */
export function serializeCaseFacts(input: Record<string, unknown>): CaseFacts {
  const picked: Record<string, unknown> = {};
  for (const k of CASE_FACT_KEYS) picked[k] = input[k];
  const f = CaseFactsSchema.parse(picked);
  assertNoPersonal(JSON.stringify(f));
  return f;
}

type Cell = { value: number | null; suppressed: boolean };
const isCell = (v: unknown): v is Cell =>
  !!v && typeof v === "object" && "suppressed" in (v as object) && "value" in (v as object);

/**
 * Aggregates for the portfolio briefing and segment naming: suppressed cells become the string "<10"
 * (passed as-is), other cells become their (already rounded) value. Pseudonyms and personal keys are refused.
 */
export function serializeAggregates(input: unknown, depth = 0): unknown {
  if (depth > 8) return null;
  if (isCell(input)) return input.suppressed ? "<10" : input.value;
  if (Array.isArray(input)) return input.slice(0, 60).map((v) => serializeAggregates(v, depth + 1));
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (/^(pid|pids|rows|byPid|labels|display_customers|named_examples)$/.test(k)) continue;
      if (/name|phone|email|address|national|birth|gender|account_number/i.test(k)) continue;
      out[k] = serializeAggregates(v, depth + 1);
    }
    return out;
  }
  if (typeof input === "string") return input.slice(0, 300);
  return input;
}

export function aggregatesJson(input: unknown): string {
  const s = JSON.stringify(serializeAggregates(input));
  if (/C-\d{5}/.test(s)) throw new Error("refused: aggregates contain a pseudonym");
  assertNoPersonal(s);
  return s;
}
