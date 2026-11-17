// J1 · This week's plan: the engine's ordered worklist filled into each branch's weekly review capacity.
// Supervisors edit capacities (audited, server-side role check). The plan never changes an action.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send, useMe } from "@/lib/signal/api-client";
import { fmt, type ActionKind } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { ActionTag, Panel } from "./bits";
import { EarlyWarningBadge } from "./ActionsView";

interface PlanRow {
  pid: string;
  action: string;
  rank_usd: number;
  risk_band: string;
  early_warning: boolean;
  reason: string;
}
interface PlanApi {
  actions: string[];
  default_capacity_per_branch: number;
  totals: {
    capacity: number;
    planned: number;
    below_line: number;
    help_uncovered: number;
    in_scope: number;
  };
  branches: {
    branch: string;
    capacity: number;
    planned: PlanRow[];
    below_line: Record<string, number>;
    help_uncovered: number;
  }[];
  historical_precision: { k: number; precision: number; note: string } | null;
  note: string;
}

function CapacityEditor({
  branch,
  capacity,
  dataset,
}: {
  branch: string;
  capacity: number;
  dataset: string;
}) {
  const [v, setV] = useState(String(capacity));
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () =>
      send(`/api/v1/${encodeURIComponent(dataset)}/plan/capacity`, { branch, capacity: Number(v) }),
    onSuccess: () => {
      toast.success(`Capacity for ${branch} set to ${v} (audited).`);
      void qc.invalidateQueries({ queryKey: ["plan"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <span className="inline-flex items-center gap-1.5">
      <input
        aria-label={`Weekly capacity for ${branch}`}
        type="number"
        min={0}
        max={1000}
        value={v}
        onChange={(e) => setV(e.target.value)}
        className="h-7 w-20 rounded-md border border-input bg-card px-2 text-[13px] tnum"
      />
      <Button
        size="sm"
        variant="outline"
        className="h-7"
        disabled={m.isPending || Number(v) === capacity}
        onClick={() => m.mutate()}
      >
        Save
      </Button>
    </span>
  );
}

export function WeeklyPlan() {
  const { s, open } = useSignal();
  const role = useMe().data?.user.role;
  const [openBranch, setOpenBranch] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: ["plan", s.dataset, s.asOf],
    queryFn: async () => {
      const r = await fetch(
        `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/plan`,
        { credentials: "same-origin" },
      );
      if (!r.ok) throw new Error(`plan: ${r.status}`);
      return (await r.json()) as PlanApi;
    },
  });
  if (!data) return <p className="text-[14px] text-muted-foreground">Loading…</p>;
  const t = data.totals;
  return (
    <div className="space-y-4" data-testid="weekly-plan">
      <Panel
        title="This week's plan"
        sub={`${data.note} In scope: ${data.actions.join(", ")}. Default capacity ${data.default_capacity_per_branch} reviews per branch per week${role === "supervisor" ? "; you can change it per branch (audited)" : " (supervisors can change it)"}.`}
      >
        <div className="grid grid-cols-2 gap-4 text-[14px] md:grid-cols-5">
          {(
            [
              ["Weekly capacity", fmt(t.capacity)],
              ["Planned this week", fmt(t.planned)],
              ["Below the capacity line", fmt(t.below_line)],
              ["Help cases not covered", fmt(t.help_uncovered)],
              [
                "Historical precision at capacity",
                data.historical_precision
                  ? `${(data.historical_precision.precision * 100).toFixed(0)}% (top ${fmt(data.historical_precision.k)})`
                  : "not available",
              ],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <div className="eyebrow">{k}</div>
              <div
                className="text-[20px] font-semibold tnum"
                data-testid={`plan-${k.split(" ")[0]!.toLowerCase()}`}
              >
                {v}
              </div>
            </div>
          ))}
        </div>
        {data.historical_precision && (
          <p className="mt-2 text-[12px] text-muted-foreground">{data.historical_precision.note}</p>
        )}
      </Panel>
      <Panel
        title="By branch"
        sub="Customers in worklist order within each branch's capacity. Open a branch to see its list."
      >
        <table className="w-full text-[13px] tnum">
          <thead>
            <tr className="border-b border-border text-left">
              {["Branch", "Capacity", "Planned", "Below the line", "Help not covered", ""].map(
                (h) => (
                  <th key={h} className="eyebrow py-2 pr-3">
                    {h}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {data.branches.map((b) => {
              const below = Object.values(b.below_line).reduce((x, y) => x + y, 0);
              return (
                <Fragment key={b.branch}>
                  <tr className="border-b border-border/70">
                    <td className="py-2 pr-3 font-medium">{b.branch}</td>
                    <td className="py-2 pr-3">
                      {role === "supervisor" ? (
                        <CapacityEditor
                          branch={b.branch}
                          capacity={b.capacity}
                          dataset={s.dataset}
                        />
                      ) : (
                        fmt(b.capacity)
                      )}
                    </td>
                    <td className="py-2 pr-3">{fmt(b.planned.length)}</td>
                    <td
                      className="py-2 pr-3"
                      title={Object.entries(b.below_line)
                        .map(([a, n]) => `${a}: ${n}`)
                        .join(", ")}
                    >
                      {fmt(below)}
                    </td>
                    <td className="py-2 pr-3">{fmt(b.help_uncovered)}</td>
                    <td className="py-2 text-right">
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto p-0"
                        onClick={() => setOpenBranch(openBranch === b.branch ? null : b.branch)}
                      >
                        {openBranch === b.branch ? "Hide list" : "Show list"}
                      </Button>
                    </td>
                  </tr>
                  {openBranch === b.branch && (
                    <tr key={`${b.branch}-list`}>
                      <td colSpan={6} className="bg-muted/40 px-3 py-2">
                        <ol className="space-y-1">
                          {b.planned.map((r, i) => (
                            <li key={r.pid} className="flex flex-wrap items-center gap-3">
                              <span className="w-6 text-right text-muted-foreground">{i + 1}.</span>
                              <Button
                                variant="link"
                                size="sm"
                                className="h-auto p-0 font-semibold"
                                onClick={() => open(r.pid)}
                              >
                                {r.pid}
                              </Button>
                              <ActionTag a={r.action as ActionKind} />
                              {r.early_warning && <EarlyWarningBadge />}
                              <span className="text-muted-foreground">{r.reason}</span>
                            </li>
                          ))}
                        </ol>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
