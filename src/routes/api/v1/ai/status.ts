import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/ai/status")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).aiStatus(request),
    },
  },
});
