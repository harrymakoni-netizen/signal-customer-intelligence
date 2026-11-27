import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/scenarios")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).scenarios(request, params),
    },
  },
});
