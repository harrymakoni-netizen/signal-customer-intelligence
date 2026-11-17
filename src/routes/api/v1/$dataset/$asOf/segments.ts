import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/segments")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).segments(request, params),
    },
  },
});
