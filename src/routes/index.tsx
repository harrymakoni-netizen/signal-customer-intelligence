import { createFileRoute } from "@tanstack/react-router";
import { SignalProvider, useSignal } from "@/lib/signal/store";
import { Shell } from "@/components/signal/Shell";
import { AuditView } from "@/components/signal/AuditView";
import { RhythmView } from "@/components/signal/RhythmView";
import { ActionsView } from "@/components/signal/ActionsView";
import { EvidenceDrawer } from "@/components/signal/EvidenceDrawer";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SIGNAL – Adaptive Customer Intelligence · BancABC design demo" },
      { name: "description", content: "Design demo for BancABC relationship managers: currency normalisation audit, personal rhythm risk and ranked next actions on synthetic data." },
      { property: "og:title", content: "SIGNAL – Adaptive Customer Intelligence" },
      { property: "og:description", content: "Synthetic-data design demo by Team OutlierX for BancABC customer intelligence." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Views() {
  const { s } = useSignal();
  return <>{s.tab === "audit" ? <AuditView /> : s.tab === "rhythm" ? <RhythmView /> : <ActionsView />}<EvidenceDrawer /></>;
}
function Index() {
  return (
    <SignalProvider>
      <TooltipProvider delayDuration={150}>
        <Shell><Views /></Shell>
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </SignalProvider>
  );
}
