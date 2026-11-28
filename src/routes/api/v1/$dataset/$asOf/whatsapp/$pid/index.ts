import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/whatsapp/$pid/")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).whatsappThread(request, params),
    },
  },
});
