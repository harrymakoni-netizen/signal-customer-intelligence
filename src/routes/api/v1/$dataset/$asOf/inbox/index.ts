import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/inbox/")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).alertInbox(request, params),
    },
  },
});
