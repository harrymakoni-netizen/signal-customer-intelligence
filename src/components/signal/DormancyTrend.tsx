// Monthly dormancy trend: configured definitions, an all-customers line plus one line per currency, a table and exports.
// Every figure is an engine aggregate (outputs/engine/<dataset>/trends.json) via API v1: counts rounded to the nearest 5,
// cells under 10 customers shown as "<10", a rate only when its base and dormant counts are both at least 10.
import { useQuery } from "@tanstack/react-query";
import { Download, Image as ImageIcon } from "lucide-react";
import { useRef, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Button } from "@/components/ui/button";
import { downloadCsv, fmt } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { Panel } from "./bits";

export interface TrendCell {
  value: number | null;
  suppressed: boolean;
  secondary?: boolean;
}
export interface TrendCounts {
  active_start: TrendCell;
  newly_dormant: TrendCell;
  returned: TrendCell;
  dormant: TrendCell;
  known: TrendCell;
  churn_rate: number | null;
  share_dormant: number | null;
}
export interface TrendPoint {
  month: string;
  as_of: string;
  partial: boolean;
  sparse: boolean;
  txns_per_active_customer: number | null;
  all: TrendCounts;
  by: Record<string, Record<string, TrendCounts>>;
}
export interface TrendsApi {
  definition: string;
  headline: string;
  secondary: string;
  coverage_note: string;
  first_full_month: string | null;
  thresholds: {
    default_days: number;
    by_account_type: Record<string, number>;
    note: string;
    used_per_customer: boolean;
  };
  attributes_note: string;
  dimensions: string[];
  points: TrendPoint[];
}

const COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];
const shown = (c: TrendCell | undefined) => (!c ? "—" : c.suppressed ? "<10" : fmt(c.value!));
const pct = (r: number | null | undefined) => (r == null ? "—" : `${(r * 100).toFixed(1)}%`);
const month = (iso: string) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });

export function useTrends() {
  const { s } = useSignal();
  return useQuery({
    queryKey: ["trends", s.dataset, s.asOf],
    queryFn: async () => {
      const r = await fetch(
        `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/trends`,
        { credentials: "same-origin" },
      );
      if (!r.ok) throw new Error(`trends ${r.status}`);
      return (await r.json()) as TrendsApi;
    },
    staleTime: Infinity,
  });
}

export const currenciesOf = (t: TrendsApi, pts: TrendPoint[] = t.points) =>
  Object.keys(pts.at(-1)?.by["currency"] ?? {}).filter((c) =>
    pts.some((p) => p.by["currency"]?.[c]?.churn_rate != null),
  );
/** Months to show: from the first full month unless the sparse history is asked for. */
export const visiblePoints = (t: TrendsApi, showSparse = false) =>
  showSparse ? t.points : t.points.filter((p) => !p.sparse);

/** Rows for the CSV export and the table: month, all customers, then each currency. */
export function trendRows(t: TrendsApi, pts: TrendPoint[] = t.points): (string | number)[][] {
  const ccy = currenciesOf(t, pts);
  const head: (string | number)[] = [
    "month",
    "partial_month",
    "sparse_history",
    "active_at_start",
    "crossed_into_dormancy",
    "churn_rate_pct",
    "returned",
    "dormant_at_month_end",
    "share_dormant_pct",
  ];
  for (const c of ccy) head.push(`${c}_active_at_start`, `${c}_crossed`, `${c}_churn_rate_pct`);
  const rate = (r: number | null) => (r == null ? "<10" : (r * 100).toFixed(1));
  return [
    head,
    ...pts.map((p) => {
      const row: (string | number)[] = [
        p.month,
        p.partial ? "yes" : "no",
        p.sparse ? "yes" : "no",
        shown(p.all.active_start),
        shown(p.all.newly_dormant),
        rate(p.all.churn_rate),
        shown(p.all.returned),
        shown(p.all.dormant),
        rate(p.all.share_dormant),
      ];
      for (const c of ccy) {
        const x = p.by["currency"]?.[c];
        row.push(shown(x?.active_start), shown(x?.newly_dormant), rate(x?.churn_rate ?? null));
      }
      return row;
    }),
  ];
}

/** Save the chart's SVG as a PNG (white background). */
export function downloadChartPng(host: HTMLElement | null, name: string) {
  const svg = host?.querySelector("svg.recharts-surface");
  if (!svg) return;
  const box = svg.getBoundingClientRect();
  const clone = svg.cloneNode(true) as SVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(box.width));
  clone.setAttribute("height", String(box.height));
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = box.width * 2;
    c.height = box.height * 2;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const a = document.createElement("a");
    a.href = c.toDataURL("image/png");
    a.download = name;
    a.click();
  };
  img.src =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(new XMLSerializer().serializeToString(clone));
}

