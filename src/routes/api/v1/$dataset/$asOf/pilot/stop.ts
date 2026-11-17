import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/pilot/stop")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).stopPilot(request, params),
    },
  },
});
