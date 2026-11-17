import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/pilot/")({
  server: {
    handlers: {
      GET: async ({ params, request }) => (await import("@/server/routes")).pilots(request, params),
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).startPilot(request, params),
    },
  },
});
