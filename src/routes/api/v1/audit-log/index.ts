import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/audit-log/")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).auditLog(request),
    },
  },
});
