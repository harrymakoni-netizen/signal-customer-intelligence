import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/campaigns/$id/results")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).campaignResults(request, params),
    },
  },
});
