import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/decisions/$id/review")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).reviewDecision(request, params.id),
    },
  },
});
