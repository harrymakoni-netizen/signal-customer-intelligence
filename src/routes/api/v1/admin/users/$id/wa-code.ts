import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/admin/users/$id/wa-code")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).issueWaCode(request, params.id),
    },
  },
});
