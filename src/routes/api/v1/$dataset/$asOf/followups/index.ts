import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/followups/")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).followUpsView(request, params),
      POST: async ({ request, params }) =>
        (await import("@/server/routes")).logFollowUp(request, params),
    },
  },
});
