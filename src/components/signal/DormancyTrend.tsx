// Monthly dormancy trend: BancABC's definition, an all-customers line plus one line per currency, a table and exports.
// Every figure is an engine aggregate (outputs/engine/<dataset>/trends.json) via API v1: counts rounded to the nearest 5,
// cells under 10 customers shown as "<10", a rate only when its base and dormant counts are both at least 10.
import { useQuery } from "@tanstack/react-query";
import { Download, Image as ImageIcon } from "lucide-react";
import { useRef } from "react";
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
  base: TrendCell;
  dormant: TrendCell;
  newly_dormant: TrendCell;
  returned: TrendCell;
  dormancy_rate: number | null;
}
export interface TrendsApi {
  definition: string;
  attributes_note: string;
  dimensions: string[];
  points: {
    as_of: string;
    partial: boolean;
    all: TrendCounts;
    by: Record<string, Record<string, TrendCounts>>;
  }[];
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

export const currenciesOf = (t: TrendsApi) =>
  Object.keys(t.points.at(-1)?.by["currency"] ?? {}).filter((c) =>
    t.points.some((p) => p.by["currency"]?.[c]?.dormancy_rate != null),
  );

/** Rows for the CSV export and the table: month-end, all customers, then each currency. */
export function trendRows(t: TrendsApi): (string | number)[][] {
  const ccy = currenciesOf(t);
  const head: (string | number)[] = [
    "month_end",
    "partial_month",
    "customers_in_base",
    "dormant",
    "dormancy_rate_pct",
    "newly_dormant",
    "returned",
  ];
  for (const c of ccy) head.push(`${c}_base`, `${c}_dormant`, `${c}_dormancy_rate_pct`);
  const rate = (r: number | null) => (r == null ? "<10" : (r * 100).toFixed(1));
  return [
    head,
    ...t.points.map((p) => {
      const row: (string | number)[] = [
        p.as_of,
        p.partial ? "yes" : "no",
        shown(p.all.base),
        shown(p.all.dormant),
        rate(p.all.dormancy_rate),
        shown(p.all.newly_dormant),
        shown(p.all.returned),
      ];
      for (const c of ccy) {
        const x = p.by["currency"]?.[c];
        row.push(shown(x?.base), shown(x?.dormant), rate(x?.dormancy_rate ?? null));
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

export function TrendChart({ t, height = 280 }: { t: TrendsApi; height?: number }) {
  const ccy = currenciesOf(t);
  const data = t.points.map((p) => ({
    month: month(p.as_of),
    "All customers": p.all.dormancy_rate == null ? null : +(p.all.dormancy_rate * 100).toFixed(1),
    ...Object.fromEntries(
      ccy.map((c) => {
        const r = p.by["currency"]?.[c]?.dormancy_rate;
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
          <RTooltip formatter={(v: number) => `${v}%`} />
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

/** Latest month, and the change against three months earlier, in plain words. */
export function trendHeadline(t: TrendsApi) {
  const last = t.points.at(-1);
  const before = t.points.length > 3 ? t.points.at(-4) : undefined;
  const d =
    last?.all.dormancy_rate != null && before?.all.dormancy_rate != null
      ? (last.all.dormancy_rate - before.all.dormancy_rate) * 100
      : null;
  return { last, before, d };
}

/** The card at the top of the Management tab. */
export function DormancyTrendCard() {
  const q = useTrends();
  const host = useRef<HTMLDivElement>(null);
  if (q.isError)
    return (
      <Panel title="Dormancy trend">
        <p className="text-[13px] text-muted-foreground">
          The dormancy trend is not available for this dataset (run the engine build).
        </p>
      </Panel>
    );
  if (!q.data) return null;
  const t = q.data;
  const { last, before, d } = trendHeadline(t);
  return (
    <Panel
      title="Dormancy trend"
      sub={t.definition}
      right={
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadCsv("dormancy-trend.csv", trendRows(t))}
          >
            <Download className="size-4" /> CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadChartPng(host.current, "dormancy-trend.png")}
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
          <div className="eyebrow">
            Dormant now{last ? ` (${month(last.as_of)}${last.partial ? ", to date" : ""})` : ""}
          </div>
          <div className="text-[28px] font-semibold tnum text-primary">
            {pct(last?.all.dormancy_rate)}
          </div>
        </div>
        <div className="text-[13px]">
          <div className="eyebrow">Against 3 months earlier</div>
          {d == null
            ? "—"
            : `${d >= 0 ? "+" : ""}${d.toFixed(1)} points (${pct(before?.all.dormancy_rate)} → ${pct(last?.all.dormancy_rate)})`}
        </div>
        <div className="text-[13px]">
          <div className="eyebrow">Newly dormant / returned this month</div>
          <span className="tnum">
            {shown(last?.all.newly_dormant)} / {shown(last?.all.returned)}
          </span>
        </div>
      </div>
      <div ref={host}>
        <TrendChart t={t} />
      </div>
      <p className="mt-2 text-[12px] text-muted-foreground">
        Base: customers with any customer-initiated transaction in the 365 days to each month-end.
        Counts are rounded to the nearest 5 and cells under 10 customers are not shown. Each
        customer is placed in their main currency of the year to that date.
      </p>
    </Panel>
  );
}
