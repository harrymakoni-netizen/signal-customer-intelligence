import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/users/$id/reactivate")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).reactivateUser(request, params.id),
    },
  },
});
