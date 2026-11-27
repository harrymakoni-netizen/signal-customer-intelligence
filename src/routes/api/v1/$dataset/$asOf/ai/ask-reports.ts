import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/ai/ask-reports")({
  server: {
    handlers: {
      POST: async ({ request, params }) =>
        (await import("@/server/routes")).aiAskReports(request, params),
    },
  },
});
