import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/decisions/")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/api")).getDecisions(request),
      POST: async ({ request }) => (await import("@/server/api")).postDecision(request),
    },
  },
});
