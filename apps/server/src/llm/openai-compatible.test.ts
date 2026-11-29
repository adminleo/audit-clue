import { expect, test } from "bun:test";
import { chatMessages, LlmError, llmModel, loadLlmConfig } from "./model.ts";

const local = loadLlmConfig({
  LLM_PROVIDER: "openai-compatible",
  LLM_BASE_URL: "http://127.0.0.1:11434/v1/",
  LLM_MODEL: "qwen3:8b",
});

test("config: Gemini by default; an OpenAI-compatible endpoint needs a base URL and a model, not a key", () => {
  expect(loadLlmConfig({})).toMatchObject({ provider: "gemini", enabled: false });
  expect(loadLlmConfig({ GEMINI_API_KEY: "k" })).toMatchObject({ provider: "gemini", enabled: true });
  expect(local).toMatchObject({
    provider: "openai-compatible",
    enabled: true,
    apiKey: null,
    modelReason: "qwen3:8b",
    baseUrl: "http://127.0.0.1:11434/v1",
  });
  expect(loadLlmConfig({ LLM_PROVIDER: "openai-compatible", LLM_MODEL: "x" }).enabled).toBe(false);
});

test("function calls get ids and their responses answer them in order", () => {
  const messages = chatMessages("sys", [
    { role: "user", parts: [{ text: "Who approved it?" }] },
    {
      role: "model",
      parts: [
        { functionCall: { name: "entry", args: { tx_id: "A" } } },
        { functionCall: { name: "entry", args: { tx_id: "B" } } },
      ],
    },
    {
      role: "user",
      parts: [
        { functionResponse: { name: "entry", response: { tx: "A" } } },
        { functionResponse: { name: "entry", response: { tx: "B" } } },
      ],
    },
  ]);
  expect(messages).toEqual([
    { role: "system", content: "sys" },
    { role: "user", content: "Who approved it?" },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "call_1", type: "function", function: { name: "entry", arguments: '{"tx_id":"A"}' } },
        { id: "call_2", type: "function", function: { name: "entry", arguments: '{"tx_id":"B"}' } },
      ],
    },
    { role: "tool", tool_call_id: "call_1", content: '{"tx":"A"}' },
    { role: "tool", tool_call_id: "call_2", content: '{"tx":"B"}' },
  ]);
});

test("requests carry tools and the JSON schema; answers map back to text and function calls", async () => {
  let sent: { url: string; init: RequestInit } | null = null;
  const http = (async (url: string, init: RequestInit) => {
    sent = { url, init };
    return Response.json({
      choices: [
        {
          message: {
            content: "Checking the entry.",
            tool_calls: [{ id: "x", type: "function", function: { name: "entry", arguments: '{"tx_id":"A"}' } }],
          },
        },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 5 },
    });
  }) as unknown as typeof fetch;
  const out = await llmModel(
    local,
    http,
  )({
    model: "qwen3:8b",
    system: "sys",
    contents: [{ role: "user", parts: [{ text: "hi" }] }],
    tools: [{ name: "entry", description: "one entry", parametersJsonSchema: { type: "object" } }],
    responseJsonSchema: { type: "object" },
  });
  expect(sent!.url).toBe("http://127.0.0.1:11434/v1/chat/completions");
  expect(new Headers(sent!.init.headers).has("Authorization")).toBe(false);
  const body = JSON.parse(sent!.init.body as string) as Record<string, unknown>;
  expect(body).toMatchObject({
    model: "qwen3:8b",
    temperature: 0,
    tools: [{ type: "function", function: { name: "entry", parameters: { type: "object" } } }],
    response_format: { type: "json_schema", json_schema: { name: "answer", schema: { type: "object" } } },
  });
  expect(out).toEqual({
    parts: [{ text: "Checking the entry." }, { functionCall: { name: "entry", args: { tx_id: "A" } } }],
    inputTokens: 12,
    outputTokens: 5,
  });
});

test("a key goes in the Authorization header; errors become LlmError", async () => {
  const cfg = { ...local, apiKey: "sk-local" };
  const http = (async (_url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer sk-local");
    return Response.json({ error: { message: "model not found" } }, { status: 404 });
  }) as unknown as typeof fetch;
  const call = llmModel(cfg, http)({ model: "m", system: "s", contents: [{ role: "user", parts: [{ text: "x" }] }] });
  expect(call).rejects.toBeInstanceOf(LlmError);
  expect(call).rejects.toThrow("HTTP 404: model not found");
});
