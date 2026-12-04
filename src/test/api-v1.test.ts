// @vitest-environment node
// Stage A: API v1 contract tests — status codes, response schemas and meta on every endpoint.
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import * as v1 from "@/server/api-v1";
import { getSummary, getTimelines, getWorklist, getValidation } from "@/server/engine-data";

const SAMPLE = { dataset: "demo_bank", asOf: "2026-07-31" };
const WALLET = { dataset: "synthetic_wallet", asOf: "2026-08-31" };
const SYNTH = { dataset: "synthetic_alt", asOf: "2025-10-02" };
const req = (q = "") => new Request(`http://local/${q}`);
const body = async (r: Response) => ({
  status: r.status,
  json: (await r.json()) as Record<string, unknown>,
});

const Capability = z.object({ enabled: z.boolean(), detail: z.string() });
const Meta = z.object({
  engine_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  dataset: z.string(),
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  generated_at: z.string(),
  capabilities: z.record(Capability),
});
const Gate = z.object({ name: z.string(), passed: z.boolean().nullable(), detail: z.string() });
const Row = z.object({
  pid: z.string().regex(/^C-\d{5}$/),
  rank_usd: z.number().int(),
  rank_raw: z.number().int(),
  action: z.enum(["Help", "Service first", "Sell", "Investigate", "Wait"]),
  reason: z.string(),
  rule_id: z.string(),
  suggested_product: z.string().nullable(),
  risk_band: z.string(),
  early_warning: z.boolean(),
  recency: z.number(),
  n_total: z.number().int(),
  span: z.number().int(),
  evidence: z.enum(["Adequate", "Limited", "Insufficient"]),
  tier_segment: z.string().nullable(),
  gates: z.array(Gate).min(9),
  experimental: z.array(z.string()),
});
beforeAll(async () => {
  await getWorklist(SAMPLE.dataset, SAMPLE.asOf);
  await getTimelines(SAMPLE.dataset);
}, 120_000);

describe("GET /api/v1/health", () => {
  it("is ok and carries no data", async () => {
    const { status, json } = await body(v1.health());
    expect(status).toBe(200);
    expect(json).toEqual({ status: "ok" });
  });
});

describe("GET /api/v1/datasets", () => {
  it("lists every dataset with dates and capabilities", async () => {
    const { status, json } = await body(await v1.datasets());
    expect(status).toBe(200);
    const parsed = z
      .object({
        meta: z.object({ engine_version: z.string(), generated_at: z.string() }),
        default_dataset: z.literal("synthetic_wallet"),
        datasets: z.array(
          z.object({
            name: z.string(),
            engineering_test_only: z.boolean(),
            capabilities: z.record(Capability),
            default_as_of: z.string(),
            dates: z.array(z.object({ as_of: z.string(), role: z.string() })),
          }),
        ),
      })
      .parse(json);
    const wallet = parsed.datasets.find((d) => d.name === "synthetic_wallet")!;
    expect(wallet.default_as_of).toBe(WALLET.asOf);
    expect(wallet.dates.map((d) => d.as_of)).toEqual(["2025-12-31", "2026-02-28", "2026-05-31", "2026-08-31"]);
    expect(parsed.datasets.every((d) => d.engineering_test_only)).toBe(true);
    expect(parsed.datasets.find((d) => d.name === "synthetic_alt")!.engineering_test_only).toBe(
      true,
    );
  });
});

describe("GET /api/v1/{dataset}/{as_of}/summary", () => {
  it("returns meta and the test-date action counts (regression)", async () => {
    const { status, json } = await body(await v1.summary(SAMPLE));
    expect(status).toBe(200);
    const m = Meta.parse(json["meta"]);
    expect([m.dataset, m.as_of]).toEqual([SAMPLE.dataset, SAMPLE.asOf]);
    const summary = (await getSummary(SAMPLE.dataset, SAMPLE.asOf))!;
    expect(json["actions"]).toEqual(summary.actions);
    expect(json["eligible"]).toBe(summary.eligible);
    expect(json["reactivation_group"]).toBe(summary.reactivation_group);
  });
  it("meta follows the dataset", async () => {
    const { json } = await body(await v1.summary(SYNTH));
    const m = Meta.parse(json["meta"]);
    expect(m.dataset).toBe("synthetic_alt");
    expect(json["engineering_test_only"]).toBe(true);
    expect(m.capabilities["product_gap_rule"]!.enabled).toBe(false);
  });
});

