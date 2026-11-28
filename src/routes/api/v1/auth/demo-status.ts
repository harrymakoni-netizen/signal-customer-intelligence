import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/auth/demo-status")({
  server: {
    handlers: {
      GET: async () => (await import("@/server/routes")).demoStatus(),
    },
  },
});
