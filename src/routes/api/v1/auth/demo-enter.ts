import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/auth/demo-enter")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/server/routes")).demoEnter(request),
    },
  },
});