describe("GET /api/v1/{dataset}/{as_of}/audit", () => {
  it("returns top-K overlap, mixes, both top-K lists and movers", async () => {
    const { status, json } = await body(await v1.audit(SAMPLE, req("?k=20")));
    expect(status).toBe(200);
    Meta.parse(json["meta"]);
    const a = z
      .object({
        enabled: z.literal(true),
        window: z.tuple([z.string(), z.string()]),
        customers: z.number(),
        checks: z.array(
          z.object({ check: z.string(), result: z.string(), rows: z.number(), status: z.string() }),
        ),
        k: z.literal(20),
        topk: z
          .object({ common: z.number(), replaced: z.number(), replaced_pct: z.number() })
          .passthrough(),
        raw: z.array(z.object({ pid: z.string() }).passthrough()).length(20),
        usd: z.array(z.object({ pid: z.string() }).passthrough()).length(20),
        movers: z.array(z.object({ pid: z.string() }).passthrough()).length(12),
      })
      .passthrough()
      .parse(json);
    const held = new Set(a.usd.map((r) => r.pid));
    const common = a.raw.filter((r) => held.has(r.pid)).length;
    expect([a.topk.common, a.topk.replaced]).toEqual([common, 20 - common]);
    const k500 = (await body(await v1.audit(SAMPLE, req("?k=500")))).json as {
      topk: { common: number };
      raw: { pid: string }[];
      usd: { pid: string }[];
    };
    const usd = new Set(k500.usd.map((r) => r.pid));
    expect(k500.topk.common).toBe(k500.raw.filter((r) => usd.has(r.pid)).length);
  });
  it("rejects bad K and unknown parameters", async () => {
    expect((await v1.audit(SAMPLE, req("?k=0"))).status).toBe(400);
    expect((await v1.audit(SAMPLE, req("?k=501"))).status).toBe(400);
    expect((await v1.audit(SAMPLE, req("?k=20&x=1"))).status).toBe(400);
  });
});

describe("GET /api/v1/{dataset}/{as_of}/evaluation", () => {
  it("returns periods, Precision@K and an explicitly absent published model", async () => {
    const { status, json } = await body(await v1.evaluation(WALLET));
    expect(status).toBe(200);
    Meta.parse(json["meta"]);
    const e = z
      .object({
        periods: z.array(
          z
            .object({ role: z.string(), as_of: z.string(), prevalence: z.number().nullable() })
            .passthrough(),
        ),
        precision_k: z.array(z.number()),
        rule_rankings: z
          .array(z.object({ key: z.string(), source: z.literal("engine") }).passthrough())
          .length(4),
        published_models: z
          .object({ source: z.string(), models: z.array(z.unknown()) })
          .passthrough().nullable(),
      })
      .passthrough()
      .parse(json);
    expect(e.periods.map((p) => p.role)).toEqual(["train", "validation", "test", "evidence_demo"]);
    expect(e.published_models).toBeNull();
  });
  it("has no published model results for a synthetic dataset", async () => {
    const { json } = await body(await v1.evaluation(SYNTH));
    expect(json["published_models"]).toBeNull();
  });
});

describe("validation_v2 (Stage E) in the evaluation response", () => {
  it("carries E1-E4 with honest labels; synthetic is an engineering test", async () => {
    const b = (await body(await v1.evaluation(SYNTH))).json as {
      validation_v2: {
        engineering_test_only: boolean;
        e1_early_warning: { label: string; passed: boolean; by_date: { test: { n: number } } };
        e2_calibration: { display_gate: { passed: boolean; ui: string } };
        e4_artifacts: { by_date: { test: { all_90_plus: { silent: number; returned: number } } } };
      };
    };
    const v = b.validation_v2;
    expect(v.engineering_test_only).toBe(true);
    expect(v).toEqual(await getValidation(SYNTH.dataset));
    expect(["PASS", "NOT PASSED"]).toContain(v.e1_early_warning.label);
    expect(v.e1_early_warning.label === "PASS").toBe(v.e1_early_warning.passed);
    expect(v.e1_early_warning.by_date.test.n).toBeGreaterThan(0);
    expect(v.e2_calibration.display_gate.ui).toBe(
      v.e2_calibration.display_gate.passed
        ? "calibrated probability shown next to the risk band"
        : "risk bands only",
    );
    expect(v.e4_artifacts.by_date.test.all_90_plus.silent).toBeGreaterThan(0);
    const syn = (await body(await v1.evaluation(SYNTH))).json as {
      validation_v2: { engineering_test_only: boolean };
    };
    expect(syn.validation_v2.engineering_test_only).toBe(true);
  });
});

