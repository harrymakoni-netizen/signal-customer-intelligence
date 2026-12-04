import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/merchants")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/routes")).merchantCustomers(request, params),
    },
  },
});
