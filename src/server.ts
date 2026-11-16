import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { assertProductionConfig } from "./server/security/session";
import { bootstrapAdmin } from "./server/security/bootstrap";
import { signalStore } from "./server/security/store";

// Production refuses to serve anything without a proper SIGNAL_SESSION_SECRET (checked at start-up).
let configError: string | undefined;
try {
  assertProductionConfig();
} catch (e) {
  configError = (e as Error).message;
  console.error(configError);
}
if (!configError) {
  if (process.env["DATABASE_URL"])
    console.warn(
      "DATABASE_URL is set but no Postgres adapter is enabled in this build; using SQLite in SIGNAL_DATA_DIR.",
    );
  // First run: create the schema now and, if SIGNAL_BOOTSTRAP_ADMIN is set, log the one-time setup link.
  void signalStore()
    .then(bootstrapAdmin)
    .catch((e) => console.error("SIGNAL store initialisation failed", e));
}

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'", // the framework's hydration bootstrap is an inline script
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** Security headers on every response (no compression here: the edge compresses). */
function secure(res: Response): Response {
  const h = new Headers(res.headers);
  h.set("content-security-policy", CSP);
  h.set("x-frame-options", "DENY");
  h.set("x-content-type-options", "nosniff");
  h.set("referrer-policy", "no-referrer");
  h.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  if (process.env["NODE_ENV"] === "production")
    h.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  h.delete("x-powered-by");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    if (configError)
      return new Response(
        "SIGNAL is not configured: SIGNAL_SESSION_SECRET is missing or too short.",
        {
          status: 503,
          headers: { "content-type": "text/plain; charset=utf-8" },
        },
      );
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return secure(await normalizeCatastrophicSsrResponse(response));
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
