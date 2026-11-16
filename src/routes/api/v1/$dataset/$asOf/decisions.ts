import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/decisions")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).listDecisions(request, params),
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).createDecision(request, params),
    },
  },
});
