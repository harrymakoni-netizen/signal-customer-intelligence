import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/offers/customer/$pid")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).customerOffers(request, params),
    },
  },
});
