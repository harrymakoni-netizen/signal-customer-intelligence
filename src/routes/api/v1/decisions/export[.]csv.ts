import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/decisions/export.csv")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).exportDecisions(request),
    },
  },
});
