import { createFileRoute } from "@tanstack/react-router";
import { SignalProvider, useSignal } from "@/lib/signal/store";
import { Shell } from "@/components/signal/Shell";
import { AuditView } from "@/components/signal/AuditView";
import { RhythmView } from "@/components/signal/RhythmView";
import { ActionsView } from "@/components/signal/ActionsView";
import { WinbackView } from "@/components/signal/ModulesView";
import { EvidenceDrawer } from "@/components/signal/EvidenceDrawer";
import { TooltipProvider } from "@/components/ui/tooltip";
import { meta } from "@/lib/signal/data";
import { Toaster } from "@/components/ui/sonner";
import { AuditLogView, AuthGate } from "@/components/signal/Auth";
import {
  BranchHome,
  CustomerProfile,
  MarketingHome,
  RMHome,
} from "@/components/signal/RoleScreens";
import { SettingsView, UsersScreen } from "@/components/signal/ITScreens";
import { ImpactView } from "@/components/signal/ImpactView";
import { ReportsView } from "@/components/signal/ReportsView";
import { ScenariosView } from "@/components/signal/ScenariosView";
import { WhatsAppBotView } from "@/components/signal/WhatsAppBotView";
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

function Home() {
  const role = useMe().data?.user.role;
  if (role === "rm") return <RMHome />;
  if (role === "supervisor") return <BranchHome />;
  if (role === "viewer") return <MarketingHome />;
  if (role === "executive") return <ManagementView />;
  return null;
}
function Views() {
  const { s } = useSignal();
  if (s.tab === "home") return <Home />;
  if (s.tab === "profile") return <CustomerProfile />;
  if (s.tab === "settings") return <SettingsView />;
  if (s.tab === "users") return <UsersScreen />;
  if (s.tab === "reports") return <ReportsView />;
  if (s.tab === "impact") return <ImpactView />;
  if (s.tab === "scenarios") return <ScenariosView />;
  if (s.tab === "winback")
    return (
      <>
        <WinbackView />
        <EvidenceDrawer />
      </>
    );
  if (s.tab === "wabot") return <WhatsAppBotView />;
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
