// Tab 2 validation: the summary table at the top and the Validation panel (pre-registered E1–E4).
// Every figure comes from engine outputs (evaluation.json, validation_v2.json, audit.json) via API v1.
import type { ReactNode } from "react";

import { useAudit, useSummary } from "@/lib/signal/api-client";
import { fmt } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { Panel } from "./bits";

type Num = number | null;
interface Rel {
  n: number;
  mean_predicted: number;
  observed_rate: number;
}
interface CalRes {
  test_brier: number;
  test_ece: number;
  validation_ece?: number;
  reliability: Rel[];
}
interface Boot {
  samples: number;
  mean_diff: Num;
  ci95: [Num, Num];
  share_positive: Num;
}
export interface ValidationV2 {
  dataset: string;
  engineering_test_only: boolean;
  label: string;
  dates: Record<string, string>;
  e1_early_warning: {
    subgroup: string;
    model_a: string[];
    model_b: string[];
    by_date: Record<string, { n: number; prevalence: Num; pr_auc_a: Num; pr_auc_b: Num }>;
    test_bootstrap_b_minus_a: Boot & { n: number; seed: number };
    rule: string;
    passed: boolean;
    label: string;
  };
  e2_calibration: {
    features: string[];
    results: Record<"uncalibrated" | "platt" | "isotonic", CalRes>;
    chosen_calibrator: "platt" | "isotonic";
    display_gate: { rule: string; passed: boolean; label: string; ui: string };
  };
  e3_sensitivity: {
    iqr_floor: {
      floor_fraction: number;
      pr_auc_gap_excess: Record<string, Num>;
      pr_auc_gap_excess_ew: Record<string, Num>;
      help_count_test: number;
    }[];
    help_threshold: { gap_excess_min: number; help_count: number; inactivity_rate: Num }[];
    early_warning_threshold: {
      overdue_ratio_min: number;
      by_date: Record<string, { flagged: number; precision: Num }>;
    }[];
    channel_shuffle_placebo:
      | { assessable: false; detail: string }
      | {
          assessable: true;
          digital_channels: string[];
          by_date: Record<
            string,
            { n: number; pr_auc_digital_share: Num; pr_auc_shuffled: Num; change: Num }
          >;
        };
    peer_baseline:
      | { assessable: false; detail: string }
      | {
          subgroup: string;
          by_date: Record<
            string,
            {
              n: number;
              pr_auc_personal: Num;
              pr_auc_peer: Num;
              bootstrap_personal_minus_peer: Boot;
            }
          >;
        };
  };
  e4_artifacts: {
    by_date: Record<
      string,
      Record<string, { silent: number; returned: number; share_returned?: Num }>
    >;
    absorbing: boolean;
    consequence: string;
    regularities: { name: string; detail: string }[];
  };
}
/** Stage 3 single-score comparison per date and activity window (evaluation.json activity_windows.cells). */
export interface WindowCell {
  split: string;
  window: number;
  n: number;
  pr_auc: Record<string, number | null>;
  overdue_beats_recency: boolean | null;
}
export interface Gate1 {
  recency_only_xgb: number;
  recency_plus_personal_timing_xgb: number;
}

const SPLITS = ["train", "validation", "test"] as const;
const SPLIT_LABEL: Record<string, string> = {
  train: "Train",
  validation: "Validation",
  test: "Test",
};
const f3 = (x: Num | undefined) => (x === null || x === undefined ? "n/a" : x.toFixed(3));
const pct = (x: Num | undefined, d = 1) =>
  x === null || x === undefined ? "n/a" : `${(x * 100).toFixed(d)}%`;
const signed = (x: Num) => (x === null ? "n/a" : `${x >= 0 ? "+" : ""}${x.toFixed(3)}`);

