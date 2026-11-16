import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/decisions/export.csv")({
  server: { handlers: { GET: async () => (await import("@/server/api")).exportDecisionsCsv() } },
});
