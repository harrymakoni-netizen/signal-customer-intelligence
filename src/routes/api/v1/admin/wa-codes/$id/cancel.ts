import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/wa-codes/$id/cancel")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).cancelWaCode(request, params.id),
    },
  },
});
