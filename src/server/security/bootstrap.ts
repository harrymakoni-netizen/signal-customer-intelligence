// First-run administrator setup. If SIGNAL_BOOTSTRAP_ADMIN (a username, never a password) is set and the
// store has no administrator yet, the server prints a one-time setup link to its log. Opening it lets the
// operator choose the administrator's password in the browser. The token is random, single-use, valid for
// 24 hours, kept only as a SHA-256 hash in memory, and replaced by a new one if the server restarts first.
import { createHash } from "node:crypto";

import { hashPassword, MIN_PASSWORD_LENGTH, randomId, safeEqual } from "./crypto.ts";
import type { SignalStore, User } from "./store.ts";

export const SETUP_TTL_MS = 24 * 60 * 60 * 1000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
let pending: { username: string; hash: string; expires: number } | null = null;

const hasAdmin = async (store: SignalStore) =>
  (await store.listUsers()).some((u) => u.role === "admin");

/** Returns the setup URL it logged, or null when no setup is needed or possible. */
export async function bootstrapAdmin(store: SignalStore, now = Date.now()): Promise<string | null> {
  const username = process.env["SIGNAL_BOOTSTRAP_ADMIN"]?.trim();
  if (!username || store.usersSource === "env" || (await hasAdmin(store))) return null;
  if (!/^[a-z0-9._-]{3,64}$/.test(username)) {
    console.error(
      "SIGNAL_BOOTSTRAP_ADMIN must be 3-64 characters of a-z 0-9 . _ - (a username, not a password)",
    );
    return null;
  }
  const token = randomId(32);
  pending = { username, hash: sha(token), expires: now + SETUP_TTL_MS };
  const base = (
    process.env["SIGNAL_PUBLIC_URL"] ??
    process.env["RENDER_EXTERNAL_URL"] ??
    `http://localhost:${process.env["PORT"] ?? "3000"}`
  ).replace(/\/$/, "");
  const url = `${base}/?setup=${token}`;
  console.log(
    `SIGNAL first-run setup: open ${url} within 24 hours to set the password for administrator "${username}". ` +
      "The link works once.",
  );
  return url;
}

export type SetupResult = { ok: true; user: User } | { ok: false; status: number; error: string };

export async function completeSetup(
  store: SignalStore,
  b: { token: string; password: string; display_name: string },
  now = Date.now(),
): Promise<SetupResult> {
  const p = pending;
  if (!p || now > p.expires || !safeEqual(sha(b.token), p.hash))
    return { ok: false, status: 403, error: "This setup link is invalid or has expired." };
  if (await hasAdmin(store)) {
    pending = null;
    return { ok: false, status: 409, error: "An administrator already exists." };
  }
  if (b.password.length < MIN_PASSWORD_LENGTH)
    return {
      ok: false,
      status: 400,
      error: `Passwords need at least ${MIN_PASSWORD_LENGTH} characters.`,
    };
  const { salt, hash } = hashPassword(b.password);
  const user = await store.createUser({
    username: p.username,
    display_name: b.display_name,
    role: "admin",
    salt,
    hash,
  });
  pending = null; // single use
  return { ok: true, user };
}

export const resetBootstrapForTests = () => {
  pending = null;
};
