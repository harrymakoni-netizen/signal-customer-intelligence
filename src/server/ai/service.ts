// AI orchestration shared by every feature: rate limit, cache, provider call, automated check, one stricter
// retry, deterministic template fallback, and an audit entry for every call. The AI explains, drafts and
// answers; it never decides (actions come only from the engine's decide()).
import { ipHash, type Auth } from "../security/session";
import type { SignalStore } from "../security/store";
import { aiClient, aiModel, aiUnavailableReason, type AiRequest, type AiResponse } from "./client";
import type { GroundingResult } from "./grounding";
import { AI_ROUTING, costUsd, modelFor, selectedProvider, type AiTask } from "./routing";

export const AI_BADGE = "AI draft, check before use";
export const TEMPLATE_LABEL = "AI unavailable, showing standard text";
/** AI is on, but its wording did not pass SIGNAL's fact check twice, so the plain template is shown instead. */
export const CHECK_LABEL = "Plain summary (the AI's wording did not pass the fact check)";
/** AI is on, but the call failed (timeout, quota or a refused key), so the plain template is shown instead. */
export const FAILED_LABEL = "AI unavailable, showing standard text (provider did not respond)";
/** The provider answered 429: the key's usage limit was reached. */
export const LIMIT_LABEL = "AI unavailable, showing standard text (usage limit reached)";
/** The call took longer than the client's timeout. */
export const SLOW_LABEL = "AI unavailable, showing standard text (provider timed out)";
const labelFor = (reason: string) =>
  reason.startsWith("check failed") || reason.startsWith("unusable response")
    ? CHECK_LABEL
    : reason.startsWith("AI request failed")
      ? / 429\)$/.test(reason)
        ? LIMIT_LABEL
        : /(Timeout|Abort)/i.test(reason)
          ? SLOW_LABEL
          : FAILED_LABEL
      : TEMPLATE_LABEL;
export const MAX_AI_CALLS_PER_MIN = 30;

export interface AiOutcome<T = string> {
  value: T;
  source: "ai" | "template";
  /** true when the automated check passed (AI) — "Facts verified ✓" */
  verified: boolean;
  model: string | null;
  label: string; // the badge for AI output, or the template label
  fallback_reason: string | null;
  cached: boolean;
}

// ---- rate limit: 30 AI requests per minute per user (in-process sliding window)
const hits = new Map<string, number[]>();
let clock = () => Date.now();
export function allowAiCall(userId: string): boolean {
  const now = clock();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= MAX_AI_CALLS_PER_MIN) {
    hits.set(userId, recent);
    return false;
  }
  recent.push(now);
  hits.set(userId, recent);
  return true;
}

// ---- cache by (feature, pid, as_of, engine_version, model, + variant); AI results only
const CACHE_MAX = 2000;
const cache = new Map<string, AiOutcome<unknown>>();
export function cacheKey(parts: {
  feature: AiTask;
  pid?: string | null;
  dataset: string;
  asOf: string;
  engineVersion: string;
  variant?: string;
}) {
  return [
    parts.feature,
    parts.pid ?? "-",
    parts.dataset,
    parts.asOf,
    parts.engineVersion,
    selectedProvider(),
    aiModel(parts.feature),
    parts.variant ?? "",
  ].join("|");
}
export function resetAiForTests(now?: () => number) {
  hits.clear();
  cache.clear();
  clock = now ?? (() => Date.now());
}

export interface FeatureSpec<T> {
  feature: AiTask;
  pid?: string | null;
  key: string;
  /** builds the request; `strict` is the retry after a failed check */
  request: (strict: boolean) => AiRequest;
  /** turns the raw response into a value, or throws if it is unusable */
  parse: (r: AiResponse) => T;
  check: (value: T) => GroundingResult;
  template: () => T;
  /** Output in provider form, so the simulator exercises the real parser and checks. */
  simulate?: () => NonNullable<AiRequest["simulated"]>;
}

