import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/summary")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).aliasSummary(request),
    },
  },
});
