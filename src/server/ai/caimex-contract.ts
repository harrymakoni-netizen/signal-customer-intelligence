import type { AiInput, AiResponse, GenerationOptions } from "./client";
import type { AiTask } from "./routing";

/** Internal SIGNAL interface. CAIMEX's URL path, authentication and wire format are pending. */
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

/** Install the documented builder here when the CAIMEX API contract is available. */
export function caimexRequestBuilder(): CaimexRequestBuilder | null {
  return null;
}