describe("GET /api/v1/{dataset}/{as_of}/worklist", () => {
  it("pages, filters (incl. tier) and orders", async () => {
    const { status, json } = await body(await v1.worklist(SAMPLE, req("?size=3")));
    expect(status).toBe(200);
    Meta.parse(json["meta"]);
    const rows = z.array(Row.passthrough()).parse(json["rows"]);
    const engine = (await getWorklist(SAMPLE.dataset, SAMPLE.asOf))!;
    expect(json["total"]).toBe(engine.rows.length);
    expect(rows[0]!.pid).toBe(engine.rows[0]!.pid);
    const sell = (
      await body(await v1.worklist(SAMPLE, req("?action=Sell&tier=Top%20value&size=200")))
    ).json;
    expect(
      (sell["rows"] as { tier_segment: string; action: string }[]).every(
        (r) => r.tier_segment === "Top value" && r.action === "Sell",
      ),
    ).toBe(true);
    const raw = (await body(await v1.worklist(SAMPLE, req("?order=raw&size=1")))).json;
    expect((raw["rows"] as { rank_raw: number }[])[0]!.rank_raw).toBe(1);
  });
  it("rejects bad queries", async () => {
    for (const q of [
      "?action=Nope",
      "?size=999",
      "?order=sideways",
      "?tier=Gold",
      "?q=%3Cscript%3E",
      "?unknown=1",
    ])
      expect((await v1.worklist(SAMPLE, req(q))).status).toBe(400);
  });
});

describe("GET /api/v1/{dataset}/{as_of}/customer/{pid}", () => {
  it("returns decision trace, rhythm, timeline and audit row", async () => {
    const row = (await getWorklist(SAMPLE.dataset, SAMPLE.asOf))!.rows[0]!;
    const { status, json } = await body(await v1.customer({ ...SAMPLE, pid: row.pid }));
    expect(status).toBe(200);
    Meta.parse(json["meta"]);
    Row.passthrough().parse(json["decision"]);
    expect((json["rhythm"] as { recency: number }).recency).toBe(row.recency);
    expect((json["timeline"] as unknown[]).length).toBeGreaterThan(0);
    const { json: audit } = await body(await v1.audit(SAMPLE, req("?k=1")));
    const pid = (audit["raw"] as { pid: string }[])[0]!.pid;
    const audited = (await body(await v1.customer({ ...SAMPLE, pid }))).json;
    expect((audited["audit"] as { raw_rank: number }).raw_rank).toBe(1);
  });
  it("404 for an unknown pid, 400 for a malformed one", async () => {
    expect((await v1.customer({ ...SAMPLE, pid: "C-99999" })).status).toBe(404);
    expect((await v1.customer({ ...SAMPLE, pid: "06389" })).status).toBe(400);
    expect((await v1.customer({ ...SAMPLE, pid: "C-063A9" })).status).toBe(400);
  });
});

describe("scope validation on every data route", () => {
  const routes: [string, (p: { dataset: string; asOf: string }) => Promise<Response>][] = [
    ["summary", (p) => v1.summary(p)],
    ["audit", (p) => v1.audit(p, req())],
    ["evaluation", (p) => v1.evaluation(p)],
    ["worklist", (p) => v1.worklist(p, req())],
    ["customer", (p) => v1.customer({ ...p, pid: "C-00584" })],
  ];
  it.each(routes)("%s: unknown dataset/date 404, malformed 400", async (_, call) => {
    expect((await call({ dataset: "nope", asOf: "2026-07-31" })).status).toBe(404);
    expect((await call({ dataset: "demo_bank", asOf: "2030-01-01" })).status).toBe(404);
    expect((await call({ dataset: "../etc", asOf: "2026-07-31" })).status).toBe(400);
    expect((await call({ dataset: "demo_bank", asOf: "Aug 1" })).status).toBe(400);
  });
});

