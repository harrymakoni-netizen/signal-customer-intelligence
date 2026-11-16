import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/audit-log/export.csv")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).exportAuditLog(request),
    },
  },
});
