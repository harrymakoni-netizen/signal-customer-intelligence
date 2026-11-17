import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/uploads/$id/cancel")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).uploadCancel(request, params.id),
    },
  },
});
