import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/campaigns/$id/close")({
  server: {
    handlers: {
      POST: async ({ request, params }) =>
        (await import("@/server/routes")).closeCampaign(request, params),
    },
  },
});
