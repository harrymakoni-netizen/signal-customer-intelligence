import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/worklist")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).aliasWorklist(request),
    },
  },
});
