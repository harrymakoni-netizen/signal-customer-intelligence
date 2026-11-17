import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/users/$id/deactivate")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).deactivateUser(request, params.id),
    },
  },
});
