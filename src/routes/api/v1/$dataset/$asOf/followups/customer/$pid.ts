import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/followups/customer/$pid")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).customerFollowUps(request, params),
    },
  },
});
