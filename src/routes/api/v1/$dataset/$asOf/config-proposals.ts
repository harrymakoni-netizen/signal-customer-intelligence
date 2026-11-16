import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/config-proposals")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).configProposals(request, params),
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).proposeConfig(request, params),
    },
  },
});
