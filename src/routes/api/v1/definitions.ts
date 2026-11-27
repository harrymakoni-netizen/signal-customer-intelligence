import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/definitions")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).getDefinitions(request),
      PUT: async ({ request }) => (await import("@/server/routes")).putDefinitions(request),
    },
  },
});
