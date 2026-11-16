// Password hashing, cookie signing and IP hashing. Pure node:crypto, no framework imports,
// so the user-management CLI (scripts/users.ts) can use it directly.
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// scrypt with N=2^15, r=8, p=1 and a 16-byte random salt (memory ≈ 128·N·r = 32 MiB).
export const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 } as const;
export const MIN_PASSWORD_LENGTH = 12;

export function hashPassword(
  password: string,
  salt: Buffer = randomBytes(16),
): { salt: string; hash: string } {
  const key = scryptSync(password.normalize("NFKC"), salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: SCRYPT.maxmem,
  });
  return { salt: salt.toString("hex"), hash: key.toString("hex") };
}

export function verifyPassword(password: string, saltHex: string, hashHex: string): boolean {
  const expected = Buffer.from(hashHex, "hex");
  if (expected.length !== SCRYPT.keylen) return false;
  const actual = Buffer.from(hashPassword(password, Buffer.from(saltHex, "hex")).hash, "hex");
  return timingSafeEqual(actual, expected);
}

/** A random password for generated accounts (shown once, never stored in plaintext). */
export function generatePassword(): string {
  return randomBytes(18).toString("base64url"); // 24 characters
}

export const randomId = (bytes = 16) => randomBytes(bytes).toString("base64url");

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString("utf8");

/** HMAC-SHA256 signed value: base64url(payload) + "." + base64url(signature). */
export function sign(payload: unknown, secret: string): string {
  const body = b64(JSON.stringify(payload));
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

export function unsign<T>(token: string | undefined, secret: string): T | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), "base64url");
  const expected = createHmac("sha256", secret).update(body).digest();
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(unb64(body)) as T;
  } catch {
    return null;
  }
}

/** SHA-256 of the IP with a server-side salt: the raw IP is never stored. */
export function hashIp(ip: string, salt: string): string {
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex");
}

export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
