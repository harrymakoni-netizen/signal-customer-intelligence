import { useQuery } from "@tanstack/react-query";
import { FileDown, Printer } from "lucide-react";

import { useSignal } from "@/lib/signal/store";
import type { UnlockCard } from "@/server/unlocks";
import { PageHead } from "./bits";

interface UnlocksApi {
  engineering_test_only: boolean;
  cards: UnlockCard[];
}

export function UnlocksView() {
  const { s, set } = useSignal();
  const base = "/api/v1/" + encodeURIComponent(s.dataset) + "/" + encodeURIComponent(s.asOf) + "/unlocks";
  const { data, isError } = useQuery({
    queryKey: ["unlocks", s.dataset, s.asOf],
    queryFn: async () => {
      const response = await fetch(base + "/", { credentials: "same-origin" });
      if (!response.ok) throw new Error("Data requirements are unavailable.");
      return (await response.json()) as UnlocksApi;
    },
  });
  const blocked = data?.cards.filter((card) => card.blocker);
  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]" data-testid="unlocks">
      <PageHead num="IT Administrator" title="Data requirements"
        sub="Check the source fields and download a request for the data provider." />
      <section className="panel px-4 py-4">
        {data?.engineering_test_only && <p className="mb-2 text-xs text-muted-foreground">Synthetic data</p>}
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button type="button" className="font-medium text-primary underline" onClick={() => set({ tab: "intake" })}>
            View intake and column mapping
          </button>
          {blocked && blocked.length > 0 && (
            <>
              <a href={base + "/request.html"} target="_blank" rel="noopener"
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground">
                <Printer className="size-4" /> Printable data request
              </a>
              <a href={base + "/request.csv"} download
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 font-medium">
                <FileDown className="size-4" /> Data request CSV
              </a>
            </>
          )}
        </div>
        {isError && <p role="status" className="mt-3 text-sm">Data requirements are unavailable.</p>}
        {!data && !isError && <p role="status" className="mt-3 text-sm">Loading data requirements…</p>}
        {!!blocked && blocked.length === 0 && <p className="mt-3 text-sm">This dataset meets all feature requirements.</p>}
        {data?.cards.some((card) => card.enabled) && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-medium">Features that pass their data checks</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              {data.cards.filter((card) => card.enabled).map((card) => (
                <li key={card.id}><span className="font-medium text-foreground">{card.title}.</span> {card.detail}</li>
              ))}
            </ul>
          </details>
        )}
      </section>
      <div className="grid gap-3 lg:grid-cols-2">
        {blocked?.map((card) => (
          <section key={card.id} className="panel min-w-0 space-y-2 px-4 py-3 text-sm" data-testid={"unlock-" + card.id}>
            <h2 className="font-semibold">{card.title}</h2>
            <p className="text-muted-foreground">{card.blocker?.label} · {card.detail}</p>
            <p>{card.blocker?.fix}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
