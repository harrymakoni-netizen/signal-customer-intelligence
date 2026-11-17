import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/ai/quality")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).aiQuality(request),
    },
  },
});
