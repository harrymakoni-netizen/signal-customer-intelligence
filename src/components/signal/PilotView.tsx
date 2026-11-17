// J2 · Built-in pilot (randomised holdout). Supervisors start/stop a pilot and run the historical replay; every
// data role sees the dashboard. Measures come only from recorded staff decisions and, later, real outcomes.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send, useMe } from "@/lib/signal/api-client";
import { fmt, fmtIso } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { Panel } from "./bits";

interface Measures {
  decisions: number;
  unsuitable_contact_rate: number | null;
  unsuitable_definition: string;
  sell_take_up: { proposed: number; approved: number } | null;
  staff_minutes_per_decision_median: number | null;
  retained_activity_90d: null;
  retained_note: string;
}
interface Pilot {
  id: string;
  as_of: string;
  actions: string[];
  holdout_share: number;
  seed: string;
  started_name: string;
  started_at: string;
  status: string;
  assigned: { treatment: number; holdout: number };
  measures: Measures;
}
interface Replay {
  label: string;
  assigned_at: string;
  seed: string;
  treatment: { n: number; k: number };
  holdout: { n: number; k: number };
  retained_activity_90d: {
    treatment: number;
    holdout: number;
    difference: number;
    ci95: [number, number];
  } | null;
  interpretation: string;
}
const ACTIONS = ["Help", "Service first", "Sell", "Investigate"];
const pct = (x: number | null | undefined, d = 1) => (x == null ? "—" : `${(x * 100).toFixed(d)}%`);

export function PilotView() {
  const { s } = useSignal();
  const role = useMe().data?.user.role;
  const qc = useQueryClient();
  const base = `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/pilot`;
  const { data } = useQuery({
    queryKey: ["pilots", s.dataset, s.asOf],
    queryFn: async () =>
      ((await (await fetch(base, { credentials: "same-origin" })).json()) as { pilots: Pilot[] })
        .pilots,
  });
  const [acts, setActs] = useState<string[]>(["Help", "Service first", "Sell", "Investigate"]);
  const [share, setShare] = useState(20);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [busy, setBusy] = useState(false);
  const active = data?.find((p) => p.status === "active");
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["pilots"] });
    void qc.invalidateQueries({ queryKey: ["worklist"] });
    void qc.invalidateQueries({ queryKey: ["plan"] });
  };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4" data-testid="pilot">
      <Panel
        title="Pilot (randomised holdout)"
        sub="A share of in-scope customers is randomly held out: hidden from the worklist and the plan, they get normal service. The assignment is seeded, recorded and audited, so it can be reproduced."
      >
        {active ? (
          <div className="space-y-3 text-[13px]" data-testid="pilot-active">
            <p>
              <b>{active.id}</b> active since {fmtIso(active.started_at.slice(0, 10))} by{" "}
              {active.started_name} · scoring date {fmtIso(active.as_of)} · actions{" "}
              {active.actions.join(", ")} · holdout {pct(active.holdout_share, 0)} · seed{" "}
              <code>{active.seed}</code>
            </p>
            <p>
              Treatment {fmt(active.assigned.treatment)} customers · holdout{" "}
              {fmt(active.assigned.holdout)} customers (hidden from the worklist and the plan).
            </p>
            <table className="w-full max-w-2xl text-[13px] tnum">
              <tbody>
                {(
                  [
                    ["Decisions on treatment customers", fmt(active.measures.decisions)],
                    [
                      "Unsuitable-contact rate",
                      `${pct(active.measures.unsuitable_contact_rate)} (${active.measures.unsuitable_definition})`,
                    ],
                    [
                      "Sell take-up (approved / proposed)",
                      active.measures.sell_take_up
                        ? `${active.measures.sell_take_up.approved} / ${active.measures.sell_take_up.proposed}`
                        : "—",
                    ],
                    [
                      "Staff time per decision (median minutes)",
                      active.measures.staff_minutes_per_decision_median ?? "—",
                    ],
                    ["Retained activity at 90 days", active.measures.retained_note],
                  ] as const
                ).map(([k, v]) => (
                  <tr key={k} className="border-b border-border/70 last:border-0">
                    <td className="py-1.5 pr-3 text-muted-foreground">{k}</td>
                    <td className="py-1.5">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {role === "supervisor" && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void act(() => send(`${base}/stop`), "Pilot stopped (audited).")}
              >
                Stop pilot
              </Button>
            )}
          </div>
        ) : role === "supervisor" ? (
          <div className="flex flex-wrap items-end gap-4 text-[13px]">
            <fieldset>
              <legend className="eyebrow mb-1">Actions in scope</legend>
              {ACTIONS.map((a) => (
                <label key={a} className="mr-3 inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={acts.includes(a)}
                    onChange={(e) =>
                      setActs(e.target.checked ? [...acts, a] : acts.filter((x) => x !== a))
                    }
                  />
                  {a}
                </label>
              ))}
            </fieldset>
            <label className="flex flex-col gap-1">
              <span className="eyebrow">Holdout share (%)</span>
              <input
                type="number"
                min={5}
                max={50}
                value={share}
                aria-label="Holdout share"
                onChange={(e) => setShare(Number(e.target.value))}
                className="h-8 w-20 rounded-md border border-input bg-card px-2"
              />
            </label>
            <Button
              disabled={busy || acts.length === 0}
              onClick={() =>
                void act(
                  () => send(base, { actions: acts, holdout_share: share / 100 }),
                  "Pilot started (assignment recorded and audited).",
                )
              }
            >
              Start pilot
            </Button>
          </div>
        ) : (
          <p className="text-[13px] text-muted-foreground">
            No active pilot for this scoring date. Supervisors can start one.
          </p>
        )}
      </Panel>
      {role === "supervisor" && (
        <Panel
          title="Historical replay"
          sub="Assigns at the train date with the settings above and reads the 90-day activity recorded in the extract."
        >
          <p
            className="mb-3 rounded-md border border-warning bg-warning-soft px-3 py-2 text-[13px] font-medium text-warning"
            data-testid="replay-label"
          >
            Mechanics demonstration: no intervention took place, so no uplift is expected.
          </p>
          <Button
            variant="outline"
            disabled={busy || acts.length === 0}
            onClick={() => {
              setBusy(true);
              send<Replay>(`${base}/replay`, { actions: acts, holdout_share: share / 100 })
                .then(setReplay)
                .catch((e) => toast.error((e as Error).message))
                .finally(() => setBusy(false));
            }}
          >
            Run historical replay
          </Button>
          {replay && (
            <div className="mt-3 text-[13px] tnum" data-testid="replay-result">
              <p>
                Assigned at {fmtIso(replay.assigned_at)} (seed <code>{replay.seed}</code>):
                treatment {fmt(replay.treatment.n)}, holdout {fmt(replay.holdout.n)}.
              </p>
              {replay.retained_activity_90d && (
                <p>
                  Retained activity at 90 days: treatment{" "}
                  {pct(replay.retained_activity_90d.treatment)} vs holdout{" "}
                  {pct(replay.retained_activity_90d.holdout)}; difference{" "}
                  {(replay.retained_activity_90d.difference * 100).toFixed(1)} pts, 95% CI [
                  {(replay.retained_activity_90d.ci95[0] * 100).toFixed(1)},{" "}
                  {(replay.retained_activity_90d.ci95[1] * 100).toFixed(1)}] pts.
                </p>
              )}
              <p className="mt-1 text-muted-foreground">{replay.interpretation}</p>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
