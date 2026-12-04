// @vitest-environment node
// The dashboard and API must reproduce the generated wallet's engine files exactly.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  evaluationView,
  membershipCaption,
  metricAt,
  SLOPE_MOVERS,
  type AuditApi,
  type EvaluationApi,
} from "@/lib/signal/data";
import * as v1 from "@/server/api-v1";
import { getTimelines, getWorklist } from "@/server/engine-data";

const scope = { dataset: "synthetic_wallet", asOf: "2026-08-31" };
const root = `outputs/engine/${scope.dataset}`;
const read = (name: string) => JSON.parse(readFileSync(`${root}/${name}`, "utf8"));
const audit = read("audit.json") as {
  customers: number;
  checks: unknown[];
  exceptions: number;
  rows: [string, string, number, number, number, number][];
  topk: {
    K: number;
    in_both: number;
    replaced: number;
    replaced_share: number;
    raw_ccy_mix: Record<string, number>;
    usd_ccy_mix: Record<string, number>;
  }[];
};
const rankings = audit.rows.map(([pid, currency, native_total, raw_rank, usd_total, usd_rank]) => ({
  pid,
  currency,
  native_total,
  raw_rank,
  usd_total,
  usd_rank,
}));
const evaluation = read("evaluation.json") as EvaluationApi;
const summary = read(`${scope.asOf}/summary.json`);
const encoded = read(`${scope.asOf}/worklist.json`) as {
  columns: string[];
  dict_columns: string[];
  dicts: Record<string, unknown[]>;
  rows: unknown[][];
};
const timeline = read("timelines.json");
const directory = new Set<string>(read("directory.json").pids);
const work = encoded.rows.map((row) =>
  Object.fromEntries(
    encoded.columns.map((key, index) => [
      key,
      encoded.dict_columns.includes(key) && row[index] !== null
        ? encoded.dicts[key]![row[index] as number]
        : row[index],
    ]),
  ),
);
const auditResults = new Map<number, AuditApi>();
let vm: ReturnType<typeof evaluationView>;

beforeAll(async () => {
  for (const k of audit.topk.map((row) => row.K)) {
    auditResults.set(k, await (await v1.audit(scope, new Request(`http://local/?k=${k}`))).json());
  }
  vm = evaluationView(await (await v1.evaluation(scope)).json());
}, 120_000);

describe("Currency audit", () => {
  it("matches currency and data-quality totals and every exposed rank", () => {
    const result = auditResults.get(500)!;
    expect(result.customers).toBe(audit.customers);
    expect(result.checks).toEqual(audit.checks);
    expect(result.raw.map((row) => row.raw_rank)).toEqual(result.raw.map((_, index) => index + 1));
    expect(result.usd.map((row) => row.usd_rank)).toEqual(result.usd.map((_, index) => index + 1));
    expect(result.raw).toEqual([...rankings].sort((a, b) => a.raw_rank - b.raw_rank).slice(0, 500));
    expect(result.usd).toEqual([...rankings].sort((a, b) => a.usd_rank - b.usd_rank).slice(0, 500));
  });

  it.each(audit.topk)(
    "shows the engine overlap, currency mixes, caption and movers at K=$K",
    (row) => {
      const result = auditResults.get(row.K)!;
      const top = result.topk;
      const mix = (entries: { ccy: string; n: number }[]) =>
        Object.fromEntries(entries.filter((x) => x.n).map((x) => [x.ccy, x.n]));
      expect(top.common).toBe(row.in_both);
      expect(top.replaced).toBe(row.replaced);
      expect(top.replaced_pct / 100).toBeCloseTo(row.replaced_share, 10);
      expect(mix(top.raw_mix)).toEqual(row.raw_ccy_mix);
      expect(mix(top.usd_mix)).toEqual(row.usd_ccy_mix);
      expect(membershipCaption(row.K, top.replaced, top.replaced_pct)).toContain(
        `${row.replaced} of ${row.K} (${Math.round(row.replaced_share * 100)}%)`,
      );
      const moves = rankings
        .filter((p) => p.raw_rank <= row.K || p.usd_rank <= row.K)
        .sort(
          (a, b) =>
            Math.abs(b.raw_rank - b.usd_rank) - Math.abs(a.raw_rank - a.usd_rank) ||
            a.pid.localeCompare(b.pid),
        )
        .slice(0, SLOPE_MOVERS);
      expect(result.movers).toEqual(moves);
    },
  );
});

