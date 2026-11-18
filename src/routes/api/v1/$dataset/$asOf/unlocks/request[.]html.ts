import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/unlocks/request.html")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).unlocksRequestHtml(request, params),
    },
  },
});
