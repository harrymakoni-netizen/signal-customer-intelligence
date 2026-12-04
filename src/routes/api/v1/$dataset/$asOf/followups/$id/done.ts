import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/followups/$id/done")({
  server: {
    handlers: {
      POST: async ({ request, params }) =>
        (await import("@/server/routes")).doneFollowUp(request, params),
    },
  },
});
