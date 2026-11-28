// J5 · Monitoring: drift between consecutive scoring dates (engine drift.json via API v1).
const MEASURE: Record<string, string> = {
  recency: "Days silent",
  med_gap: "Usual gap",
  overdue_ratio: "Overdue ratio",
  usd_value_90: "90-day activity (US$)",
};
import { useQuery } from "@tanstack/react-query";

import { fmt, fmtIso } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { Panel } from "./bits";

interface Pair {
  from: string;
  to: string;
  eligible: { from: number; to: number };
  features: {
    feature: string;
    psi: number | null;
    flag: string;
    median_from?: number | null;
    median_to?: number | null;
  }[];
  action_mix: { action: string; from: number; to: number; share_change: number }[];
  capability_changes: { capability: string; from: boolean; to: boolean | null }[];
  material: boolean;
}

export function MonitoringPanel() {
  const { s } = useSignal();
  const { data } = useQuery({
    queryKey: ["drift", s.dataset, s.asOf],
    queryFn: async () => {
      const r = await fetch(
        `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/drift`,
        { credentials: "same-origin" },
      );
      if (!r.ok) return null;
      return (await r.json()) as { pairs: Pair[]; note: string; threshold: number };
    },
  });
  if (!data) return null;
  return (
    <Panel title="Monitoring: drift between scoring dates" sub={data.note}>
      <div className="space-y-5" data-testid="monitoring">
        {data.pairs.map((p) => (
          <div key={`${p.from}-${p.to}`}>
            <div className="mb-1.5 text-[13px] font-medium">
              {fmtIso(p.from)} → {fmtIso(p.to)} · eligible {fmt(p.eligible.from)} →{" "}
              {fmt(p.eligible.to)}
              {p.material && (
                <span className="ml-2 rounded bg-warning-soft px-1.5 py-0.5 text-[11px] text-warning">
                  review thresholds
                </span>
              )}
            </div>
            <table className="w-full text-[13px] tnum">
              <thead>
                <tr className="border-b border-border text-left">
                  {["Measure", "How much it moved", "Middle value", "Status"].map((h) => (
                    <th key={h} className="eyebrow py-1 pr-3">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {p.features.map((f) => (
                  <tr key={f.feature} className="border-b border-border/70 last:border-0">
                    <td className="py-1 pr-3">{MEASURE[f.feature] ?? f.feature}</td>
                    <td className="py-1 pr-3">{f.psi === null ? "n/a" : f.psi.toFixed(3)}</td>
                    <td className="py-1 pr-3">
                      {f.median_from ?? "—"} → {f.median_to ?? "—"}
                    </td>
                    <td
                      className={cn(
                        "py-1 pr-3",
                        f.flag.startsWith("material") && "font-medium text-warning",
                      )}
                    >
                      {f.flag}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[12px] text-muted-foreground">
              Action mix:{" "}
              {p.action_mix
                .map(
                  (m) =>
                    `${m.action} ${fmt(m.from)} → ${fmt(m.to)} (${m.share_change >= 0 ? "+" : ""}${(m.share_change * 100).toFixed(1)} pts)`,
                )
                .join(" · ")}
              . Capability changes:{" "}
              {p.capability_changes.length
                ? p.capability_changes
                    .map((c) => `${c.capability} ${c.from ? "on" : "off"} → ${c.to ? "on" : "off"}`)
                    .join(", ")
                : "none"}
              .
            </p>
          </div>
        ))}
      </div>
    </Panel>
  );
}
