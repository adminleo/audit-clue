/**
 * Gemini over plain fetch (generateContent, v1beta), or any OpenAI-compatible chat endpoint (LLM_PROVIDER=openai-compatible:
 * Ollama, LM Studio, llama.cpp, vLLM, for open-weights models on your own machine). The only module that sees the keys.
 */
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
  provider: "gemini" | "openai-compatible";
  /** A model is set up: Gemini with a key, or an OpenAI-compatible endpoint with a model name (a key is optional). */
  enabled: boolean;
  apiKey: string | null;
  modelReason: string;
  modelExtract: string;
  /** The audit trail's wording (llm/trail.ts): the best-grounded model on FACTS Grounding v2 among those we can call. */
  modelTrail: string;
  timeoutMs: number;
  baseUrl: string;
};

export function loadLlmConfig(env: Record<string, string | undefined> = Bun.env): LlmConfig {
  if (env.LLM_PROVIDER === "openai-compatible") {
    const baseUrl = (env.LLM_BASE_URL ?? "").replace(/\/+$/, "");
    const model = env.LLM_MODEL ?? "";
    return {
      provider: "openai-compatible",
      enabled: Boolean(baseUrl && model),
      apiKey: env.LLM_API_KEY || null,
      modelReason: model,
      modelExtract: model,
      modelTrail: model,
      // Local models on a laptop answer slower than Gemini.
      timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 120_000),
      baseUrl,
    };
  }
  const apiKey = env.GEMINI_API_KEY || null;
  return {
    provider: "gemini",
    enabled: Boolean(apiKey),
    apiKey,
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

/** The configured model: Gemini or the OpenAI-compatible endpoint. */
export function llmModel(cfg: LlmConfig, http: typeof fetch = fetch): Model {
  return cfg.provider === "openai-compatible" ? openAiCompatibleModel(cfg, http) : geminiModel(cfg, http);
}

type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

/** Gemini-shaped contents → chat messages; function calls get ids, their responses answer them in order. */
export function chatMessages(system: string, contents: Content[]): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: "system", content: system }];
  const open = new Map<string, string[]>();
  let n = 0;
  for (const c of contents) {
    const text = textOf(c.parts);
    if (c.role === "model") {
      const calls = callsOf(c.parts).map((call): ToolCall => {
        const id = `call_${++n}`;
        open.set(call.name, [...(open.get(call.name) ?? []), id]);
        return { id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) } };
      });
      messages.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    for (const p of c.parts) {
      if (!("functionResponse" in p)) continue;
      const id = open.get(p.functionResponse.name)?.shift() ?? `call_${++n}`;
      messages.push({ role: "tool", tool_call_id: id, content: JSON.stringify(p.functionResponse.response) });
    }
    if (text) messages.push({ role: "user", content: text });
  }
  return messages;
}

export function openAiCompatibleModel(cfg: LlmConfig, http: typeof fetch = fetch): Model {
  if (!cfg.baseUrl || !cfg.modelReason) throw new LlmError("LLM_BASE_URL and LLM_MODEL are not set");
  return async (req) => {
    const body = {
      model: req.model,
      temperature: 0,
      messages: chatMessages(req.system, req.contents),
      ...(req.tools?.length
        ? {
            tools: req.tools.map((t) => ({
              type: "function",
              function: { name: t.name, description: t.description, parameters: t.parametersJsonSchema },
            })),
          }
        : {}),
      ...(req.responseJsonSchema
        ? { response_format: { type: "json_schema", json_schema: { name: "answer", schema: req.responseJsonSchema } } }
        : {}),
    };
    let res: Response;
    try {
      res = await http(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      throw new LlmError(
        (err as Error).name === "TimeoutError" ? `timeout after ${cfg.timeoutMs} ms` : "network error",
      );
    }
    const json = (await res.json().catch(() => null)) as {
      error?: { message?: string } | string;
      choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    } | null;
    if (!res.ok) {
      const message = typeof json?.error === "string" ? json.error : json?.error?.message;
      throw new LlmError(`HTTP ${res.status}: ${message ?? res.statusText}`.slice(0, 300));
    }
    const msg = json?.choices?.[0]?.message;
    const parts: Part[] = [];
    if (msg?.content) parts.push({ text: msg.content });
    for (const call of msg?.tool_calls ?? []) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
      } catch {
        throw new LlmError(`tool call ${call.function.name} has arguments that are not JSON`);
      }
      parts.push({ functionCall: { name: call.function.name, args } });
    }
    if (!parts.length) throw new LlmError(`empty response (${json?.choices?.[0]?.finish_reason ?? "no choices"})`);
    return { parts, inputTokens: json?.usage?.prompt_tokens ?? 0, outputTokens: json?.usage?.completion_tokens ?? 0 };
  };
}

export const textOf = (parts: Part[]) =>
  parts
    .map((p) => ("text" in p ? p.text : ""))
    .join("")
    .trim();

export const callsOf = (parts: Part[]) => parts.flatMap((p) => ("functionCall" in p ? [p.functionCall] : []));
