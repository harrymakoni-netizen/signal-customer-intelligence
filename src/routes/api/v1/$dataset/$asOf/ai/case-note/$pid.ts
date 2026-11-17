import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/$dataset/$asOf/ai/case-note/$pid")({
  server: {
    handlers: {
      GET: async ({ params, request }) =>
        (await import("@/server/routes")).aiCaseNote(request, params),
    },
  },
});
