// J6 · Consistency review (Management tab): action rates by group vs overall; >2x differences in Help or Sell
// are marked "review" — a prompt, not a verdict. Small cells suppressed by the engine.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useSignal } from "@/lib/signal/store";
import { Panel } from "./bits";

interface Rate {
  rate: number | null;
  suppressed: boolean;
  ratio_to_overall?: number | null;
}
interface Api {
  overall: Record<string, number | null>;
  reviewed_actions: string[];
  factor: number;
  by: Record<
    string,
    {
      available: boolean;
      detail?: string;
      rows?: { group: string; rates: Record<string, Rate>; review: string[] }[];
    }
  >;
  statement: string;
  privacy: string;
}
const pct = (r: Rate | undefined) =>
  !r ? "—" : r.suppressed ? "<10" : `${((r.rate ?? 0) * 100).toFixed(1)}%`;

export function ConsistencyPanel() {
  const { s } = useSignal();
  const [dim, setDim] = useState("segment");
  const { data } = useQuery({
    queryKey: ["consistency", s.dataset, s.asOf],
    queryFn: async () => {
      const r = await fetch(
        `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/consistency`,
        { credentials: "same-origin" },
      );
      return r.ok ? ((await r.json()) as Api) : null;
    },
  });
  if (!data) return null;
  const t = data.by[dim];
  const acts = ["Help", "Service first", "Sell", "Investigate", "Wait"];
  return (
    <Panel
      title="Consistency review"
      sub={`Action rates by group compared with the overall rate. Groups whose ${data.reviewed_actions.join(" or ")} rate differs by more than ${data.factor}x are marked for review. ${data.privacy}.`}
      right={
        <select
          aria-label="Consistency grouping"
          className="h-8 rounded-md border border-input bg-card px-2 text-[13px]"
          value={dim}
          onChange={(e) => setDim(e.target.value)}
        >
          {Object.keys(data.by).map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      }
    >
      <p
        className="mb-3 rounded-md bg-muted px-3 py-2 text-[13px]"
        data-testid="consistency-statement"
      >
        {data.statement}
      </p>
      {t?.available && t.rows ? (
        <details open={t.rows.some((x) => x.review.length > 0)}>
          <summary className="cursor-pointer select-none text-[14px]">
            {t.rows.some((x) => x.review.length > 0) ? (
              <b className="text-warning">
                {t.rows.filter((x) => x.review.length > 0).length} {dim} group(s) marked for review
              </b>
            ) : (
              <span data-testid="consistency-nothing">
                No {dim} group differs from the overall rate by more than {data.factor}× — nothing
                to review. <span className="text-muted-foreground">Show the rates</span>
              </span>
            )}
          </summary>
          <table className="mt-2 w-full text-[13px] tnum" data-testid="consistency-table">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="eyebrow py-1.5 pr-3">{dim}</th>
                {acts.map((a) => (
                  <th key={a} className="eyebrow py-1.5 pr-3 text-right">
                    {a}
                  </th>
                ))}
                <th className="eyebrow py-1.5">Review</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border font-medium">
                <td className="py-1.5 pr-3">Overall</td>
                {acts.map((a) => (
                  <td key={a} className="py-1.5 pr-3 text-right">
                    {data.overall[a] == null ? "—" : `${(data.overall[a]! * 100).toFixed(1)}%`}
                  </td>
                ))}
                <td />
              </tr>
              {t.rows.map((r) => (
                <tr key={r.group} className="border-b border-border/70 last:border-0">
                  <td className="py-1.5 pr-3">{r.group}</td>
                  {acts.map((a) => (
                    <td key={a} className="py-1.5 pr-3 text-right">
                      {pct(r.rates[a])}
                    </td>
                  ))}
                  <td className="py-1.5 text-[12px] text-warning">{r.review.join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t?.detail ?? "Not available."}</p>
      )}
    </Panel>
  );
}
