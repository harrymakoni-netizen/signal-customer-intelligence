import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/summary")({
  server: { handlers: { GET: async () => (await import("@/server/api")).getSummary() } },
});
