// Sessions: an HttpOnly, SameSite=Strict cookie signed with HMAC-SHA256 (SIGNAL_SESSION_SECRET),
// Secure over HTTPS; 8-hour absolute and 30-minute idle expiry; server-side revocation on logout.
// CSRF: a per-session token, also sent in a readable SameSite=Strict cookie, must come back in the
// X-CSRF-Token header on every state-changing request (double submit, bound to the session).
import { hashIp, randomId, safeEqual, sign, unsign } from "./crypto.ts";
import type { Role, SignalStore, User } from "./store.ts";

export const SESSION_COOKIE = "signal_session";
export const CSRF_COOKIE = "signal_csrf";
export const CSRF_HEADER = "x-csrf-token";
export const ABSOLUTE_MS = 8 * 60 * 60 * 1000;
export const IDLE_MS = 30 * 60 * 1000;
export const MIN_SECRET_BYTES = 32;

interface SessionPayload {
  sid: string;
  uid: string;
  iat: number;
  seen: number;
  csrf: string;
}

// Clock, replaceable in tests.
let clock = () => Date.now();
export const setClockForTests = (f?: () => number) => {
  clock = f ?? (() => Date.now());
};
export const nowMs = () => clock();

let ephemeral: string | undefined;
/** The signing secret. Production refuses to run without one of at least 32 bytes. */
export function sessionSecret(): string {
  const s = process.env["SIGNAL_SESSION_SECRET"];
  if (s && Buffer.byteLength(s) >= MIN_SECRET_BYTES) return s;
  if (process.env["NODE_ENV"] === "production")
    throw new Error(
      "SIGNAL_SESSION_SECRET is missing or shorter than 32 bytes: refusing to start in production",
    );
  ephemeral ??= randomId(48); // local development only: sessions end when the process restarts
  return ephemeral;
}

/** Called at server start-up so a misconfigured production deployment fails immediately. */
export function assertProductionConfig() {
  if (process.env["NODE_ENV"] === "production") sessionSecret();
}

const ipSalt = () => `audit-ip:${sessionSecret()}`;

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "unknown").trim() || "unknown";
}
export const ipHash = (req: Request) => hashIp(clientIp(req), ipSalt());

export function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name)
      return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

const secureFor = (req: Request) =>
  new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";

function cookie(
  name: string,
  value: string,
  req: Request,
  opts: { httpOnly: boolean; maxAge: number },
) {
  return [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "SameSite=Strict",
    `Max-Age=${opts.maxAge}`,
    ...(opts.httpOnly ? ["HttpOnly"] : []),
    ...(secureFor(req) ? ["Secure"] : []),
  ].join("; ");
}

export function issueSession(
  req: Request,
  user: User,
): { headers: string[]; payload: SessionPayload } {
  const t = nowMs();
  const payload: SessionPayload = {
    sid: randomId(),
    uid: user.id,
    iat: t,
    seen: t,
    csrf: randomId(),
  };
  return { headers: sessionCookies(req, payload), payload };
}

function sessionCookies(req: Request, p: SessionPayload): string[] {
  const maxAge = Math.max(0, Math.floor((p.iat + ABSOLUTE_MS - nowMs()) / 1000));
  return [
    cookie(SESSION_COOKIE, sign(p, sessionSecret()), req, { httpOnly: true, maxAge }),
    cookie(CSRF_COOKIE, p.csrf, req, { httpOnly: false, maxAge }),
  ];
}

export function clearCookies(req: Request): string[] {
  return [
    cookie(SESSION_COOKIE, "", req, { httpOnly: true, maxAge: 0 }),
    cookie(CSRF_COOKIE, "", req, { httpOnly: false, maxAge: 0 }),
  ];
}

export interface Auth {
  user: User;
  session: SessionPayload;
  /** Set-Cookie headers refreshing the idle timer. */
  refresh: string[];
}

/** The signed-in user, or null (bad signature, expired, revoked, deactivated or unknown user). */
export async function authenticate(req: Request, store: SignalStore): Promise<Auth | null> {
  const p = unsign<SessionPayload>(readCookie(req, SESSION_COOKIE), sessionSecret());
  if (!p || typeof p.sid !== "string" || typeof p.uid !== "string") return null;
  const t = nowMs();
  if (t - p.iat > ABSOLUTE_MS || t - p.seen > IDLE_MS || t < p.iat) return null;
  if (await store.isRevoked(p.sid)) return null;
  const user = await store.getUser(p.uid);
  if (!user || !user.active) return null;
  const next = { ...p, seen: t };
  return { user, session: next, refresh: sessionCookies(req, next) };
}

export const csrfOk = (req: Request, a: Auth) => {
  const h = req.headers.get(CSRF_HEADER);
  const c = readCookie(req, CSRF_COOKIE);
  return !!h && !!c && safeEqual(h, a.session.csrf) && safeEqual(c, a.session.csrf);
};

const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Role guard for every protected route: 401 without a valid session, 403 for other roles or a bad CSRF token. */
export async function guard(
  req: Request,
  store: SignalStore,
  roles: readonly Role[],
): Promise<Auth | Response> {
  const a = await authenticate(req, store);
  if (!a) return deny(401, "authentication required", clearCookies(req));
  if (STATE_CHANGING.has(req.method) && !csrfOk(req, a))
    return deny(403, "missing or invalid CSRF token");
  if (!roles.includes(a.user.role)) return deny(403, `not permitted for role ${a.user.role}`);
  return a;
}

export function deny(status: number, error: string, setCookies: string[] = []): Response {
  const h = new Headers({ "content-type": "application/json; charset=utf-8" });
  for (const c of setCookies) h.append("set-cookie", c);
  return new Response(JSON.stringify({ error }), { status, headers: h });
}

/** Attach Set-Cookie headers (session refresh) to a handler's response. */
export function withCookies(res: Response, cookies: string[]): Response {
  if (!cookies.length) return res;
  const h = new Headers(res.headers);
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(res.body, { status: res.status, headers: h });
}