describe("Evaluation", () => {
  it.each(evaluation.periods)("preserves the engine period $role", (period) => {
    const view = vm.periods.find((part) => part.role === period.role);
    expect(view).toMatchObject({
      cutoff: period.as_of,
      windowEnd: period.window_end,
      prevalence: period.prevalence,
      eligible: period.eligible,
      evidence: period.evidence,
      reactivation: period.reactivation_group,
    });
  });
  it("leaves unpublished models, calibration and evidence-demo outcomes unavailable", () => {
    expect(evaluation.published_models).toBeNull();
    expect(vm.modelSource).toBeNull();
    expect(vm.brier).toBeNull();
    expect(vm.calibration).toEqual([]);
    expect(vm.periods.find((part) => part.role === "evidence_demo")).toMatchObject({
      prevalence: null,
      evaluated: false,
    });
  });
  it("shows all ranking metrics and preserves missing values", () => {
    expect(vm.methods).toHaveLength(evaluation.rule_rankings.length);
    for (const ranking of evaluation.rule_rankings) {
      const view = vm.methods.find((item) => item.key === ranking.key)!;
      expect(view).toMatchObject({
        prAuc: ranking.pr_auc,
        evaluated: ranking.evaluated,
        coverage: ranking.coverage,
      });
      for (const [k, value] of Object.entries(ranking.values)) {
        expect(metricAt(view, Number(k))).toEqual(
          value && {
            precision: value.precision,
            ciLow: value.ci_low,
            ciHigh: value.ci_high,
            lift: value.lift,
          },
        );
      }
      expect(metricAt(view, 100000)).toBeNull();
    }
  });
});

describe("Worklist and timelines", () => {
  it("uses the exact engine IDs, actions, reasons, recency and ranks", async () => {
    const list = (await getWorklist(scope.dataset, scope.asOf))!;
    expect(list.rows).toHaveLength(work.length);
    list.rows
      .slice()
      .sort((a, b) => a.rank_usd - b.rank_usd)
      .forEach((row, i) => {
        const expected = work[i]!;
        for (const key of [
          "pid",
          "action",
          "reason",
          "risk_band",
          "rank_usd",
          "rank_raw",
          "recency",
        ] as const)
          expect(row[key]).toBe(expected[key]);
      });
    expect(list.rows.map((row) => row.rank_raw).sort((a, b) => a - b)).toEqual(
      work.map((_, i) => i + 1),
    );
  });
  it("matches action chips and eligible total to the actual encoded rows", async () => {
    const result = await (await v1.summary(scope)).json();
    const expected: Record<string, number> = {
      Help: 0,
      "Service first": 0,
      Sell: 0,
      Investigate: 0,
      Wait: 0,
    };
    for (const row of work) {
      const key = String(row["action"]);
      expected[key] = (expected[key] ?? 0) + 1;
    }
    expect(result.actions).toEqual(expected);
    expect(summary.actions).toEqual(expected);
    expect(result.eligible).toBe(work.length);
  });
  it("contains no placeholders and exposes the engine's exact timeline rows", async () => {
    const rows = await getTimelines(scope.dataset);
    expect([...rows.keys()].sort()).toEqual(Object.keys(timeline.byPid).sort());
    for (const pid of [
      ...rankings.map((row) => row.pid),
      ...work.map((row) => String(row["pid"])),
      ...rows.keys(),
    ]) {
      expect(pid).toMatch(/^C-\d{5}$/);
      expect(directory.has(pid)).toBe(true);
    }
    for (const [pid, transactions] of rows) {
      const raw: [
        string,
        number,
        number,
        number,
        number | null,
        number | null,
        number | null,
        number,
        number,
      ][] = timeline.byPid[pid];
      expect(transactions).toEqual(
        raw.map(
          ([
            date,
            type,
            currency,
            amount_native,
            usd,
            rate,
            channel,
            qualifying,
            after_test_cutoff,
          ]) => ({
            date,
            type: timeline.tables.type[type],
            currency: timeline.tables.currency[currency],
            amount_native,
            usd,
            rate,
            channel: channel === null ? null : timeline.tables.channel[channel],
            qualifying: Boolean(qualifying),
            after_test_cutoff: Boolean(after_test_cutoff),
          }),
        ),
      );
    }
  });
});