/** Neutral PASS / NOT PASSED label (no red failure styling). */
export function ResultBadge({ passed, label }: { passed: boolean; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-[12px] font-semibold tracking-wide",
        passed
          ? "border-success/40 bg-success-soft text-success"
          : "border-border bg-muted text-foreground",
      )}
      data-testid="result-badge"
    >
      {label}
    </span>
  );
}

function EngineeringNote({ v }: { v: ValidationV2 }) {
  if (!v.engineering_test_only) return null;
  return (
    <p className="rounded-md border border-dashed border-border bg-muted px-3 py-2 text-[13px] font-medium">
      {v.label}. These results check that the code runs on another dataset; they are not evidence of
      model performance.
    </p>
  );
}

/** "Validation summary" at the top of Tab 2: question | result | what SIGNAL does. */
export function ValidationSummary({
  v,
  gate1,
  windows,
}: {
  v: ValidationV2 | null;
  gate1: Gate1 | null;
  windows: WindowCell[];
}) {
  const { s } = useSignal();
  const audit = useAudit({ dataset: s.dataset, asOf: s.asOf }, 500);
  const top500 = audit.data && "topk" in audit.data ? audit.data.topk : null;
  const e4t = v?.e4_artifacts.by_date["test"]?.["all_90_plus"];
  const e1 = v?.e1_early_warning;
  const t = e1?.by_date["test"];
  // the early-warning window (recency <= 30) of the Stage 3 single-score comparison, one cell per date
  const ew = windows.filter((c) => c.window === 30);
  const ewWins = ew.filter((c) => c.overdue_beats_recency).length;
  const ewAll = ew.length > 0 && ewWins === ew.length;
  const ewTest = ew.find((c) => c.split === "test");
  const rows: [string, ReactNode, string][] = [
    [
      "Does personal timing replace recency for all eligible customers?",
      gate1 ? (
        <>
          {gate1.recency_only_xgb.toFixed(3)} vs {gate1.recency_plus_personal_timing_xgb.toFixed(3)}{" "}
          PR-AUC (recency only vs with personal timing, test date): not supported.
          {e4t && v?.e4_artifacts.absorbing && (
            <span className="mt-1 block text-muted-foreground">
              In this extract, customers who go quiet never return ({fmt(e4t.returned)} of{" "}
              {fmt(e4t.silent)}), so recency alone nearly determines the outcome.
            </span>
          )}
        </>
      ) : (
        "No published full-cohort model result for this dataset."
      ),
      "Recency sets the risk band",
    ],
    [
      "Does personal timing improve early warning for recently active customers?",
      ew.length && e1 && t ? (
        <span className="tnum">
          Simple overdue-ratio rule beats recency on{" "}
          {ewAll ? `all ${ew.length}` : `${ewWins} of ${ew.length}`} dates (test{" "}
          {f3(ewTest?.pr_auc["recency"] ?? null)} → {f3(ewTest?.pr_auc["overdue_ratio"] ?? null)};
          found after the main test). Model selection (pre-registered E1): we compared a fitted
          model with this simpler signal on future dates; the fitted model{" "}
          <ResultBadge passed={e1.passed} label={e1.passed ? "passed" : "not passed"} /> (test{" "}
          {f3(t.pr_auc_b)}) and the simpler signal carried over, so SIGNAL uses it.
        </span>
      ) : (
        "Validation programme not run for this dataset."
      ),
      "Uses the transparent rule as an early-warning flag, not a fitted score",
    ],
    [
      "Does currency correction change who is most valuable?",
      top500 ? (
        <span className="tnum">
          {Math.round(top500.replaced_pct)}% of the top 500 replaced ({fmt(top500.replaced)} of 500)
        </span>
      ) : (
        "Currency audit not available for this dataset."
      ),
      "USD value ranking",
    ],
  ];
  return (
    <Panel
      title="Validation summary"
      sub="Pre-registered questions and what the engine outputs show. Full detail in the technical appendix at the bottom of this tab."
    >
      {v && <EngineeringNote v={v} />}
      <table className="mt-2 w-full text-[14px]" data-testid="validation-summary">
        <thead>
          <tr className="border-b border-border text-left">
            <th className="eyebrow w-[34%] py-2 pr-4">Question</th>
            <th className="eyebrow py-2 pr-4">Result</th>
            <th className="eyebrow w-[22%] py-2">What SIGNAL does</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([q, r, d]) => (
            <tr key={q} className="border-b border-border/70 align-top last:border-0">
              <td className="py-3 pr-4 font-medium">{q}</td>
              <td className="py-3 pr-4">{r}</td>
              <td className="py-3">{d}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <table className="w-full text-[13px] tnum">
      <thead>
        <tr className="border-b border-border text-left">
          {head.map((h, i) => (
            <th key={h} className={cn("eyebrow py-1.5 pr-3", i > 0 && "text-right")}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-border/70 last:border-0">
            {r.map((c, j) => (
              <td key={j} className={cn("py-1.5 pr-3", j > 0 && "text-right")}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Sub({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-t border-border pt-4">
      <h3 className="mb-2 text-[14px] font-semibold">{title}</h3>
      {children}
    </div>
  );
}

/** Reliability diagram: observed rate vs mean predicted, per equal-frequency bin. */
function Reliability({ series }: { series: { name: string; color: string; pts: Rel[] }[] }) {
  const W = 260;
  const P = 28;
  const x = (v: number) => P + v * (W - 2 * P);
  const y = (v: number) => W - P - v * (W - 2 * P);
  return (
    <figure className="flex flex-wrap items-start gap-4">
      <svg
        viewBox={`0 0 ${W} ${W}`}
        className="w-[240px] max-w-full"
        role="img"
        aria-label="Reliability diagram: observed inactivity rate against mean predicted probability"
      >
        <line
          x1={x(0)}
          y1={y(0)}
          x2={x(1)}
          y2={y(1)}
          stroke="var(--border)"
          strokeDasharray="4 3"
        />
        <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(0)} stroke="var(--muted-foreground)" />
        <line x1={x(0)} y1={y(0)} x2={x(0)} y2={y(1)} stroke="var(--muted-foreground)" />
        {[0, 0.5, 1].map((t) => (
          <g key={t} fontSize="9" fill="var(--muted-foreground)">
            <text x={x(t)} y={W - 12} textAnchor="middle">
              {t}
            </text>
            <text x={10} y={y(t) + 3} textAnchor="middle">
              {t}
            </text>
          </g>
        ))}
        {series.map((s) => (
          <g key={s.name}>
            <polyline
              fill="none"
              stroke={s.color}
              strokeWidth="1.5"
              points={s.pts.map((p) => `${x(p.mean_predicted)},${y(p.observed_rate)}`).join(" ")}
            />
            {s.pts.map((p, i) => (
              <circle
                key={i}
                cx={x(p.mean_predicted)}
                cy={y(p.observed_rate)}
                r="3"
                fill={s.color}
              />
            ))}
          </g>
        ))}
      </svg>
      <figcaption className="space-y-1 text-[12px] text-muted-foreground">
        {series.map((s) => (
          <div key={s.name} className="flex items-center gap-2">
            <i className="inline-block size-2.5 rounded-full" style={{ background: s.color }} />
            {s.name}
          </div>
        ))}
        <div>Dashed line: perfect calibration. Test date, 10 equal-frequency bins.</div>
      </figcaption>
    </figure>
  );
}

export function ValidationPanel({
  v,
  gateDetail,
}: {
  v: ValidationV2 | null;
  gateDetail: string | null;
}) {
  const { s } = useSignal();
  const summary = useSummary({ dataset: s.dataset, asOf: s.asOf });
  if (!v)
    return (
      <Panel title="Validation">
        <p className="text-[14px] text-muted-foreground">
          The validation programme has not been run for this dataset (`python -m engine evaluate
          --suite all`).
        </p>
      </Panel>
    );
  const e1 = v.e1_early_warning;
  const e2 = v.e2_calibration;
  const e3 = v.e3_sensitivity;
  const chosen = e2.results[e2.chosen_calibrator];
  const placebo = e3.channel_shuffle_placebo;
  const peer = e3.peer_baseline;
  return (
    <Panel
      title="Validation"
      sub="Pre-registered in docs/PREREGISTRATION.md before any of these results were computed. Results are reported as they came out."
    >
      <div className="space-y-5" data-testid="validation-panel">
        <EngineeringNote v={v} />
        {gateDetail && (
          <p className="rounded-md bg-muted px-3 py-2 text-[13px]">
            <b>Gate 1 detail.</b> {gateDetail}
          </p>
        )}
        <Sub title="E1 · Early-warning model test (customers silent ≤ 30 days)">
          <p className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
            <ResultBadge passed={e1.passed} label={e1.label} />
            <span className="text-muted-foreground">{e1.rule}.</span>
          </p>
          <Table
            head={["Date", "Customers", "Inactive", "A: recency", "B: + personal timing"]}
            rows={SPLITS.map((k) => {
              const r = e1.by_date[k]!;
              return [SPLIT_LABEL[k], fmt(r.n), pct(r.prevalence), f3(r.pr_auc_a), f3(r.pr_auc_b)];
            })}
          />
          <p className="mt-2 text-[13px] text-muted-foreground tnum">
            Test B − A: {signed(e1.test_bootstrap_b_minus_a.mean_diff)}, 95% CI [
            {signed(e1.test_bootstrap_b_minus_a.ci95[0])},{" "}
            {signed(e1.test_bootstrap_b_minus_a.ci95[1])}] from a{" "}
            {fmt(e1.test_bootstrap_b_minus_a.n)}-sample customer bootstrap. Models fitted on the
            train date only. Model B: {e1.model_b.join(", ")}.
          </p>
        </Sub>
        <Sub title="E2 · Probability calibration and display gate">
          <p className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
            <ResultBadge passed={e2.display_gate.passed} label={e2.display_gate.label} />
            <span className="text-muted-foreground">
              {e2.display_gate.rule}. SIGNAL shows: {e2.display_gate.ui}.
            </span>
          </p>
          <div className="grid items-start gap-4 lg:grid-cols-[auto_1fr]">
            <Reliability
              series={[
                {
                  name: "Uncalibrated",
                  color: "var(--muted-foreground)",
                  pts: e2.results.uncalibrated.reliability,
                },
                {
                  name: `${e2.chosen_calibrator === "platt" ? "Platt" : "Isotonic"} (chosen on validation ECE)`,
                  color: "var(--navy)",
                  pts: chosen.reliability,
                },
              ]}
            />
            <Table
              head={["Model", "Validation ECE", "Test ECE", "Test Brier"]}
              rows={(["uncalibrated", "platt", "isotonic"] as const).map((k) => [
                k === "uncalibrated" ? "Uncalibrated" : k === "platt" ? "Platt" : "Isotonic",
                k === "uncalibrated" ? "—" : f3(e2.results[k].validation_ece ?? null),
                f3(e2.results[k].test_ece),
                f3(e2.results[k].test_brier),
              ])}
            />
          </div>
        </Sub>
        <Sub title="E3 · Sensitivity (descriptive)">
          <div className="grid gap-5 lg:grid-cols-2">
            <div>
              <div className="eyebrow mb-1">IQR floor (× median gap)</div>
              <Table
                head={[
                  "Floor",
                  "gap_excess PR-AUC (test)",
                  "≤ 30 days (test)",
                  "Help count (test)",
                ]}
                rows={e3.iqr_floor.map((r) => [
                  r.floor_fraction.toFixed(2),
                  f3(r.pr_auc_gap_excess["test"] ?? null),
                  f3(r.pr_auc_gap_excess_ew["test"] ?? null),
                  fmt(r.help_count_test),
                ])}
              />
            </div>
            <div>
              <div className="eyebrow mb-1">Help threshold (test)</div>
              <Table
                head={["gap_excess ≥", "Help count", "Inactive among Help"]}
                rows={e3.help_threshold.map((r) => [
                  r.gap_excess_min.toFixed(1),
                  fmt(r.help_count),
                  pct(r.inactivity_rate),
                ])}
              />
            </div>
            <div>
              <div className="eyebrow mb-1">
                Early-warning threshold (≤ 30 days; flagged · precision)
              </div>
              <Table
                head={["overdue ≥", ...SPLITS.map((k) => SPLIT_LABEL[k]!)]}
                rows={e3.early_warning_threshold.map((r) => [
                  r.overdue_ratio_min.toFixed(1),
                  ...SPLITS.map(
                    (k) => `${fmt(r.by_date[k]!.flagged)} · ${pct(r.by_date[k]!.precision)}`,
                  ),
                ])}
              />
            </div>
            <div>
              <div className="eyebrow mb-1">Channel-shuffle placebo (digital share)</div>
              {placebo.assessable ? (
                <Table
                  head={["Date", "PR-AUC", "Shuffled", "Change"]}
                  rows={SPLITS.map((k) => {
                    const r = placebo.by_date[k]!;
                    return [
                      SPLIT_LABEL[k],
                      f3(r.pr_auc_digital_share),
                      f3(r.pr_auc_shuffled),
                      signed(r.change),
                    ];
                  })}
                />
              ) : (
                <p className="text-[13px] text-muted-foreground">{placebo.detail}</p>
              )}
            </div>
          </div>
        </Sub>
        <Sub title="Peer baseline: personal vs typical-customer rhythm (≤ 30 days)">
          {"by_date" in peer ? (
            <Table
              head={[
                "Date",
                "Customers",
                "Personal overdue",
                "Peer overdue",
                "Personal − peer (95% CI)",
              ]}
              rows={SPLITS.map((k) => {
                const r = peer.by_date[k]!;
                const b = r.bootstrap_personal_minus_peer;
                return [
                  SPLIT_LABEL[k],
                  fmt(r.n),
                  f3(r.pr_auc_personal),
                  f3(r.pr_auc_peer),
                  `${signed(b.mean_diff)} [${signed(b.ci95[0])}, ${signed(b.ci95[1])}]`,
                ];
              })}
            />
          ) : (
            <p className="text-[13px] text-muted-foreground">{peer.detail}</p>
          )}
        </Sub>
        <Sub title="E4 · Is inactivity permanent in this extract?">
          <Table
            head={["Date", "Silent 90–179 d", "180–364 d", "365+ d", "Returned within 90 days"]}
            rows={SPLITS.map((k) => {
              const r = v.e4_artifacts.by_date[k]!;
              return [
                SPLIT_LABEL[k],
                fmt(r["90-179"]!.silent),
                fmt(r["180-364"]!.silent),
                fmt(r["365+"]!.silent),
                `${fmt(r["all_90_plus"]!.returned)} of ${fmt(r["all_90_plus"]!.silent)}`,
              ];
            })}
          />
          <p className="mt-2 text-[13px]">{v.e4_artifacts.consequence}</p>
          <ul className="mt-2 list-disc pl-5 text-[13px] text-muted-foreground">
            {v.e4_artifacts.regularities.map((r) => (
              <li key={r.name}>{r.detail}</li>
            ))}
          </ul>
        </Sub>
        <p className="text-[12px] text-muted-foreground">
          Scoring dates{" "}
          {Object.entries(v.dates)
            .map(([k, d]) => `${k} ${d}`)
            .join(" · ")}
          . Engine v{summary.data?.meta.engine_version ?? "…"}.
        </p>
      </div>
    </Panel>
  );
}
