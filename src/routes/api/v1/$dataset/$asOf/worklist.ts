import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/worklist")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/api-v1")).worklist(params, request),
    },
  },
});
