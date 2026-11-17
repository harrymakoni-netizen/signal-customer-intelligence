// J4 · Threshold sandbox (supervisors): try thresholds, compare action counts and historical inactivity rates,
// and propose a change that ANOTHER supervisor must approve (four-eyes). The live configuration never changes here.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send, useMe } from "@/lib/signal/api-client";
import { fmt } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { Panel } from "./bits";

const FIELDS: { key: string; label: string; live: number; step: number }[] = [
  { key: "help_gap_excess_min", label: "Help: gap excess at least", live: 2, step: 0.5 },
  {
    key: "early_warning.min_overdue_ratio",
    label: "Early warning: overdue ratio at least",
    live: 2,
    step: 0.5,
  },
  {
    key: "early_warning.max_recency",
    label: "Early warning: silent at most (days)",
    live: 30,
    step: 1,
  },
  { key: "sell_max_products", label: "Sell: products held at most", live: 2, step: 1 },
  {
    key: "investigate_recent_days",
    label: "Investigate: activity within (days)",
    live: 30,
    step: 1,
  },
  {
    key: "risk_band_edges.Normal",
    label: "Risk band edge: Normal up to (days)",
    live: 14,
    step: 1,
  },
  { key: "risk_band_edges.Watch", label: "Risk band edge: Watch up to (days)", live: 30, step: 1 },
  {
    key: "risk_band_edges.Elevated",
    label: "Risk band edge: Elevated up to (days)",
    live: 60,
    step: 1,
  },
];
const ACTIONS = ["Help", "Service first", "Sell", "Investigate", "Wait"];
interface Summary {
  actions: Record<string, number>;
  inactive_rate: Record<string, number | null>;
  early_warning: { flagged: number; precision: number | null };
}
interface Result {
  live: Summary;
  sandbox: Summary;
  moved: { from: string; to: string; n: number }[];
  note: string;
}
interface Proposal {
  id: string;
  overrides: Record<string, number>;
  reason: string;
  proposed_by: string;
  proposed_name: string;
  proposed_at: string;
  status: string;
  reviewed_name?: string;
  review_reason?: string;
  engine_version: string;
}
const pct = (x: number | null | undefined) =>
  x === null || x === undefined ? "—" : `${(x * 100).toFixed(1)}%`;

