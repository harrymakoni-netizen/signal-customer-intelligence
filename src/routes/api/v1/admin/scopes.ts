import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/scopes")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).listUserScopes(request),
    },
  },
});
