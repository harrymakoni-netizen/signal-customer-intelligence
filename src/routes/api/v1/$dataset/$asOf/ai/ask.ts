import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/ai/ask")({
  server: {
    handlers: {
      POST: async ({ params, request }) => (await import("@/server/routes")).aiAsk(request, params),
    },
  },
});
