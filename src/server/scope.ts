// Who sees which customers. The IT administrator sets each staff member's branch and, for relationship managers, the
// officer name their portfolio is filed under (stored in the app database as a setting, never in the browser).
//   Relationship Manager (rm)   their own portfolio (customers assigned to their officer name); if no officer is set or the
//                               dataset has no officer column, their branch; if neither is set, everyone (shown on screen)
//   Branch Manager (supervisor) their branch; if none is set, every branch
//   Marketing Head (viewer)     aggregates and campaign lists only: no customer-level endpoint
//   IT Administrator (admin)    data, mapping, thresholds, tariffs and users only: never a customer profile
import { z } from "zod";

import { fail, json } from "./api-v1";
import type { Person } from "./engine-data";
import { ipHash, type Auth } from "./security/session";
import type { Role, SignalStore } from "./security/store";

export interface UserScope {
  branch: string | null;
  officer: string | null;
}
const key = (userId: string | number) => `user_scope:${userId}`;
const EMPTY: UserScope = { branch: null, officer: null };

export async function getScope(store: SignalStore, userId: string | number): Promise<UserScope> {
  const v = await store.getSetting(key(userId));
  return v ? { ...EMPTY, ...(JSON.parse(v) as Partial<UserScope>) } : { ...EMPTY };
}

/** A predicate over a customer's directory entry, or null when the user sees every customer. */
export function allowedFor(role: Role, s: UserScope): ((p: Person | null) => boolean) | null {
  if (role === "rm") {
    if (s.officer)
      return (p) =>
        p?.relationship_officer !== undefined && p?.relationship_officer !== null
          ? p.relationship_officer === s.officer
          : !!s.branch && p?.branch === s.branch;
    if (s.branch) return (p) => p?.branch === s.branch;
    return null;
  }
  if (role === "supervisor") return s.branch ? (p) => p?.branch === s.branch : null;
  return () => false; // viewer and admin never see customer-level data (routes also refuse them)
}

export async function scopeOf(store: SignalStore, a: Auth) {
  const s = await getScope(store, a.user.id);
  return { scope: s, allowed: allowedFor(a.user.role, s) };
}

/** Plain words for the header: what this person is looking at. */
export function scopeLabel(role: Role, s: UserScope): string {
  if (role === "rm")
    return s.officer
      ? `Portfolio of ${s.officer}`
      : s.branch
        ? `${s.branch} branch`
        : "All customers (no portfolio set)";
  if (role === "supervisor")
    return s.branch ? `${s.branch} branch` : "All branches (no branch set)";
  if (role === "executive") return "Whole bank";
  return "";
}

const body = z
  .object({
    branch: z.string().trim().max(60).nullable(),
    officer: z.string().trim().max(60).nullable(),
  })
  .strict();

/** IT administrator: set a staff member's branch and officer name. */
export async function putScope(req: Request, store: SignalStore, a: Auth, id: string | undefined) {
  if (!id) return fail(400, "missing user id");
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid JSON");
  }
  const b = body.safeParse(raw);
  if (!b.success) return fail(400, "invalid scope", b.error.issues);
  const next = { branch: b.data.branch || null, officer: b.data.officer || null };
  await store.putSetting(key(id), JSON.stringify(next));
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event: "user_scope_changed",
    pid: null,
    details: JSON.stringify({ user: id, ...next }),
  });
  return json({ scope: next });
}
