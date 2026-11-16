import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/plan")({
  server: {
    handlers: {
      GET: async ({ params, request }) => (await import("@/server/routes")).plan(request, params),
    },
  },
});
