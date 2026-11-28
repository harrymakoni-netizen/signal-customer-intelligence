import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/whatsapp/log")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).waHookLog(request),
    },
  },
});
