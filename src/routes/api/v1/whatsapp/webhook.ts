import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/whatsapp/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/server/routes")).whatsappWebhook(request),
    },
  },
});
