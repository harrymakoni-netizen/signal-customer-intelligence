import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/worklist")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).worklist(request, params),
    },
  },
});