describe("Stage D: dataset switching", () => {
  const calls: [string, (p: { dataset: string; asOf: string }) => Promise<Response>][] = [
    ["summary", (p) => v1.summary(p)],
    ["audit", (p) => v1.audit(p, req())],
    ["evaluation", (p) => v1.evaluation(p)],
    ["worklist", (p) => v1.worklist(p, req("?size=5"))],
    ["intake", (p) => v1.intake(p)],
  ];
  it.each(calls)("%s: meta follows the selected dataset", async (_, call) => {
    for (const sc of [SAMPLE, SYNTH]) {
      const b = (await body(await call(sc))).json as {
        meta: { dataset: string; as_of: string; engineering_test_only: boolean };
      };
      expect(b.meta.dataset).toBe(sc.dataset);
      expect(b.meta.as_of).toBe(sc.asOf);
      expect(b.meta.engineering_test_only).toBe(true);
    }
  });
  it("no synthetic demo bank customer appears in synthetic responses, or the reverse", async () => {
    const ids = async (sc: typeof SAMPLE) => {
      const w = await getWorklist(sc.dataset, sc.asOf);
      return new Set(w!.rows.map((r) => r.pid));
    };
    const [banc, syn] = await Promise.all([ids(SAMPLE), ids(SYNTH)]);
    // pseudonyms are per dataset (C-00001… in both); a synthetic demo bank-only pid must be unknown to synthetic_alt
    const bancOnly = [...banc].find((p) => !syn.has(p))!;
    expect((await v1.customer({ ...SYNTH, pid: bancOnly })).status).toBe(404);
    const synOnly = [...syn].find((p) => !banc.has(p));
    if (synOnly) expect((await v1.customer({ ...SAMPLE, pid: synOnly })).status).toBe(404);
    const sw = (await body(await v1.worklist(SYNTH, req("?size=200")))).json as {
      rows: { pid: string }[];
    };
    expect(sw.rows.every((r) => syn.has(r.pid))).toBe(true);
    const ss = (await body(await v1.summary(SYNTH))).json as {
      display_customers: string[];
      named_examples: string[];
    };
    const synAll = new Set([...syn, ...ss.display_customers]);
    expect(ss.named_examples.every((p) => synAll.has(p))).toBe(true);
  });
  it("synthetic_alt end to end: Sell off with its reason, intake shows the warning, API serves every route", async () => {
    const s = (await body(await v1.summary(SYNTH))).json as {
      actions: Record<string, number>;
      capabilities: Record<string, { enabled: boolean; detail: string }>;
    };
    expect(s.actions["Sell"]).toBe(0);
    expect(s.capabilities["product_gap_rule"]!.enabled).toBe(false);
    expect(s.capabilities["product_gap_rule"]!.detail).toMatch(/no products_held/);
    const i = (await body(await v1.intake(SYNTH))).json as {
      validation: { status: string; unknown_codes: Record<string, Record<string, number>> };
      mapping: { transaction_columns: { canonical: string; source: string }[] };
    };
    expect(i.validation.status).toBe("passed_with_warnings");
    expect(Object.keys(i.validation.unknown_codes["txn_type"]!)).toEqual(["ADJ"]);
    expect(i.mapping.transaction_columns.find((m) => m.canonical === "channel")!.source).toBe(
      "Via",
    );
    const w = (await body(await v1.worklist(SYNTH, req("?size=1")))).json as {
      rows: { pid: string }[];
    };
    expect((await v1.customer({ ...SYNTH, pid: w.rows[0]!.pid })).status).toBe(200);
    expect(JSON.stringify(s)).not.toMatch(/NaN|undefined/);
  });
});

describe("Stage G: demo path", () => {
  it("pins customers by the documented deterministic rule", { timeout: 120_000 }, async () => {
    const a = (await body(await v1.demoPath(SAMPLE))).json as {
      pins: { pid: string; as_of: string; action: string; why: string }[];
    };
    const b = (await body(await v1.demoPath(SAMPLE))).json as typeof a;
    expect(a.pins).toEqual(b.pins);
    const actions = a.pins.filter((p) => p.as_of === SAMPLE.asOf).map((p) => p.action);
    for (const act of ["Help", "Service first", "Sell", "Investigate", "Wait"])
      expect(actions).toContain(act);
    expect(a.pins.find((p) => p.why.startsWith("Top-ranked Help"))!.why).toMatch(
      /restriction caution/,
    );
    expect(a.pins.every((p) => p.as_of === SAMPLE.asOf)).toBe(true);
    expect(a.pins.some((p) => p.why === "Top-ranked early-warning flag")).toBe(true);
  });
});
