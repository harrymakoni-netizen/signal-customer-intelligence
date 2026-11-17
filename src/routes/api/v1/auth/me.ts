import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/auth/me")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).me(request),
    },
  },
});
