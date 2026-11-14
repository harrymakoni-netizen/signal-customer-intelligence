import { createFileRoute } from "@tanstack/react-router";
import { SignalProvider, useSignal } from "@/lib/signal/store";
import { Shell } from "@/components/signal/Shell";
import { AuditView } from "@/components/signal/AuditView";
import { RhythmView } from "@/components/signal/RhythmView";
import { ActionsView } from "@/components/signal/ActionsView";
import { EvidenceDrawer } from "@/components/signal/EvidenceDrawer";
import { TooltipProvider } from "@/components/ui/tooltip";
import { meta } from "@/lib/signal/data";
import { Toaster } from "@/components/ui/sonner";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: meta.pageTitle },
      { name: "description", content: meta.pageDescription },
      { property: "og:title", content: "SIGNAL – Adaptive Customer Intelligence" },
      { property: "og:description", content: meta.ogDescription },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Views() {
  const { s } = useSignal();
  return (
    <>
      {s.tab === "audit" ? <AuditView /> : s.tab === "rhythm" ? <RhythmView /> : <ActionsView />}
      <EvidenceDrawer />
    </>
  );
}
function Index() {
  return (
    <SignalProvider>
      <TooltipProvider delayDuration={150}>
        <Shell>
          <Views />
        </Shell>
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </SignalProvider>
  );
}
