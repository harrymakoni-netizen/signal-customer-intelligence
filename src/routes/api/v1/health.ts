import { createFileRoute } from "@tanstack/react-router";

// Liveness only: no data, no auth.
export const Route = createFileRoute("/api/v1/health")({
  server: { handlers: { GET: async () => (await import("@/server/api-v1")).health() } },
});
