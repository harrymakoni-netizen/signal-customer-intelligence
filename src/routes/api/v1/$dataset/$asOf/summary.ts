import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/summary")({
  server: {
    handlers: { GET: async ({ params }) => (await import("@/server/api-v1")).summary(params) },
  },
});
