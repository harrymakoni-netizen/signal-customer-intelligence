import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/campaigns/")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).campaigns(request, params),
      POST: async ({ request, params }) =>
        (await import("@/server/routes")).createCampaign(request, params),
    },
  },
});
