import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/uploads/")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/routes")).listUploads(request),
      POST: async ({ request }) => (await import("@/server/routes")).createUpload(request),
    },
  },
});
