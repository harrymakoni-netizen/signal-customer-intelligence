import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/whatsapp/$pid/note")({
  server: {
    handlers: {
      POST: async ({ request, params }) =>
        (await import("@/server/routes")).contactNote(request, params),
    },
  },
});
