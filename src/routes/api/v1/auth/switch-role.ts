import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/auth/switch-role")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/server/routes")).switchRole(request),
    },
  },
});
