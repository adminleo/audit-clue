/** Gemini over plain fetch (generateContent, v1beta). The only module that sees GEMINI_API_KEY. */
import type { z } from "zod";

export type FunctionCall = { name: string; args?: Record<string, unknown> };
export type Part =
  | { text: string }
  | { functionCall: FunctionCall }
  | { functionResponse: { name: string; response: Record<string, unknown> } };
export type Content = { role: "user" | "model"; parts: Part[] };

export type FunctionDeclaration = { name: string; description: string; parametersJsonSchema: object };

export type GenerateRequest = {
  model: string;
  system: string;
  contents: Content[];
  tools?: FunctionDeclaration[];
  /** Structured output: the model must answer with JSON matching this schema. */
  responseJsonSchema?: object;
};

export type GenerateResult = { parts: Part[]; inputTokens: number; outputTokens: number };

/** Anything that answers a GenerateRequest; tests pass a fake, production uses `geminiModel`. */
export type Model = (req: GenerateRequest) => Promise<GenerateResult>;

export type LlmConfig = {
  apiKey: string | null;
  modelReason: string;
  modelExtract: string;
  /** The audit trail's wording (llm/trail.ts): the best-grounded model on FACTS Grounding v2 among those we can call. */
  modelTrail: string;
  timeoutMs: number;
  baseUrl: string;
};

export function loadLlmConfig(env: Record<string, string | undefined> = Bun.env): LlmConfig {
  return {
    apiKey: env.GEMINI_API_KEY || null,
    // An alias, not a pinned version: Google retires pinned models for new keys (2.5-flash now 404s).
    modelReason: env.GEMINI_MODEL_REASON || "gemini-flash-latest",
    modelExtract: env.GEMINI_MODEL_EXTRACT || "gemini-flash-latest",
    modelTrail: env.GEMINI_MODEL_TRAIL || "gemini-4-hydrogen",
    timeoutMs: Number(env.GEMINI_TIMEOUT_MS ?? 30_000),
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  };
}

/** zod → JSON schema for `responseJsonSchema` / `parametersJsonSchema` (no `$schema` key). */
export function jsonSchema(schema: z.ZodType): object {
  const { $schema: _, ...rest } = (schema.toJSONSchema() as Record<string, unknown>) ?? {};
  return rest;
}

export class LlmError extends Error {}

function parseResponse(body: unknown): GenerateResult {
  const b = body as {
    candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    promptFeedback?: { blockReason?: string };
  };
  const cand = b.candidates?.[0];
  if (!cand?.content?.parts?.length) {
    throw new LlmError(`empty response (${b.promptFeedback?.blockReason ?? cand?.finishReason ?? "no candidates"})`);
  }
  return {
    parts: cand.content.parts,
    inputTokens: b.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: b.usageMetadata?.candidatesTokenCount ?? 0,
  };
}

export function geminiModel(cfg: LlmConfig, http: typeof fetch = fetch): Model {
  const key = cfg.apiKey;
  if (!key) throw new LlmError("GEMINI_API_KEY is not set");
  return async (req) => {
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: req.contents,
      ...(req.tools?.length ? { tools: [{ functionDeclarations: req.tools }] } : {}),
      generationConfig: {
        temperature: 0,
        ...(req.responseJsonSchema
          ? { responseMimeType: "application/json", responseJsonSchema: req.responseJsonSchema }
          : {}),
      },
    };
    let res: Response;
    try {
      res = await http(`${cfg.baseUrl}/models/${encodeURIComponent(req.model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      throw new LlmError(
        (err as Error).name === "TimeoutError" ? `timeout after ${cfg.timeoutMs} ms` : "network error",
      );
    }
    const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!res.ok) throw new LlmError(`HTTP ${res.status}: ${json?.error?.message ?? res.statusText}`.slice(0, 300));
    return parseResponse(json);
  };
}

export const textOf = (parts: Part[]) =>
  parts
    .map((p) => ("text" in p ? p.text : ""))
    .join("")
    .trim();

export const callsOf = (parts: Part[]) => parts.flatMap((p) => ("functionCall" in p ? [p.functionCall] : []));
