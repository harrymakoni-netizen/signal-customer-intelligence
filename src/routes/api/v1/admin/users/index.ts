import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/users/")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).listUsers(request),
      POST: async ({ request }) => (await import("@/server/routes")).createUser(request),
    },
  },
});
