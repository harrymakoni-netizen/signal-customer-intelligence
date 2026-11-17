import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/uploads/$id/profile")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).uploadProfile(request, params.id),
    },
  },
});
