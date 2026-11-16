import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/datasets")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).datasets(request),
    },
  },
});
