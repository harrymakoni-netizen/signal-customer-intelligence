import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/uploads/$id/")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).uploadStatus(request, params.id),
    },
  },
});
