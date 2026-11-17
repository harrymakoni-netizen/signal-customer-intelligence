// "Demo path": customers pinned by a documented, deterministic rule (computed on the server from the
// engine worklist). Clicking one opens its drawer at the right scoring date.
import { useQuery } from "@tanstack/react-query";
import { MapPin } from "lucide-react";

import { Button } from "@/components/ui/button";
import { fmtIso } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { ActionTag } from "./bits";
import type { ActionKind } from "@/lib/signal/data";

interface Pin {
  pid: string;
  as_of: string;
  why: string;
  action: string;
}

export function DemoPath() {
  const { s, set } = useSignal();
  const { data } = useQuery({
    queryKey: ["demo-path", s.dataset, s.asOf],
    queryFn: async () => {
      const r = await fetch(
        `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/demo-path`,
        {
          credentials: "same-origin",
        },
      );
      if (!r.ok) throw new Error(`demo path: ${r.status}`);
      return (await r.json()) as { rule: string; pins: Pin[] };
    },
    staleTime: Infinity,
  });
  if (!data?.pins.length) return null;
  return (
    // Presenter aid: collapsed by default so it does not crowd the working view.
    <details className="panel px-5 py-3" aria-label="Demo path" data-testid="demo-path">
      <summary className="flex cursor-pointer select-none items-center gap-2">
        <MapPin className="size-4 text-gold-ink" />
        <span className="text-[14px] font-semibold">Demo path</span>
        <span className="text-[12px] text-muted-foreground">
          {data.pins.length} pinned example customers
        </span>
      </summary>
      <p className="mt-2 text-[12px] text-muted-foreground">Rule: {data.rule}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {data.pins.map((p) => (
          <Button
            key={`${p.pid}@${p.as_of}`}
            variant="outline"
            size="sm"
            className="h-auto flex-col items-start gap-0.5 px-3 py-1.5"
            onClick={() =>
              set({
                ...(p.as_of !== s.asOf ? { asOf: p.as_of, period: "demo" } : {}),
                selected: p.pid,
                selectedDataset: s.dataset,
                drawer: true,
              })
            }
          >
            <span className="flex items-center gap-2 text-[13px] font-semibold tnum">
              {p.pid} <ActionTag a={p.action as ActionKind} />
            </span>
            <span className="text-[11px] font-normal text-muted-foreground">
              {p.why}
              {p.as_of !== s.asOf ? ` (${fmtIso(p.as_of)})` : ""}
            </span>
          </Button>
        ))}
      </div>
    </details>
  );
}
