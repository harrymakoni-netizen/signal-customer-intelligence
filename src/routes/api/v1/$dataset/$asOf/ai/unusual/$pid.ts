import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/ai/unusual/$pid")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).aiUnusual(request, params),
    },
  },
});
