import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/inbox/read")({
  server: {
    handlers: {
      POST: async ({ request, params }) =>
        (await import("@/server/routes")).alertInboxRead(request, params),
    },
  },
});
