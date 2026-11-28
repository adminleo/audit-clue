import { useEffect, useState } from "react";
import { z } from "zod";
import { api } from "../api.ts";

// Response shapes of /api/llm/* (server: apps/server/src/llm). Not in contracts yet, see llm/README.md.
export const LlmStatus = z.object({ enabled: z.boolean(), model: z.string().nullable() });

export const LlmNextStep = z.object({
  title: z.string(),
  why: z.string(),
  cost_units: z.number().int(),
  primary_action: z.object({
    kind: z.literal("request_documents"),
    tx_ids: z.array(z.string()),
    lead_id: z.string().nullable(),
    reason: z.string(),
  }),
});
export type LlmNextStep = z.infer<typeof LlmNextStep>;

const LlmNextStepEnvelope = z.object({ next: LlmNextStep.nullable() });

/** `true` once /api/llm/status says Gemini is configured; the Gemini features stay hidden otherwise. */
export function useLlmEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    api("/api/llm/status", LlmStatus).then(
      (s) => live && setEnabled(s.enabled),
      () => live && setEnabled(false),
    );
    return () => {
      live = false;
    };
  }, []);
  return enabled;
}

/**
 * Fetches Gemini's plain-English wording for the deterministic planner's next request.
 * Returns `null` whenever Gemini is disabled, unavailable, or there is no open request.
 */
export function useLlmNextStep(enabled: boolean, reloadKey = 0, leadId?: string): LlmNextStep | null {
  const [next, setNext] = useState<LlmNextStep | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api("/api/llm/next-step", LlmNextStepEnvelope, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(leadId ? { lead_id: leadId } : {}),
    }).then(
      (res) => live && setNext(res.next),
      () => live && setNext(null),
    );
    return () => {
      live = false;
    };
  }, [enabled, reloadKey, leadId]);
  return enabled ? next : null;
}
