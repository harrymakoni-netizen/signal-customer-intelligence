import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/config-proposals/$id/review")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).reviewConfig(request, params.id),
    },
  },
});
