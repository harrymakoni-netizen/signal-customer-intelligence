// Gemini access, server-side only, through Google's official Gen AI SDK (@google/genai).
// GEMINI_API_KEY is read from the environment on the server; it is never sent to the browser, never logged,
// and never appears in tests (tests install a mock with setAiClientForTests).
export const DEFAULT_MODEL = "gemini-3.8-flash"; // see docs/AI.md for why
export const aiModel = () => process.env["GEMINI_MODEL"]?.trim() || DEFAULT_MODEL;
/**
 * Master switch, OFF by default: Gemini is used only when SIGNAL_AI_ENABLED=true AND GEMINI_API_KEY is set.
 * While off, no AI route answers, nothing is sent to Google, and a key that happens to be set is ignored.
 */
export const aiEnabled = () => process.env["SIGNAL_AI_ENABLED"]?.trim().toLowerCase() === "true";
export const aiConfigured = () =>
  aiEnabled() && (!!process.env["GEMINI_API_KEY"]?.trim() || !!testClient);

export interface FunctionDecl {
  name: string;
  description: string;
  parametersJsonSchema: unknown;
}
export interface AiRequest {
  system: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  /** Function calling: the model may only call these, and must call one (mode ANY). */
  functions?: FunctionDecl[];
}
export interface AiResponse {
  text: string;
  functionCalls: { name: string; args: Record<string, unknown> }[];
  tokensIn: number | null;
  tokensOut: number | null;
}
export interface AiClient {
  generate(req: AiRequest): Promise<AiResponse>;
}

let testClient: AiClient | null = null;
/** Tests only: install a mock (or null to remove it). Never a real key in tests. */
export function setAiClientForTests(c: AiClient | null) {
  testClient = c;
  real = null;
}

let real: AiClient | null = null;
const TIMEOUT_MS = 20_000;

/** The client, or null when AI is off (no GEMINI_API_KEY): every feature then uses its template. */
export async function aiClient(): Promise<AiClient | null> {
  if (!aiEnabled()) return null;
  if (testClient) return testClient;
  const key = process.env["GEMINI_API_KEY"]?.trim();
  if (!key) return null;
  if (real) return real;
  const { GoogleGenAI, FunctionCallingConfigMode } = await import("@google/genai");
  const ai = new GoogleGenAI({ apiKey: key, httpOptions: { timeout: TIMEOUT_MS } });
  real = {
    async generate(req) {
      const res = await ai.models.generateContent({
        model: aiModel(),
        contents: req.prompt,
        config: {
          systemInstruction: req.system,
          temperature: req.temperature ?? 0.2,
          maxOutputTokens: req.maxOutputTokens ?? 800,
          ...(req.functions
            ? {
                tools: [{ functionDeclarations: req.functions }],
                toolConfig: {
                  functionCallingConfig: {
                    mode: FunctionCallingConfigMode.ANY,
                    allowedFunctionNames: req.functions.map((f) => f.name),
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
    },
  };
  return real;
}
