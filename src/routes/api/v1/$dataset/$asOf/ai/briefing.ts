import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/ai/briefing")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).aiBriefing(request, params),
    },
  },
});
