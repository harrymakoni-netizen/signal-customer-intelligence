// At most 5 login attempts per minute per (username, IP). In-process sliding window.
export const MAX_ATTEMPTS = 5;
export const WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();

export function allowAttempt(key: string, now: number): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

export const resetRateLimitForTests = () => hits.clear();
