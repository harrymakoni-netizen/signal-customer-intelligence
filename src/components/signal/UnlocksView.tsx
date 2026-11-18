// Tab 5 · Data unlocks: what SIGNAL does with this extract today, and which data would switch on the modules
// that are already built. Every status comes from the engine's module report; synthetic previews always carry
// the engineering-test stamp; work that is not built is listed separately with no status and no preview.
import { useQuery } from "@tanstack/react-query";
import { FileDown, FlaskConical, Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { PageHead, Panel } from "./bits";

type Kind = "missing_field" | "data_quality" | "data_recency";
interface Card {
  id: string;
  title: string;
  enabled: boolean;
  question: string;
  requirement: string;
  detail: string;
  adds: string;
  blocker: null | { kind: Kind; label: string; fields: string[]; fix: string };
}
interface UnlocksApi {
  dataset: string;
  as_of: string;
  owner: string | null;
  engineering_test_only: boolean;
  stamp: string;
  summary: { active: number; total: number; text: string };
  lead: { id: string; silent: number; mode: string; note: string | null; ordering: string | null };
  cards: Card[];
  preview: null | { dataset: string; stamp: string; by_module: Record<string, string[]> };
  roadmap_not_built: { title: string; text: string }[];
}

const KIND_STYLE: Record<Kind, string> = {
  missing_field: "bg-muted text-foreground",
  data_quality: "bg-warning-soft text-warning",
  data_recency: "bg-primary/10 text-primary",
};

function Stamp({ text, source }: { text: string; source?: string }) {
  return (
    <div className="mb-1 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning">
      <FlaskConical className="size-3" />
      {text}
      {source ? ` · ${source}` : ""}
    </div>
  );
}

function Status({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        "rounded px-2 py-0.5 text-[12px] font-semibold",
        on ? "bg-success-soft text-success" : "bg-muted text-muted-foreground",
      )}
    >
      {on ? "On" : "Off"}
    </span>
  );
}

export function UnlocksView() {
  const { s, set } = useSignal();
  const base = `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/unlocks`;
  const { data, isError } = useQuery({
    queryKey: ["unlocks", s.dataset, s.asOf],
    queryFn: async () => {
      const r = await fetch(`${base}/`, { credentials: "same-origin" });
      if (!r.ok) throw new Error(`unlocks ${r.status}`);
      return (await r.json()) as UnlocksApi;
    },
  });
  if (isError)
    return (
      <p className="text-[14px] text-destructive">Data unlocks are not available for this date.</p>
    );
  if (!data) return <p className="text-[14px] text-muted-foreground">Loading…</p>;
  const eng = data.engineering_test_only;
  const lead = data.cards.find((c) => c.id === "winback");
  const rest = data.cards.filter((c) => c.id !== "winback");
  const blocked = data.cards.some((c) => c.blocker);
  return (
    <div className="min-w-0 space-y-6 [overflow-wrap:anywhere]" data-testid="unlocks">
      <PageHead
        num="05 · DATA UNLOCKS"
        title="What this data supports today, and what more data unlocks"
        sub="Five modules are built and tested. Each switches on by itself when the dataset has the data it needs; nothing here changes the five actions or the worklist."
      />

      <section className="panel px-5 py-4" data-testid="unlocks-summary">
        <div className="eyebrow mb-1">This extract</div>
        <p className="text-[16px] font-semibold leading-snug">{data.summary.text}</p>
        {eng && <Stamp text={data.stamp} source={data.dataset} />}
        {blocked && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <a
              href={`${base}/request.html`}
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[13px] font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Printer className="size-4" /> Data request to {data.owner ?? "the data provider"}{" "}
              (print or PDF)
            </a>
            <a
              href={`${base}/request.csv`}
              download
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"
            >
              <FileDown className="size-4" /> CSV
            </a>
            <span className="text-[12px] text-muted-foreground">
              Lists the fields and data fixes needed; contains no customer data.
            </span>
          </div>
        )}
      </section>

      {lead && (
        <Panel
          title={
            <span className="flex items-center gap-2">
              {lead.title} <Status on={lead.enabled} />
            </span>
          }
          sub={lead.question}
        >
          {eng && <Stamp text={data.stamp} source={data.dataset} />}
          <p className="text-[24px] font-semibold text-primary tnum" data-testid="winback-lead">
            {data.lead.silent.toLocaleString("en-US")} silent customers ranked
          </p>
          {data.lead.mode === "descriptive" ? (
            <p className="mt-1 text-[14px]">
              <b>Ranked list only:</b> {data.lead.note}
            </p>
          ) : (
            <p className="mt-1 text-[14px]">{data.lead.note}</p>
          )}
          {data.lead.ordering && (
            <p className="mt-1 text-[13px] text-muted-foreground">
              Ordered by {data.lead.ordering}.
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => set({ tab: "actions", actionsView: "winback" })}
          >
            Open the win-back list
          </Button>
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
        {rest.map((c) => {
          const pv = data.preview?.by_module[c.id];
          return (
            <section key={c.id} className="panel min-w-0 px-5 py-4" data-testid={`unlock-${c.id}`}>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-semibold">{c.title}</h2>
                <Status on={c.enabled} />
                {c.blocker && (
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 text-[12px] font-medium",
                      KIND_STYLE[c.blocker.kind],
                    )}
                  >
                    {c.blocker.label}
                  </span>
                )}
              </div>
              <p className="mt-2 text-[14px]">{c.question}</p>
              <dl className="mt-2 space-y-1 text-[13px]">
                <div>
                  <dt className="inline font-medium">On this extract: </dt>
                  <dd className="inline text-muted-foreground">
                    {c.detail}
                    {eng ? " (engineering-test data)" : ""}
                  </dd>
                </div>
                {c.blocker && (
                  <div>
                    <dt className="inline font-medium">To switch it on: </dt>
                    <dd className="inline text-muted-foreground">
                      {c.blocker.fix}
                      {c.blocker.fields.length > 0 && (
                        <>
                          {" "}
                          {c.blocker.fields.map((f) => (
                            <code
                              key={f}
                              className="mr-1 break-all rounded bg-muted px-1 text-[12px]"
                            >
                              {f}
                            </code>
                          ))}
                        </>
                      )}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="inline font-medium">What it adds: </dt>
                  <dd className="inline text-muted-foreground">{c.adds}</dd>
                </div>
              </dl>
              {!c.enabled && pv && pv.length > 0 && data.preview && (
                <div
                  className="mt-3 rounded-md border border-dashed border-warning/60 px-3 py-2"
                  data-testid={`preview-${c.id}`}
                >
                  <Stamp text={data.preview.stamp} source={data.preview.dataset} />
                  <div className="eyebrow mt-1">What it produces (preview)</div>
                  <ul className="mt-1 list-disc pl-5 text-[13px] text-muted-foreground">
                    {pv.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <section
        className="rounded-lg border border-dashed border-border px-5 py-4"
        data-testid="roadmap-not-built"
      >
        <h2 className="text-[15px] font-semibold">Roadmap (not built)</h2>
        <p className="text-[13px] text-muted-foreground">
          Research directions from the paper. None of these is implemented in SIGNAL, and no result
          is claimed for them.
        </p>
        <ul className="mt-2 space-y-1 text-[13px]">
          {data.roadmap_not_built.map((r) => (
            <li key={r.title}>
              <b>{r.title}.</b> <span className="text-muted-foreground">{r.text}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
