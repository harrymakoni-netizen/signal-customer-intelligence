import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/offers/")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).offersView(request, params),
      POST: async ({ request, params }) =>
        (await import("@/server/routes")).proposeOffer(request, params),
    },
  },
});