/** Runs one AI feature end to end. Never throws because of the AI: the template is the floor. */
export async function runFeature<T>(
  spec: FeatureSpec<T>,
  ctx: { store: SignalStore; req: Request; auth: Auth; synthetic: boolean },
): Promise<AiOutcome<T>> {
  const provider = selectedProvider();
  const model = aiModel(spec.feature);
  const externalBlocked = !ctx.synthetic && (provider === "caimex" || provider === "gemini");
  const unavailable = externalBlocked
    ? "External AI is disabled for organisation data"
    : aiUnavailableReason(spec.feature);
  const cached = !unavailable ? (cache.get(spec.key) as AiOutcome<T> | undefined) : undefined;
  if (cached) {
    await audit(ctx, spec, {
      model: cached.model,
      latency: 0,
      tin: null,
      tout: null,
      cached: true,
      fallback: false,
      reason: null,
      attempts: 0,
      verified: cached.verified,
    });
    return { ...cached, cached: true };
  }
  const client = externalBlocked ? null : await aiClient(spec.feature);
  const template = (reason: string): AiOutcome<T> => ({
    value: spec.template(),
    source: "template",
    verified: false,
    model: null,
    label: labelFor(reason),
    fallback_reason: reason,
    cached: false,
  });
  if (!client || (provider === "simulator" && !spec.simulate)) {
    const out = template(unavailable ?? "This feature uses standard text in the simulator");
    await audit(ctx, spec, {
      model: null,
      latency: 0,
      tin: null,
      tout: null,
      cached: false,
      fallback: true,
      reason: out.fallback_reason,
      attempts: 0,
      verified: false,
    });
    return out;
  }
  const t0 = Date.now();
  let tin: number | null = null;
  let tout: number | null = null;
  let attempts = 0;
  let reason = "";
  try {
    for (const strict of [false, true]) {
      attempts += 1;
      let r: AiResponse;
      try {
        r = await client.generate({
          ...spec.request(strict),
          simulated: provider === "simulator" ? spec.simulate?.() : undefined,
        });
      } catch (error) {
        reason = requestFailure(error);
        continue;
      }
      if (r.tokensIn !== null) tin = (tin ?? 0) + r.tokensIn;
      if (r.tokensOut !== null) tout = (tout ?? 0) + r.tokensOut;
      let value: T;
      try {
        value = spec.parse(r);
      } catch (e) {
        reason = `unusable response: ${(e as Error).message}`.slice(0, 200);
        continue;
      }
      const c = spec.check(value);
      if (c.ok) {
        const out: AiOutcome<T> = {
          value,
          source: "ai",
          verified: true,
          model,
          label: provider === "simulator" ? `${AI_BADGE} · simulated` : AI_BADGE,
          fallback_reason: null,
          cached: false,
        };
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
        cache.set(spec.key, out as AiOutcome<unknown>);
        await audit(ctx, spec, {
          model,
          latency: Date.now() - t0,
          tin,
          tout,
          cached: false,
          fallback: false,
          reason: null,
          attempts,
          verified: true,
        });
        return out;
      }
      reason = `check failed: ${c.problems.slice(0, 3).join("; ")}`.slice(0, 300);
    }
  } catch (e) {
    reason = requestFailure(e);
  }
  const out = template(reason);
  await audit(ctx, spec, {
    model,
    latency: Date.now() - t0,
    tin,
    tout,
    cached: false,
    fallback: true,
    reason,
    attempts,
    verified: false,
  });
  return out;
}

function requestFailure(error: unknown): string {
  const e = error as { name?: unknown; status?: unknown } | null;
  const name =
    typeof e?.name === "string" &&
    /^(Error|ApiError|TimeoutError|AbortError|TypeError)$/.test(e.name)
      ? e.name
      : "Error";
  return `AI request failed (${name}${typeof e?.status === "number" ? ` ${e.status}` : ""})`;
}

async function audit(
  ctx: { store: SignalStore; req: Request; auth: Auth },
  spec: { feature: AiTask; pid?: string | null },
  d: {
    model: string | null;
    latency: number;
    tin: number | null;
    tout: number | null;
    cached: boolean;
    fallback: boolean;
    reason: string | null;
    attempts: number;
    verified: boolean;
  },
) {
  await ctx.store.appendAudit({
    user_id: ctx.auth.user.id,
    username: ctx.auth.user.username,
    role: ctx.auth.user.role,
    ip_hash: ipHash(ctx.req),
    event: "ai_call",
    pid: spec.pid ?? null,
    details: JSON.stringify({
      feature: spec.feature,
      provider: selectedProvider(),
      model: d.model,
      latency_ms: d.latency,
      tokens_in: d.tin,
      tokens_out: d.tout,
      estimated_cost_usd: d.attempts
        ? costUsd(selectedProvider(), spec.feature, d.tin, d.tout)
        : null,
      attempts: d.attempts,
      cached: d.cached,
      fallback: d.fallback,
      fallback_reason: d.reason,
      verified: d.verified,
    }),
  });
}

export const AI_USAGE_LIMIT = 500;

/** Summarise the audit window without returning users, customer IDs or prompts. */
export async function aiUsage(store: SignalStore) {
  const provider = selectedProvider();
  const events = await store.listAudit({ event: "ai_call", limit: AI_USAGE_LIMIT });
  const rows = Object.entries(AI_ROUTING).map(([key, route]) => {
    const task = key as AiTask;
    return {
      task,
      ...route,
      model: modelFor(provider, task),
      calls: 0,
      tokens_in: null as number | null,
      tokens_out: null as number | null,
      estimated_cost_usd: null as number | null,
    };
  });
  for (const event of events) {
    if (!event.details) continue;
    let d;
    try {
      d = JSON.parse(event.details);
    } catch {
      continue;
    }
    if (!d?.attempts || d.provider !== provider) continue;
    const row = rows.find((r) => r.task === d.feature && r.model === d.model);
    if (!row) continue;
    row.calls += 1;
    for (const key of ["tokens_in", "tokens_out", "estimated_cost_usd"] as const)
      if (typeof d[key] === "number" && Number.isFinite(d[key]))
        row[key] = (row[key] ?? 0) + d[key];
  }
  return rows;
}