export function TrendChart({
  t,
  pts,
  height = 280,
}: {
  t: TrendsApi;
  pts: TrendPoint[];
  height?: number;
}) {
  const ccy = currenciesOf(t, pts);
  const data = pts.map((p) => ({
    month: month(p.as_of),
    "All customers": p.all.churn_rate == null ? null : +(p.all.churn_rate * 100).toFixed(1),
    ...Object.fromEntries(
      ccy.map((c) => {
        const r = p.by["currency"]?.[c]?.churn_rate;
        return [c, r == null ? null : +(r * 100).toFixed(1)];
      }),
    ),
  }));
  return (
    <div style={{ height }} data-testid="dormancy-chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ left: 0, right: 16, top: 8 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="month"
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            interval="preserveStartEnd"
            minTickGap={24}
          />
          <YAxis
            unit="%"
            domain={[0, "auto"]}
            tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
            width={46}
          />
          <RTooltip formatter={(v: number) => `${v}% crossed into dormancy`} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line
            type="monotone"
            dataKey="All customers"
            stroke="var(--foreground)"
            strokeWidth={2.5}
            dot={false}
            isAnimationActive={false}
            connectNulls
          />
          {ccy.map((c, i) => (
            <Line
              key={c}
              type="monotone"
              dataKey={c}
              stroke={COLORS[i % COLORS.length]}
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** The latest complete month, and the change against three months earlier, in plain words. */
export function trendHeadline(pts: TrendPoint[]) {
  const full = pts.filter((p) => !p.partial);
  const last = full.at(-1);
  const before = full.length > 3 ? full.at(-4) : undefined;
  const d =
    last?.all.churn_rate != null && before?.all.churn_rate != null
      ? (last.all.churn_rate - before.all.churn_rate) * 100
      : null;
  return { last, before, d };
}

/** The card at the top of the Management tab. */
export function DormancyTrendCard() {
  const q = useTrends();
  const host = useRef<HTMLDivElement>(null);
  const [showSparse, setShowSparse] = useState(false);
  const [span, setSpan] = useState<7 | 12 | 0>(7); // months shown: the last 7 by default, 12, or everything
  if (q.isError)
    return (
      <Panel title="Churn into dormancy">
        <p className="text-[13px] text-muted-foreground">
          The dormancy trend is not available for this dataset yet.
        </p>
      </Panel>
    );
  if (!q.data) return null;
  const t = q.data;
  const allPts = visiblePoints(t, showSparse);
  const pts = span ? allPts.slice(-span) : allPts;
  const { last, before, d } = trendHeadline(allPts);
  const hasSparse = t.points.some((p) => p.sparse);
  return (
    <Panel
      title="Churn into dormancy, by month"
      sub={`${t.definition} Savings and some other account types use a longer threshold.`}
      right={
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Months shown"
            className="h-8 rounded-md border border-input bg-card px-2 text-[13px]"
            value={span}
            onChange={(e) => setSpan(Number(e.target.value) as 7 | 12 | 0)}
          >
            <option value={7}>Last 7 months</option>
            <option value={12}>Last 12 months</option>
            <option value={0}>All months</option>
          </select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadCsv("churn-into-dormancy.csv", trendRows(t, pts))}
          >
            <Download className="size-4" /> CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadChartPng(host.current, "churn-into-dormancy.png")}
          >
            <ImageIcon className="size-4" /> PNG
          </Button>
        </div>
      }
    >
      <div
        className="mb-3 flex flex-wrap items-end gap-x-8 gap-y-2"
        data-testid="dormancy-headline"
      >
        <div>
          <div className="eyebrow" title={t.headline}>
            Went dormant{last ? ` in ${month(last.as_of)}` : ""}
          </div>
          <div className="text-[28px] font-semibold tnum text-primary">
            {pct(last?.all.churn_rate)}
          </div>
          <div className="text-[12px] text-muted-foreground">
            of customers active at the start of the month ({shown(last?.all.newly_dormant)} of{" "}
            {shown(last?.all.active_start)})
          </div>
        </div>
        <div className="text-[13px]">
          <div className="eyebrow">Against 3 months earlier</div>
          {d == null
            ? "—"
            : `${d >= 0 ? "+" : ""}${d.toFixed(1)} points (${pct(before?.all.churn_rate)} → ${pct(last?.all.churn_rate)})`}
        </div>
        <div className="text-[13px]">
          <div className="eyebrow" title={t.secondary}>
            Dormant now
          </div>
          <span className="tnum">{pct(last?.all.share_dormant)} of all customers</span>
        </div>
      </div>
      <div ref={host}>
        <TrendChart t={t} pts={pts} />
      </div>
      <p className="mt-2 text-[12px] text-muted-foreground">
        Each line shows the share of customers active at the start of a month who reached their
        dormancy threshold during it. Counts are rounded to the nearest 5 and groups under 10
        customers are not shown.
        {hasSparse && (
          <>
            {" "}
            {t.coverage_note}{" "}
            <button type="button" className="underline" onClick={() => setShowSparse(!showSparse)}>
              {showSparse ? "Hide the early months" : "Show the early months"}
            </button>
          </>
        )}
      </p>
    </Panel>
  );
}
