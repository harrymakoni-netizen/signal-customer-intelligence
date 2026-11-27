import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/users/$id/scope")({
  server: {
    handlers: {
      PUT: async ({ params, request }) =>
        (await import("@/server/routes")).putUserScope(request, params.id),
    },
  },
});
