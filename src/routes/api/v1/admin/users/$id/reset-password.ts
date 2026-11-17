import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/users/$id/reset-password")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).resetPassword(request, params.id),
    },
  },
});
