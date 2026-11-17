import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/customer/$pid")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).aliasCustomer(request, params.pid),
    },
  },
});
