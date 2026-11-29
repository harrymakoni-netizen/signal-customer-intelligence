// Demo scenarios: four story customers from the synthetic demo bank, chosen from the engine's output by fixed
// rules (config/demo_scenarios.json). Each opens the customer profile: reasons, next step, AI note, WhatsApp.
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { actionLabel, usd } from "@/lib/signal/labels";
import { useSignal } from "@/lib/signal/store";
import { PageHead } from "./bits";

interface ScenarioApi {
  available: boolean;
  message?: string;
  note?: string;
  scenarios: {
    id: string;
    title: string;
    story: string;
    customer: {
      pid: string;
      display_name: string | null;
      branch: string | null;
      action: string | null;
      reason: string;
      next_step: string;
      reasons: string[];
      estimated_revenue_usd: number | null;
      revenue_lost_usd: number | null;
      stage: string | null;
      days_silent: number | null;
      top_offer: string | null;
    } | null;
  }[];
}

export function ScenariosView() {
  const { s, set } = useSignal();
  const base = `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}`;
  const q = useQuery({
    queryKey: ["scenarios", base],
    queryFn: async () => {
      const r = await fetch(`${base}/scenarios`, { credentials: "same-origin" });
      const j = (await r.json().catch(() => ({}))) as ScenarioApi & { error?: string };
      if (!r.ok) throw new Error(j.error ?? `failed (${r.status})`);
      return j;
    },
  });
  const open = (pid: string, auto: "" | "case" | "draft" = "") => {
    set({
      tab: "profile",
      profilePid: pid,
      profileBack: "scenarios",
      profileList: [],
      profileAuto: auto,
      drawer: false,
    });
    window.scrollTo({ top: 0 });
  };
  return (
    <div className="min-w-0 space-y-5">
      <PageHead
        num="Demo"
        title="Demo scenarios"
        sub="Four customers from the synthetic demo bank, each picked from SIGNAL's own results by a fixed rule. Open one, or go straight to its AI case note or WhatsApp draft (when AI is on)."
      />
      {q.isError ? (
        <p className="text-[14px] text-destructive">{(q.error as Error).message}</p>
      ) : !q.data ? (
        <p className="text-[14px] text-muted-foreground">Loading…</p>
      ) : !q.data.available ? (
        <p className="panel px-4 py-3 text-[14px]" data-testid="scenarios-unavailable">
          {q.data.message}
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2" data-testid="scenarios">
          {q.data.scenarios.map((sc, i) => (
            <div key={sc.id} className="panel flex flex-col gap-2 px-5 py-4">
              <div className="eyebrow">Scenario {i + 1}</div>
              <h2 className="text-[18px] font-semibold">{sc.title}</h2>
              <p className="text-[14px] text-muted-foreground">{sc.story}</p>
              {sc.customer ? (
                <>
                  <div className="mt-1 text-[14px]">
                    <b>{sc.customer.display_name ?? sc.customer.pid}</b>
                    <span className="text-muted-foreground">
                      {" "}
                      · {sc.customer.branch} · {usd(sc.customer.estimated_revenue_usd)} a year
                    </span>
                  </div>
                  <div className="text-[14px]">
                    SIGNAL says:{" "}
                    <b>
                      {sc.customer.action
                        ? actionLabel(sc.customer.action)
                        : `${sc.customer.stage ?? "Dormant"}: win back`}
                    </b>
                    {sc.customer.days_silent !== null && (
                      <span className="text-muted-foreground">
                        {" "}
                        · silent {sc.customer.days_silent} days
                      </span>
                    )}
                    {sc.customer.revenue_lost_usd ? (
                      <span className="text-muted-foreground">
                        {" "}
                        · {usd(sc.customer.revenue_lost_usd)} a year lost
                      </span>
                    ) : null}
                  </div>
                  {sc.customer.top_offer && (
                    <div className="text-[14px]">
                      Suggested offer: <b>{sc.customer.top_offer}</b>{" "}
                      <span className="text-muted-foreground">(a Branch Manager approves)</span>
                    </div>
                  )}
                  <div className="rounded-md bg-primary/5 px-3 py-2 text-[14px]">
                    Next step: {sc.customer.next_step}
                  </div>
                  {sc.customer.reasons.length > 0 && (
                    <ul className="list-disc pl-5 text-[13px] text-muted-foreground">
                      {sc.customer.reasons.slice(0, 3).map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-auto flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => open(sc.customer!.pid)}>
                      Open customer <ArrowRight className="size-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => open(sc.customer!.pid, "case")}
                    >
                      Case note
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => open(sc.customer!.pid, "draft")}
                    >
                      WhatsApp draft
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-[13px] text-muted-foreground">
                  No customer in your portfolio matches this scenario at this scoring date.
                </p>
              )}
            </div>
          ))}
        </div>
      )}
      {q.data?.note && <p className="text-[12px] text-muted-foreground">{q.data.note}</p>}
    </div>
  );
}
