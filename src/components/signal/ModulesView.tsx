// Stage I · data-ready modules: what is ON for the selected dataset and why, and the win-back track.
import { useQuery } from "@tanstack/react-query";
import { Check, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { fmt } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { Panel } from "./bits";

interface ModulesApi {
  modules: {
    id: string;
    title: string;
    enabled: boolean;
    requirement: string;
    detail: string;
    adds: string;
  }[];
  winback: {
    silent: number;
    mode: string;
    note?: string;
    ordering?: string;
    validation: { date: string; pr_auc: number; prevalence: number; note: string } | null;
    rows: {
      pid: string;
      days_silent: number;
      prior_usd_90: number;
      regularity: number | null;
      score?: number;
    }[];
  };
  label: string | null;
  evidence_customers: number;
}

function useModules() {
  const { s } = useSignal();
  return useQuery({
    queryKey: ["modules", s.dataset, s.asOf],
    queryFn: async () => {
      const r = await fetch(
        `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/modules`,
        { credentials: "same-origin" },
      );
      return r.ok ? ((await r.json()) as ModulesApi) : null;
    },
  });
}

export function ModulesPanel() {
  const { data } = useModules();
  if (!data) return null;
  return (
    <Panel
      title="Modules"
      sub="Future-research modules, built and switched on by data: each needs its fields and enough data. None claims a prediction the data cannot support."
    >
      {data.label && (
        <p
          className="mb-3 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-[13px] font-medium"
          data-testid="modules-label"
        >
          {data.label}
        </p>
      )}
      <ul className="space-y-2.5 text-[13px]" data-testid="modules">
        {data.modules.map((m) => (
          <li key={m.id} className="flex items-start gap-2">
            {m.enabled ? (
              <Check className="mt-0.5 size-4 shrink-0 text-success" aria-label="on" />
            ) : (
              <X className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label="off" />
            )}
            <span>
              <b className="font-medium">{m.title}</b> · {m.enabled ? "ON" : "OFF"}: {m.detail}
              <span className="block text-muted-foreground">
                {m.enabled ? m.adds : `Available when your data includes ${m.requirement}.`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Date of the last activity: the scoring date minus the days silent (display only). */
function lastActive(asOf: string, daysSilent: number) {
  const d = new Date(`${asOf}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - daysSilent);
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
/** Plain words for the engine's regularity figure (spread of gaps ÷ usual gap); the number is in the tooltip. */
function patternLabel(regularity: number | null) {
  if (regularity === null || regularity === undefined) return "Too few events to tell";
  if (regularity <= 0.1) return "Very regular";
  if (regularity <= 0.5) return "Regular";
  if (regularity <= 1) return "Somewhat irregular";
  return "Irregular";
}

export function WinbackView() {
  const { s, open } = useSignal();
  const { data } = useModules();
  if (!data) return <p className="text-[14px] text-muted-foreground">Loading…</p>;
  const w = data.winback;
  return (
    <Panel
      title={`Win-back track · ${fmt(w.silent)} customers silent 90+ days`}
      sub="A separate track for the reactivation group; never mixed into the eligible worklist or its counts. 'Win-back review' is experimental."
    >
      {data.label && (
        <p className="mb-3 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-[13px] font-medium">
          {data.label}
        </p>
      )}
      <p className="mb-3 text-[13px]" data-testid="winback-note">
        Mode: <b>{w.mode}</b>. {w.note ?? ""} {w.ordering ? `Ordered by ${w.ordering}.` : ""}
        {w.validation &&
          ` Validated on ${w.validation.date}: PR-AUC ${w.validation.pr_auc.toFixed(3)} (return rate ${(w.validation.prevalence * 100).toFixed(0)}%). ${w.validation.note}`}
      </p>
      {w.rows.length ? (
        <table className="w-full text-[13px] tnum" data-testid="winback-table">
          <thead>
            <tr className="border-b border-border text-left">
              {[
                "#",
                "Customer",
                "Last active",
                "Days silent",
                "Activity before going quiet (90 days, USD)",
                "Usual pattern",
                ...(w.mode === "predictive" ? ["Score"] : []),
              ].map((h) => (
                <th key={h} className="eyebrow py-1.5 pr-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {w.rows.slice(0, 50).map((r, i) => (
              <tr key={r.pid} className="border-b border-border/70 last:border-0">
                <td className="py-1.5 pr-3 text-muted-foreground">{i + 1}</td>
                <td className="py-1.5 pr-3">
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0"
                    onClick={() => open(r.pid)}
                  >
                    {r.pid}
                  </Button>
                </td>
                <td className="py-1.5 pr-3">{lastActive(s.asOf, r.days_silent)}</td>
                <td className="py-1.5 pr-3">{fmt(r.days_silent)}</td>
                <td className="py-1.5 pr-3">US${fmt(Math.round(r.prior_usd_90))}</td>
                <td
                  className="py-1.5 pr-3"
                  title={
                    r.regularity === null
                      ? undefined
                      : `Gap spread ÷ usual gap = ${r.regularity} (0 = like clockwork)`
                  }
                >
                  {patternLabel(r.regularity)}
                </td>
                {w.mode === "predictive" && <td className="py-1.5 pr-3">{r.score?.toFixed(3)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-[13px] text-muted-foreground">No silent customers at this date.</p>
      )}
    </Panel>
  );
}
