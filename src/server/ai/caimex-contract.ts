import type { AiInput, AiResponse, GenerationOptions } from "./client";
import type { AiTask } from "./routing";

/** CAIMEX serves an OpenAI-style chat API: POST {base}/chat/completions with a bearer key (https://api.caimex.ai/quickstart). */
export interface CaimexRequestBuilder {
  build(args: {
    baseUrl: URL;
    apiKey: string | undefined;
    model: string;
    task: AiTask;
    input: AiInput;
    options: Pick<GenerationOptions, "temperature" | "maxOutputTokens">;
  }): { url: URL; init: RequestInit };
  decode(response: Response): Promise<AiResponse>;
}

interface ChatBody {
  choices?: {
    message?: {
      content?: string | null;
      tool_calls?: { function?: { name?: string; arguments?: string } }[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function parseArgs(raw: string | undefined): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(raw || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const builder: CaimexRequestBuilder = {
  build({ baseUrl, apiKey, model, input, options }) {
    const base = baseUrl.href.replace(/\/+$/, "");
    const body = {
      model,
      stream: false,
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.prompt },
      ],
      temperature: options.temperature ?? 0.2,
      max_tokens: options.maxOutputTokens ?? 800,
      ...(input.functions?.length
        ? {
            tools: input.functions.map((f) => ({
              type: "function",
              function: {
                name: f.name,
                description: f.description,
                parameters: f.parametersJsonSchema,
              },
            })),
            tool_choice: "required",
          }
        : {}),
    };
    return {
      url: new URL(`${base}/chat/completions`),
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey ?? ""}` },
        body: JSON.stringify(body),
      },
    };
  },
  async decode(response) {
    const j = (await response.json()) as ChatBody;
    const msg = j.choices?.[0]?.message;
    return {
      text: typeof msg?.content === "string" ? msg.content : "",
      functionCalls: (msg?.tool_calls ?? []).map((c) => ({
        name: c.function?.name ?? "",
        args: parseArgs(c.function?.arguments),
      })),
      tokensIn: j.usage?.prompt_tokens ?? null,
      tokensOut: j.usage?.completion_tokens ?? null,
    };
  },
};

export function caimexRequestBuilder(): CaimexRequestBuilder | null {
  return builder;
}
