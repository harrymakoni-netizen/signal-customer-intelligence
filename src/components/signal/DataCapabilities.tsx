import { useQuery } from "@tanstack/react-query";
import { useSignal } from "@/lib/signal/store";
import type { CapabilitiesPayload, FeatureCapability } from "@/server/unlocks";
import { Panel } from "./bits";

function useCapabilities() {
  const { s } = useSignal();
  return useQuery({
    queryKey: ["data-capabilities", s.dataset, s.asOf],
    queryFn: async () => {
      const response = await fetch(
        "/api/v1/" + encodeURIComponent(s.dataset) + "/" + encodeURIComponent(s.asOf) + "/capabilities",
        { credentials: "same-origin" },
      );
      if (!response.ok) throw new Error("Feature status is unavailable.");
      return (await response.json()) as CapabilitiesPayload;
    },
  });
}

function FeatureState({ feature }: { feature: FeatureCapability }) {
  const blocker = feature.blocker;
  if (feature.enabled) return <span className="font-medium text-success">Active on this data</span>;
  return (
    <span className="text-muted-foreground">
      <span className="font-medium text-foreground">Unavailable. </span>
      {blocker?.kind === "missing_field" ? (
        <>Needs <code className="break-all">{blocker.fields.join(" or ")}</code> data to turn on.</>
      ) : (
        <>{blocker?.fields.length ? <><code className="break-all">{blocker.fields.join(" or ")}</code>. </> : null}{blocker?.fix}</>
      )}
    </span>
  );
}

export function ModuleNotes({ ids }: { ids: string[] }) {
  const q = useCapabilities();
  const features = q.data?.features.filter((feature) => ids.includes(feature.id));
  if (!features?.length) return null;
  return (
    <ul className="my-3 grid gap-2 sm:grid-cols-2" data-testid="module-notes">
      {features.map((feature) => (
        <li key={feature.id} className="min-w-0 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
          <h3 className="mb-0.5 text-sm font-medium">{feature.title}</h3>
          <FeatureState feature={feature} />
        </li>
      ))}
    </ul>
  );
}

export function StaffKeyFeatures() {
  const { s, set } = useSignal();
  const q = useCapabilities();
  const active = q.data?.features.filter((feature) => feature.enabled) ?? [];
  return (
    <section aria-label="Key features" className="panel flex flex-wrap items-center gap-2 px-4 py-3">
      <h2 className="mr-2 text-sm font-semibold">Key features</h2>
      {active.map((feature) =>
        feature.id === "merchant_lapse" && s.dataset === "synthetic_wallet" ? (
          <button key={feature.id} type="button"
            className="rounded-md border border-primary/30 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-accent"
            onClick={() => { set({ tab: "impact" }); window.scrollTo(0, 0); }}>
            {feature.title}
          </button>
        ) : (
          <a key={feature.id} href={"#feature-" + feature.id}
            className="rounded-md border border-primary/30 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-accent">
            {feature.title}
          </a>
        ),
      )}
      <button type="button"
        className="rounded-md border border-primary/30 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-accent"
        onClick={() => { set({ tab: "winback" }); window.scrollTo(0, 0); }}>
        Win-back list
      </button>
    </section>
  );
}

export function StaffFeatureNotes() {
  const q = useCapabilities();
  if (!q.data) return null;
  const { features } = q.data;
  const blocked = features.filter((feature) => !feature.enabled);
  return (
    <div className="mb-3 space-y-2 text-xs">
      {features.filter((feature) => feature.enabled).map((feature) => (
        <p key={feature.id} id={"feature-" + feature.id} className="scroll-mt-36 rounded-md bg-muted/50 px-3 py-2 target:ring-2 target:ring-primary">
          <strong>{feature.title}</strong> · <FeatureState feature={feature} />. Open a customer below and see {feature.appears_in.replace(/\.$/, "")}.
        </p>
      ))}
      {blocked.length > 0 && (
        <details className="rounded-md border border-border px-3 py-2">
          <summary className="cursor-pointer font-medium">Features that need more data ({blocked.length})</summary>
          <ModuleNotes ids={blocked.map((feature) => feature.id)} />
        </details>
      )}
    </div>
  );
}

export function WhatDataSupports() {
  const q = useCapabilities();
  return (
    <div data-testid="what-data-supports">
      <Panel title="What your data supports"
        sub={q.data ? q.data.active + " of " + q.data.total + " features active" + (q.data.synthetic ? " · Synthetic data" : "") : undefined}>
        {q.isError ? <p role="status">Feature status is unavailable.</p> : !q.data ? (
          <p role="status" className="text-sm text-muted-foreground">Loading feature status…</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {q.data.features.map((feature) => (
              <li key={feature.id} className="min-w-0 rounded-md border border-border p-3 text-sm">
                <h3 className="font-semibold">{feature.title}</h3>
                <p className="mt-1 text-muted-foreground">{feature.value}</p>
                <p className="mt-2 text-xs"><FeatureState feature={feature} /></p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
