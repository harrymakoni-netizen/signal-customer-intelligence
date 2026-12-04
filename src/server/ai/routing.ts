const short = "small";
const long = "strong";

export const AI_ROUTING = {
  unusual: { tier: short, label: "Risk explanation", why: "Two sentences from a short fact list." },
  outreach: {
    tier: short,
    label: "Message draft",
    why: "Short copy from a limited service brief.",
  },
  ask_reports: {
    tier: short,
    label: "Questions about reports",
    why: "Selects one report from a fixed list.",
  },
  briefing: {
    tier: long,
    label: "Report narrative",
    why: "Summarises several sets of aggregate figures.",
  },
  case_note: {
    tier: long,
    label: "Customer summary",
    why: "Explains several checks and their evidence.",
  },
  ask: { tier: short, label: "Worklist search", why: "Translates a question into fixed filters." },
  ask_general: {
    tier: short,
    label: "General help",
    why: "Brief answers without customer figures.",
  },
  segment_names: {
    tier: short,
    label: "Segment names",
    why: "Writes short descriptions of provided statistics.",
  },
  diagnostic: { tier: short, label: "Connection test", why: "Requests a one-word response." },
} as const;

export type AiTask = keyof typeof AI_ROUTING;
export type AiProvider = "caimex" | "gemini" | "simulator";

export const PROVIDER_LABEL: Record<AiProvider, string> = {
  caimex: "CAIMEX",
  gemini: "Gemini",
  simulator: "Simulator",
};

const env = (name: string) => process.env[name]?.trim() || undefined;
/** Public CAIMEX catalogue (https://api.caimex.ai/v1/models): model ids and USD per million tokens. Env vars override. */
const CAIMEX_DEFAULTS = {
  small: { model: "mistral-small-2603", input: "0.15", output: "0.60" },
  strong: { model: "mistral-large-4-0", input: "0.70", output: "2.10" },
} as const;
export const DEFAULT_MODEL = "gemini-3.8-flash";

export function selectedProvider(): AiProvider | null {
  if (env("DEMO_MODE") === "1") return "simulator";
  const selected = env("SIGNAL_AI_PROVIDER") ?? "caimex";
  return selected === "caimex" || selected === "gemini" || selected === "simulator"
    ? selected
    : null;
}

export function modelFor(provider: AiProvider | null, task: AiTask): string | null {
  if (provider === "gemini") return env("GEMINI_MODEL") ?? DEFAULT_MODEL;
  if (provider === "simulator") return "offline-simulator";
  if (provider === "caimex")
    return (
      env(`CAIMEX_MODEL_${AI_ROUTING[task].tier.toUpperCase()}`) ??
      CAIMEX_DEFAULTS[AI_ROUTING[task].tier].model
    );
  return null;
}

export function costUsd(
  provider: AiProvider | null,
  task: AiTask,
  tokensIn: number | null,
  tokensOut: number | null,
): number | null {
  if (provider === "simulator") return 0;
  if (!provider || tokensIn === null || tokensOut === null) return null;
  const prefix = provider === "caimex" ? `CAIMEX_${AI_ROUTING[task].tier.toUpperCase()}` : "GEMINI";
  const d = provider === "caimex" ? CAIMEX_DEFAULTS[AI_ROUTING[task].tier] : undefined;
  const input = env(`${prefix}_INPUT_USD_PER_MILLION`) ?? d?.input;
  const output = env(`${prefix}_OUTPUT_USD_PER_MILLION`) ?? d?.output;
  if (input === undefined || output === undefined) return null;
  const rates = [Number(input), Number(output)];
  if (rates.some((rate) => !Number.isFinite(rate) || rate < 0)) return null;
  return (tokensIn * rates[0]! + tokensOut * rates[1]!) / 1_000_000;
}
