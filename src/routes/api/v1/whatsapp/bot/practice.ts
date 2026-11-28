import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/whatsapp/bot/practice")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/server/routes")).waBotPractice(request),
    },
  },
});
