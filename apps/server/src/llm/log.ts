/** Writes every Gemini call to the chDB trail table llm_calls: tokens, latency, ok/error. Never prompts or the key. */
import { randomUUID } from "node:crypto";
import { type Dataset, LlmCall } from "@audit-clue/contracts";
import type { Db } from "../db.ts";
import { LlmError, type Model } from "./model.ts";

export type LlmLog = (call: LlmCall) => Promise<void>;

const csvField = (v: string | number | boolean | null) =>
  v === null ? "\\N" : typeof v === "string" ? `"${v.replaceAll('"', '""')}"` : String(v);

/** ClickHouse DateTime64 text form, UTC. */
const chTime = (iso: string) => iso.replace("T", " ").replace("Z", "");

export function chdbLog(db: Db): LlmLog {
  return async (call) => {
    const c = LlmCall.parse(call);
    const row = [
      c.call_id,
      chTime(c.ts),
      c.dataset,
      c.purpose,
      c.model,
      c.lead_id,
      c.document_id,
      c.input_tokens,
      c.output_tokens,
      c.latency_ms,
      c.ok,
      c.error,
    ];
    await db.insertCsv("llm_calls", new TextEncoder().encode(`${row.map(csvField).join(",")}\n`));
  };
}

export type CallMeta = { dataset: Dataset; purpose: LlmCall["purpose"]; lead_id?: string | null };

/** Wraps a model so each call is timed and logged; errors are logged, then rethrown as LlmError. */
export function loggedModel(model: Model, log: LlmLog, meta: CallMeta, secret: string | null = null): Model {
  // Belt and braces: an upstream message must never carry the key into the trail.
  const scrub = (msg: string) => (secret ? msg.replaceAll(secret, "[redacted]") : msg);
  return async (req) => {
    const started = performance.now();
    const base = {
      call_id: randomUUID(),
      ts: new Date().toISOString(),
      dataset: meta.dataset,
      purpose: meta.purpose,
      model: req.model,
      lead_id: meta.lead_id ?? null,
      document_id: null,
    };
    const write = (call: LlmCall) =>
      log(call).catch((err: Error) => console.error("llm_calls insert failed:", err.message));
    try {
      const res = await model(req);
      await write({
        ...base,
        input_tokens: res.inputTokens,
        output_tokens: res.outputTokens,
        latency_ms: Math.round(performance.now() - started),
        ok: true,
        error: null,
      });
      return res;
    } catch (err) {
      const message = scrub(err instanceof Error ? err.message : String(err)).slice(0, 300);
      await write({
        ...base,
        input_tokens: 0,
        output_tokens: 0,
        latency_ms: Math.round(performance.now() - started),
        ok: false,
        error: message,
      });
      throw new LlmError(message);
    }
  };
}
