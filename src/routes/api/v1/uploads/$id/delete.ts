import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/uploads/$id/delete")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).uploadDelete(request, params.id),
    },
  },
});
