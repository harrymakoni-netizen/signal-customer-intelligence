import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/status")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).systemStatus(request),
    },
  },
});
