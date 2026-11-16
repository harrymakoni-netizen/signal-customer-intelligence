import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/customer/$pid")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).customer(request, params),
    },
  },
});
