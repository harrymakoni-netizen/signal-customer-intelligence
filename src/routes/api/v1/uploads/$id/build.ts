import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/uploads/$id/build")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).uploadBuild(request, params.id),
    },
  },
});