export function SandboxView() {
  const { s } = useSignal();
  const me = useMe().data;
  const qc = useQueryClient();
  const [vals, setVals] = useState<Record<string, number>>(
    Object.fromEntries(FIELDS.map((f) => [f.key, f.live])),
  );
  const [res, setRes] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [rev, setRev] = useState<Record<string, string>>({});
  const base = `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}`;
  const props = useQuery({
    queryKey: ["config-proposals", s.dataset, s.asOf],
    queryFn: async () =>
      (
        (await (
          await fetch(`${base}/config-proposals`, { credentials: "same-origin" })
        ).json()) as { proposals: Proposal[] }
      ).proposals,
  });
  const changed = Object.fromEntries(
    FIELDS.filter((f) => vals[f.key] !== f.live).map((f) => [f.key, vals[f.key]!]),
  );
  const runIt = async () => {
    setBusy(true);
    try {
      setRes(await send<Result>(`${base}/sandbox`, { overrides: changed }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const propose = async () => {
    try {
      await send(`${base}/config-proposals`, {
        overrides: changed,
        reason: reason.trim(),
        result: res,
      });
      toast.success("Proposal recorded. Another supervisor must approve it (four-eyes).");
      setReason("");
      void qc.invalidateQueries({ queryKey: ["config-proposals"] });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const review = async (id: string, decision: "approve" | "reject") => {
    try {
      await send(`/api/v1/config-proposals/${id}/review`, {
        decision,
        reason: (rev[id] ?? "").trim(),
      });
      toast.success(
        decision === "approve" ? "Approved: applied at the next engine rebuild." : "Rejected.",
      );
      void qc.invalidateQueries({ queryKey: ["config-proposals"] });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <div className="space-y-4" data-testid="sandbox">
      <Panel
        title="Threshold sandbox"
        sub="Re-runs the engine's rules at this scoring date with your thresholds. Nothing here changes the live configuration."
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {FIELDS.map((f) => (
            <label key={f.key} className="flex flex-col gap-1 text-[13px]">
              <span className="text-muted-foreground">
                {f.label} <span className="text-[11px]">(live {f.live})</span>
              </span>
              <input
                type="number"
                step={f.step}
                aria-label={f.label}
                value={vals[f.key]}
                onChange={(e) => setVals({ ...vals, [f.key]: Number(e.target.value) })}
                className="h-8 w-28 rounded-md border border-input bg-card px-2 tnum"
              />
            </label>
          ))}
        </div>
        <Button
          className="mt-4"
          disabled={busy || Object.keys(changed).length === 0}
          onClick={() => void runIt()}
        >
          {busy ? "Running the engine…" : "Run sandbox"}
        </Button>
        {res && (
          <div className="mt-4 space-y-3" data-testid="sandbox-result">
            <table className="w-full text-[13px] tnum">
              <thead>
                <tr className="border-b border-border text-left">
                  {[
                    "Action",
                    "Live",
                    "Sandbox",
                    "Change",
                    "Inactive (live)",
                    "Inactive (sandbox)",
                  ].map((h) => (
                    <th key={h} className="eyebrow py-1.5 pr-3">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ACTIONS.map((a) => (
                  <tr key={a} className="border-b border-border/70 last:border-0">
                    <td className="py-1.5 pr-3 font-medium">{a}</td>
                    <td className="py-1.5 pr-3">{fmt(res.live.actions[a] ?? 0)}</td>
                    <td className="py-1.5 pr-3">{fmt(res.sandbox.actions[a] ?? 0)}</td>
                    <td className="py-1.5 pr-3">
                      {fmt((res.sandbox.actions[a] ?? 0) - (res.live.actions[a] ?? 0))}
                    </td>
                    <td className="py-1.5 pr-3">{pct(res.live.inactive_rate[a])}</td>
                    <td className="py-1.5 pr-3">{pct(res.sandbox.inactive_rate[a])}</td>
                  </tr>
                ))}
                <tr>
                  <td className="py-1.5 pr-3 font-medium">Early-warning flags</td>
                  <td className="py-1.5 pr-3">{fmt(res.live.early_warning.flagged)}</td>
                  <td className="py-1.5 pr-3">{fmt(res.sandbox.early_warning.flagged)}</td>
                  <td className="py-1.5 pr-3">
                    {fmt(res.sandbox.early_warning.flagged - res.live.early_warning.flagged)}
                  </td>
                  <td className="py-1.5 pr-3">{pct(res.live.early_warning.precision)}</td>
                  <td className="py-1.5 pr-3">{pct(res.sandbox.early_warning.precision)}</td>
                </tr>
              </tbody>
            </table>
            <p className="text-[12px] text-muted-foreground">
              {res.moved.map((m) => `${fmt(m.n)} ${m.from} → ${m.to}`).join(" · ") ||
                "No customer changes action."}{" "}
              {res.note}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label="Reason for the proposed change"
                placeholder="Reason for the change (required)"
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
                className="h-8 w-96 max-w-full rounded-md border border-input bg-card px-2 text-[13px]"
              />
              <Button variant="outline" disabled={!reason.trim()} onClick={() => void propose()}>
                Propose config change
              </Button>
            </div>
          </div>
        )}
      </Panel>
      <Panel
        title="Config change proposals"
        sub="Four-eyes: the proposer cannot approve. An approved change is recorded with the engine version and applied at the next engine rebuild."
      >
        {(props.data ?? []).length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No proposals for this dataset.</p>
        ) : (
          <ul className="space-y-2 text-[13px]" data-testid="proposals">
            {props.data!.map((p) => (
              <li key={p.id} className="rounded-md bg-muted px-3 py-2">
                <b>{p.id}</b> ·{" "}
                {Object.entries(p.overrides)
                  .map(([k, v]) => `${k} = ${v}`)
                  .join(", ")}{" "}
                · by {p.proposed_name} · <span className="font-medium">{p.status}</span>
                {p.reviewed_name && ` by ${p.reviewed_name}`} · engine v{p.engine_version}
                <div className="text-muted-foreground">Reason: {p.reason}</div>
                {p.review_reason && (
                  <div className="text-muted-foreground">Review: {p.review_reason}</div>
                )}
                {p.status === "pending" &&
                  (p.proposed_by === me?.user.id ? (
                    <div className="text-[12px] text-muted-foreground">
                      Your proposal: another supervisor must review it.
                    </div>
                  ) : (
                    <div className="mt-1 flex flex-wrap gap-2">
                      <input
                        aria-label={`Review reason for ${p.id}`}
                        placeholder="Review reason (required)"
                        value={rev[p.id] ?? ""}
                        onChange={(e) => setRev({ ...rev, [p.id]: e.target.value })}
                        className="h-7 w-72 rounded-md border border-input bg-card px-2"
                      />
                      <Button
                        size="sm"
                        disabled={!(rev[p.id] ?? "").trim()}
                        onClick={() => void review(p.id, "approve")}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!(rev[p.id] ?? "").trim()}
                        onClick={() => void review(p.id, "reject")}
                      >
                        Reject
                      </Button>
                    </div>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
