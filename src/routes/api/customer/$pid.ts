import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/customer/$pid")({
  server: {
    handlers: { GET: async ({ params }) => (await import("@/server/api")).getCustomer(params.pid) },
  },
});
