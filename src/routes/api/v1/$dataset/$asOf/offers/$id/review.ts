import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/offers/$id/review")({
  server: {
    handlers: {
      POST: async ({ request, params }) =>
        (await import("@/server/routes")).reviewOffer(request, params),
    },
  },
});
