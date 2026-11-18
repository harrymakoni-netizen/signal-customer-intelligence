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
import { AdminShell, AuditLogView, AuthGate } from "@/components/signal/Auth";
import { IntakeView } from "@/components/signal/IntakeView";
import { ManagementView } from "@/components/signal/ManagementView";
import { UnlocksView } from "@/components/signal/UnlocksView";
import { UploadWizard } from "@/components/signal/UploadWizard";
import { useMe } from "@/lib/signal/api-client";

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
  if (s.tab === "auditlog") return <AuditLogView />;
  if (s.tab === "intake") return <IntakeView />;
  if (s.tab === "management") return <ManagementView />;
  if (s.tab === "unlocks") return <UnlocksView />;
  if (s.tab === "upload") return <UploadWizard />;
  return (
    <>
      {s.tab === "audit" ? <AuditView /> : s.tab === "rhythm" ? <RhythmView /> : <ActionsView />}
      <EvidenceDrawer />
    </>
  );
}
function SignedIn() {
  const role = useMe().data?.user.role;
  if (role === "admin") return <AdminShell />; // user management only, no customer data
  return (
    <Shell>
      <Views />
    </Shell>
  );
}
function Index() {
  return (
    <SignalProvider>
      <TooltipProvider delayDuration={150}>
        <AuthGate>
          <SignedIn />
        </AuthGate>
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </SignalProvider>
  );
}
