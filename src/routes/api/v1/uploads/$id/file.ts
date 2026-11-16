import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/uploads/$id/file")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).uploadFile(request, params.id),
    },
  },
});
