// Number check: what the dashboard computes and displays must equal the pipeline outputs
// in outputs/ (summary.json, metrics_table.csv and the exported CSVs). No generated rows.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AUDIT_BY_RAW,
  AUDIT_BY_USD,
  METHODS,
  PERIODS,
  SLOPE_MOVERS,
  TX_BY_ID,
  WORK,
  WORK_BY_RAW,
  WORK_BY_USD,
  audit,
  evaluation,
  membershipCaption,
  metricAt,
  slopeSet,
  topK,
  worklist,
} from "@/lib/signal/data";

const OUT = path.resolve(__dirname, "../../outputs");
const summary = JSON.parse(readFileSync(path.join(OUT, "summary.json"), "utf8"));
const manifest = JSON.parse(readFileSync(path.join(OUT, "MANIFEST.json"), "utf8"));
function splitRow(line: string): string[] {
  const out: string[] = [];
  let cur = "",
    q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q && ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') q = !q;
    else if (ch === "," && !q) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
function csv(name: string): Record<string, string>[] {
  const [head, ...lines] = readFileSync(path.join(OUT, name), "utf8").trim().split("\n");
  const cols = splitRow(head ?? "");
  return lines.map((l) => {
    const cells = splitRow(l);
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ""]));
  });
}
const counts = (xs: string[]) =>
  xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
const ID = /^C-\d{5}$/;

describe("Tab 1 · currency audit vs summary.json", () => {
  const ca = summary.currency_audit;
  it("uses every audit_rankings.csv row", () => {
    expect(AUDIT_BY_RAW).toHaveLength(ca.customers);
    expect(audit.customersCompared).toBe(ca.customers);
    expect(AUDIT_BY_RAW.map((r) => r.raw_rank)).toEqual(AUDIT_BY_RAW.map((_, i) => i + 1));
    expect(AUDIT_BY_USD.map((r) => r.usd_rank)).toEqual(AUDIT_BY_USD.map((_, i) => i + 1));
  });
  it.each(ca.topk as { K: number }[])("Top-K chips and mixes at K=$K", (t) => {
    const row = t as {
      K: number;
      in_both: number;
      replaced: number;
      replaced_share: number;
      raw_ccy_mix: Record<string, number>;
      usd_ccy_mix: Record<string, number>;
    };
    const k = topK(row.K);
    expect(k.common).toBe(row.in_both);
    expect(k.replaced).toBe(row.replaced);
    expect(k.replacedPct / 100).toBeCloseTo(row.replaced_share, 10);
    const nz = (m: { ccy: string; n: number }[]) =>
      Object.fromEntries(m.filter((x) => x.n).map((x) => [x.ccy, x.n]));
    expect(nz(k.rawMix)).toEqual(row.raw_ccy_mix);
    expect(nz(k.usdMix)).toEqual(row.usd_ccy_mix);
  });
  it("tables match audit_top20.csv", () => {
    for (const r of csv("audit_top20.csv")) {
      const i = Number(r["rank"]) - 1;
      expect(AUDIT_BY_RAW[i]?.pid).toBe(r["raw_pid"]);
      expect(AUDIT_BY_USD[i]?.pid).toBe(r["usd_pid"]);
      expect(AUDIT_BY_USD[i]?.usd_total).toBeCloseTo(Number(r["usd_value"]), 2);
    }
  });
  it("rank-shift movers = largest |raw_rank − usd_rank| in the union of both top-K lists", () => {
    const rows = csv("audit_rankings.csv").map((r) => ({
      pid: r["pid"] ?? "",
      raw: Number(r["raw_rank"]),
      usd: Number(r["usd_rank"]),
    }));
    for (const K of [20, 50, 100, 500]) {
      const union = rows.filter((r) => r.raw <= K || r.usd <= K);
      const expected = union
        .sort(
          (a, b) => Math.abs(b.raw - b.usd) - Math.abs(a.raw - a.usd) || a.pid.localeCompare(b.pid),
        )
        .slice(0, SLOPE_MOVERS)
        .map((r) => r.pid);
      expect(slopeSet(K).map((r) => r.pid)).toEqual(expected);
      expect(expected).not.toContain("C-06389");
    }
  });
  it("Tab 1 caption follows K (no hardcoded 79%)", () => {
    expect(membershipCaption(20)).toContain("15 of 20 (75%)");
    expect(membershipCaption(20)).toContain("top-20");
    expect(membershipCaption(500)).toContain("395 of 500 (79%)");
    for (const t of ca.topk as { K: number; replaced: number; replaced_share: number }[]) {
      expect(membershipCaption(t.K)).toContain(
        `${t.replaced} of ${t.K} (${Math.round(t.replaced_share * 100)}%)`,
      );
    }
  });
  it("data-quality rows match summary.data_quality", () => {
    const dq = summary.data_quality;
    const byName = Object.fromEntries(audit.checks.map((c) => [c.check, c.rows]));
    expect(byName["Rows checked"]).toBe(dq.rows);
    expect(byName["Duplicate transaction IDs"]).toBe(dq.duplicate_tx_ids);
    expect(byName["Missing, zero or negative rates"]).toBe(dq.bad_rates);
    expect(byName["Rate date differs from transaction date"]).toBe(dq.rate_date_mismatch);
    expect(byName["Calculated vs supplied USD differs by more than US$0.01"]).toBe(
      dq.usd_diff_over_1c,
    );
    expect(audit.exceptions).toBe(dq.bad_rates);
  });
});

