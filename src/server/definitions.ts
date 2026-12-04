// SIGNAL's business definitions (seed: config/definitions.json, the same file the engine reads). IT edits the dormancy
// thresholds, the tariff table and the ZiG rate here; the override is stored in the app database and written to
// <SIGNAL_DATA_DIR>/config/definitions.override.json so engine runs started by the app (uploads) use it. Bundled
// datasets pick the change up at their next engine build.
import { CONTACT_LIMITS } from "./contact-policy";
import { z } from "zod";

import seedJson from "../../config/definitions.json";
import { fail, json } from "./api-v1";
import { ipHash, type Auth } from "./security/session";
import type { SignalStore } from "./security/store";

const KEY = "definitions:override";
type Json = Record<string, unknown>;
export type Definitions = typeof seedJson;

const REPLACED = new Set(["by_account_type", "rules", "fx_rates"]);
function merge(base: Json, over: Json): Json {
  const out: Json = structuredClone(base);
  for (const [k, v] of Object.entries(over)) {
    const b = out[k];
    out[k] =
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      b &&
      typeof b === "object" &&
      !Array.isArray(b) &&
      !REPLACED.has(k)
        ? merge(b as Json, v as Json)
        : structuredClone(v);
  }
  return out;
}

export const seed = (): Definitions => structuredClone(seedJson);
async function override(store: SignalStore): Promise<Json> {
  const v = await store.getSetting(KEY);
  return v ? (JSON.parse(v) as Json) : {};
}
export async function effective(store: SignalStore): Promise<Definitions> {
  return merge(seedJson as unknown as Json, await override(store)) as unknown as Definitions;
}

const rule = z
  .object({
    id: z.string().regex(/^[a-z0-9_]{2,60}$/),
    label: z.string().min(1).max(80),
    currency: z.enum(["USD", "ZWG"]),
    pct: z.number().min(0).max(100).nullable(),
    min: z.number().min(0).nullable(),
    max: z.number().min(0).nullable(),
    fixed: z.number().min(0).nullable(),
    basis: z.enum(["per_transaction", "monthly", "one_off"]),
    txn_types: z.array(z.string().min(1).max(60)).max(40),
    products: z.array(z.string().min(1).max(80)).max(20),
    status: z.enum(["stated", "assumption", "amount missing"]),
    note: z.string().max(300),
  })
  .strict()
  .refine((r) => r.min === null || r.max === null || r.min <= r.max, "min must not exceed max");
const RULE_KINDS = [
  "digital_gap",
  "holds_lacks",
  "holds_lacks_income",
  "balance_min",
  "forex_heavy",
  "income_no_credit",
  "tier_tenure",
  "tier_lacks",
  "segment_only",
] as const;
const productEntry = z
  .object({
    name: z.string().trim().min(1).max(80),
    display_name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(400),
    source_url: z
      .string()
      .url()
      .max(300)
      .refine((u) => u.startsWith("https://"), "use an https link")
      .nullable(),
    active: z.boolean(),
    segments: z.array(z.string().trim().min(1).max(60)).max(20).nullable(),
    credit: z.boolean(),
    related: z.string().trim().max(160).nullable(),
    rule: z
      .object({
        kind: z.enum(RULE_KINDS),
        params: z.record(z.string(), z.union([z.string(), z.number(), z.array(z.string())])),
      })
      .strict(),
  })
  .strict();
const body = z
  .object({
    products: z
      .object({
        catalogue: z
          .array(productEntry)
          .max(30)
          .refine(
            (c) => new Set(c.map((p) => p.name)).size === c.length,
            "product names must be unique",
          )
          .optional(),
        settings: z
          .record(z.string(), z.union([z.string(), z.number(), z.array(z.string())]))
          .optional(),
      })
      .strict()
      .optional(),
    dormancy: z
      .object({
        default_days: z.number().int().min(1).max(2000).optional(),
        by_account_type: z
          .record(z.string().min(1).max(60), z.number().int().min(1).max(2000))
          .optional(),
      })
      .strict()
      .optional(),
    revenue: z
      .object({
        zig_per_usd: z.number().positive().max(100000).nullable().optional(),
        /** Units of each currency per US dollar, e.g. {"ZWG": 26.8, "ZAR": 18.2}; empty = the data's own dated rates. */
        fx_rates: z
          .record(z.string().regex(/^[A-Z]{3}$/), z.number().positive().max(1000000))
          .refine((r) => !("USD" in r), "US dollars need no rate")
          .refine((r) => Object.keys(r).length <= 20, "at most 20 currencies")
          .optional(),
      })
      .strict()
      .optional(),
    tariffs: z
      .object({ rules: z.array(rule).max(100) })
      .strict()
      .refine(
        (t) => new Set(t.rules.map((r) => r.id)).size === t.rules.length,
        "rule ids must be unique",
      )
      .optional(),
  })
  .strict();

export const overridePath = () =>
  `${process.env["SIGNAL_DATA_DIR"] ?? "data"}/config/definitions.override.json`;

export async function getDefinitions(store: SignalStore): Promise<Response> {
  return json({
    effective: await effective(store),
    contact_limits: CONTACT_LIMITS,
    override: await override(store),
    applies:
      "Changes apply to uploaded datasets at their next build, and to the bundled datasets at their next engine build.",
  });
}

export async function putDefinitions(req: Request, store: SignalStore, a: Auth): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid JSON");
  }
  const b = body.safeParse(raw);
  if (!b.success) return fail(400, "invalid definitions", b.error.issues);
  const before = await store.getSetting(KEY);
  const next = merge(before ? (JSON.parse(before) as Json) : {}, b.data as Json);
  if (!(await store.casSetting(KEY, before, JSON.stringify(next))))
    return fail(409, "someone else changed the definitions; reload and try again");
  try {
    const fs = await import("node:fs");
    const p = overridePath();
    fs.mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(next, null, 1));
  } catch {
    /* serverless or read-only disk: the database copy still holds the change */
  }
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event: "definitions_changed",
    pid: null,
    details: JSON.stringify({ changed: Object.keys(b.data) }),
  });
  return getDefinitions(store);
}
