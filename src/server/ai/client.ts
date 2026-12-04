// Server-side AI adapter. Prompts, facts and credentials stay on the server.
import { caimexRequestBuilder } from "./caimex-contract";
import { modelFor, selectedProvider, type AiTask } from "./routing";

export { DEFAULT_MODEL } from "./routing";
const TIMEOUT_MS = 20_000;
const env = (name: string) => process.env[name]?.trim() || undefined;

export interface FunctionDecl {
  name: string;
  description: string;
  parametersJsonSchema: unknown;
}

export interface AiInput {
  system: string;
  prompt: string;
  /** When supplied, the response must call one of these declared functions. */
  functions?: FunctionDecl[] | undefined;
}

export interface AiResponse {
  text: string;
  functionCalls: { name: string; args: Record<string, unknown> }[];
  tokensIn: number | null;
  tokensOut: number | null;
}

export interface GenerationOptions {
  temperature?: number | undefined;
  maxOutputTokens?: number | undefined;
  /** Deterministic output for the offline simulator. Never included in a live provider request. */
  simulated?: { text: string; functionCalls?: AiResponse["functionCalls"] } | undefined;
}

export type AiRequest = AiInput & GenerationOptions;

export interface AiClient {
  generate(req: AiRequest): Promise<AiResponse>;
}

let testClient: AiClient | null = null;
export function setAiClientForTests(client: AiClient | null) {
  testClient = client;
}

export const aiEnabled = () =>
  env("DEMO_MODE") === "1" || env("SIGNAL_AI_ENABLED")?.toLowerCase() === "true";
export const aiModel = (task: AiTask = "diagnostic") => modelFor(selectedProvider(), task);

function caimexBaseUrl(): URL | null {
  const base = env("CAIMEX_BASE_URL") ?? "https://api.caimex.ai/v1";
  try {
    const url = new URL(base);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function aiUnavailableReason(task: AiTask = "diagnostic"): string | null {
  if (!aiEnabled()) return "AI is switched off (SIGNAL_AI_ENABLED is not true)";
  const provider = selectedProvider();
  if (provider === "simulator") return null;
  if (provider === "gemini")
    return env("GEMINI_API_KEY") || testClient ? null : "GEMINI_API_KEY is not set";
  if (!provider) return "SIGNAL_AI_PROVIDER must be caimex, gemini or simulator";
  if (!caimexRequestBuilder()) return "CAIMEX request format is not available";
  if (!env("CAIMEX_API_KEY")) return "CAIMEX_API_KEY is not set";
  if (!caimexBaseUrl()) return "CAIMEX_BASE_URL must be a valid HTTPS URL";
  if (!aiModel(task)) return "The CAIMEX model for this task is not configured";
  return null;
}

export const aiConfigured = (task: AiTask = "diagnostic") => aiUnavailableReason(task) === null;

export async function generate(
  task: AiTask,
  input: AiInput,
  options: GenerationOptions = {},
): Promise<AiResponse> {
  const unavailable = aiUnavailableReason(task);
  if (unavailable) throw new Error(unavailable);
  const provider = selectedProvider();
  if (provider === "simulator") {
    const fixture = options.simulated;
    if (!fixture && task !== "diagnostic") throw new Error("No simulator response for this task");
    const text = fixture?.text ?? "OK";
    const functionCalls = fixture?.functionCalls ?? [];
    const estimate = (value: string) => Math.ceil(value.length / 4);
    return {
      text,
      functionCalls,
      tokensIn: estimate(JSON.stringify(input)),
      tokensOut: estimate(text + (functionCalls.length ? JSON.stringify(functionCalls) : "")),
    };
  }
  const model = aiModel(task)!;
  const { temperature, maxOutputTokens } = options;
  if (provider === "caimex") {
    const builder = caimexRequestBuilder()!;
    const baseUrl = caimexBaseUrl()!;
    const { url, init } = builder.build({
      baseUrl,
      apiKey: env("CAIMEX_API_KEY"),
      model,
      task,
      input,
      options: { temperature, maxOutputTokens },
    });
    if (url.origin !== baseUrl.origin || url.username || url.password)
      throw new Error("CAIMEX request must use the configured origin");
    const res = await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw Object.assign(new Error("CAIMEX request failed"), { status: res.status });
    return builder.decode(res);
  }
  if (testClient) return testClient.generate({ ...input, temperature, maxOutputTokens });

  const { GoogleGenAI, FunctionCallingConfigMode } = await import("@google/genai");
  const key = env("GEMINI_API_KEY")!;
  const ai = new GoogleGenAI({
    apiKey: key,
    httpOptions: { timeout: TIMEOUT_MS, retryOptions: { attempts: 1 } },
  });
  const res = await ai.models.generateContent({
    model,
    contents: input.prompt,
    config: {
      systemInstruction: input.system,
      temperature: temperature ?? 0.2,
      maxOutputTokens: maxOutputTokens ?? 800,
      ...(input.functions
        ? {
            tools: [{ functionDeclarations: input.functions }],
            toolConfig: {
              functionCallingConfig: {
                mode: FunctionCallingConfigMode.ANY,
                allowedFunctionNames: input.functions.map((f) => f.name),
              },
            },
          }
        : {}),
    },
  });
  return {
    text: res.text ?? "",
    functionCalls: (res.functionCalls ?? []).map((c) => ({
      name: c.name ?? "",
      args: (c.args ?? {}) as Record<string, unknown>,
    })),
    tokensIn: res.usageMetadata?.promptTokenCount ?? null,
    tokensOut: res.usageMetadata?.candidatesTokenCount ?? null,
  };
}

/** Compatibility for the optional staff diagnostic and existing evaluation scripts. */
export async function aiClient(task: AiTask = "diagnostic"): Promise<AiClient | null> {
  if (!aiConfigured(task)) return null;
  return {
    generate: ({ system, prompt, functions, ...options }) =>
      generate(task, { system, prompt, functions }, options),
  };
}
