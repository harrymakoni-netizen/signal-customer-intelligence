import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/plan/capacity")({
  server: {
    handlers: {
      POST: async ({ params, request }) =>
        (await import("@/server/routes")).setCapacity(request, params),
    },
  },
});