describe("Tab 2 · periods and metrics vs summary.json and metrics_table.csv", () => {
  it.each(["train", "validation", "test"])("%s period", (key) => {
    const p = PERIODS.find((x) => x.key === key)!;
    const sp = summary.splits[key];
    expect(p.cutoff).toBe(sp.cutoff);
    expect(p.windowEnd).toBe(sp.window_end);
    expect(p.prevalence).toBe(sp.prevalence);
    const mix = Object.fromEntries(Object.entries(p.evidence).filter(([, v]) => v));
    expect(mix).toEqual(summary.evidence_by_split[key]);
  });
  it("test period counts", () => {
    const p = PERIODS.find((x) => x.key === "test")!;
    expect(p.eligible).toBe(summary.test.eligible);
    expect(p.abstention).toBe(summary.test.abstained_insufficient / summary.test.eligible);
    expect(evaluation.reactivation).toContain(
      summary.test.already_inactive_90plus_reactivation_group.toLocaleString("en-US"),
    );
    expect(evaluation.brier).toBe(summary.test.brier);
  });
  it("evidence demo has no invented outcome", () => {
    const p = PERIODS.find((x) => x.key === "demo")!;
    expect(p.cutoff).toBe(summary.evidence_demo.cutoff);
    expect(p.eligible).toBe(summary.evidence_demo.eligible);
    expect(Object.fromEntries(Object.entries(p.evidence).filter(([, v]) => v))).toEqual(
      summary.evidence_demo.mix,
    );
    expect(p.prevalence).toBeNull();
  });
  it("gate banner uses summary.gate1_clean", () => {
    const g = summary.gate1_clean;
    expect(evaluation.gate).toContain(
      `${g.recency_only_xgb.toFixed(3)} → ${g.recency_plus_personal_timing_xgb.toFixed(3)}`,
    );
  });
  it("every metrics_table.csv row is shown unchanged", () => {
    const rows = csv("metrics_table.csv");
    expect(METHODS.reduce((n, m) => n + Object.keys(m.values).length, 0)).toBe(rows.length);
    for (const r of rows) {
      const m = METHODS.find((x) => x.ranking === r["ranking"])!;
      expect(m).toBeDefined();
      expect(m.prAuc).toBe(Number(r["pr_auc"]));
      expect(m.evaluated).toBe(Number(r["evaluated"]));
      expect(m.coverage).toBe(Number(r["coverage"]));
      const v = metricAt(m, Number(r["K"]))!;
      expect(v.precision).toBe(Number(r["precision_at_k"]));
      expect(v.ciLow).toBe(Number(r["ci95_low"]));
      expect(v.ciHigh).toBe(Number(r["ci95_high"]));
      expect(v.lift).toBe(Number(r["lift_at_k"]));
    }
  });
});

describe("Tab 3 · decision-engine worklist (outputs/engine/worklist.json) used as-is", () => {
  // Source changed in Stage 4: worklist_test.csv -> the engine's worklist.json.
  const rows = JSON.parse(readFileSync(path.join(OUT, "engine/worklist.json"), "utf8")) as Record<
    string,
    string | number
  >[];
  const engineSummary = JSON.parse(readFileSync(path.join(OUT, "engine/summary.json"), "utf8"));
  it("same rows, actions, reasons and both orderings", () => {
    expect(WORK).toHaveLength(rows.length);
    expect(WORK).toHaveLength(summary.test.eligible);
    rows.forEach((r, i) => {
      const w = WORK_BY_USD[i]!;
      expect(w.pid).toBe(r["pid"]);
      expect(w.rankUsd).toBe(Number(r["rank_usd"]));
      expect(w.rankRaw).toBe(Number(r["rank_raw"]));
      expect(w.action).toBe(r["action"]);
      expect(w.reason).toBe(r["reason"]);
      expect(w.riskBand).toBe(r["risk_band"]);
      expect(w.recency).toBe(Number(r["recency"]));
    });
    expect(WORK_BY_RAW.map((w) => w.rankRaw)).toEqual(WORK.map((_, i) => i + 1));
  });
  it("action chips match the engine, Investigate stays 0", () => {
    // Expected values changed in Stage 4 (product-gap Sell rule + Service first).
    const expected = { Help: 5963, "Service first": 1503, Sell: 477, Investigate: 0, Wait: 11653 };
    expect(worklist.counts).toEqual(expected);
    expect(worklist.counts).toEqual({
      Help: 0,
      "Service first": 0,
      Sell: 0,
      Investigate: 0,
      Wait: 0,
      ...counts(rows.map((r) => String(r["action"] ?? ""))),
    });
    expect(engineSummary.actions).toEqual(expected);
    expect(worklist.counts.Investigate).toBe(0);
  });
  it("the action counts sum to 19,596", () => {
    const total = Object.values(worklist.counts).reduce((a, b) => a + b, 0);
    expect(total).toBe(19596);
    expect(total).toBe(summary.test.eligible);
  });
});

describe("no placeholder rows remain", () => {
  it("every customer ID is a pipeline pseudonym", () => {
    const max = summary.data_quality.customers;
    const ids = [...AUDIT_BY_RAW.map((r) => r.pid), ...WORK.map((w) => w.pid), ...TX_BY_ID.keys()];
    for (const id of ids) {
      expect(id).toMatch(ID);
      expect(Number(id.slice(2))).toBeLessThanOrEqual(max);
    }
  });
  it("transactions are the exported rows", () => {
    const n = [...TX_BY_ID.values()].reduce((s, t) => s + t.length, 0);
    expect(n).toBe(manifest.files["transactions_selected.csv"]);
    expect(TX_BY_ID.size).toBe(manifest.customers_in_transactions);
  });
});
