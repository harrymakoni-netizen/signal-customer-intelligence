import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/unlocks/request.csv")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).unlocksRequestCsv(request, params),
    },
  },
});
