import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/wa-codes/")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).listWaCodes(request),
    },
  },
});
