import { useEffect, useState } from "react";
import { z } from "zod";
import { PbcLogEntry } from "@audit-clue/contracts";
import { api } from "../api.ts";

// Response shapes of /api/llm/* (server: apps/server/src/llm). Not in contracts yet, see llm/README.md.
export const LlmStatus = z.object({ enabled: z.boolean(), model: z.string().nullable() });

const NextStepResponse = z.object({
  next: z
    .object({
      title: z.string(),
      why: z.string(),
      cost_units: z.int(),
      primary_action: z.object({
        kind: z.literal("request_documents"),
        tx_ids: z.array(z.string()),
        lead_id: z.string().nullable(),
        reason: z.string(),
      }),
    })
    .nullable(),
});
type NextStep = NonNullable<z.infer<typeof NextStepResponse>["next"]>;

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
 * The planner's next document request, explained in plain language by Gemini.
 * One primary button: the auditor (not the model) sends the request through /api/pbc.
 */
export function NextStepCard({ leadId, onRequested }: { leadId?: string; onRequested?: (r: PbcLogEntry) => void }) {
  const enabled = useLlmEnabled();
  const [step, setStep] = useState<NextStep | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PbcLogEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api("/api/llm/next-step", NextStepResponse, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(leadId ? { lead_id: leadId } : {}),
    }).then(
      (r) => {
        if (!live) return;
        setStep(r.next);
        setError(null);
      },
      (err: Error) => live && setError(err.message),
    );
    return () => {
      live = false;
    };
  }, [enabled, leadId, tick]);

  async function request(s: NextStep) {
    setBusy(true);
    try {
      const r = await api("/api/pbc", PbcLogEntry, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tx_ids: s.primary_action.tx_ids,
          reason: s.primary_action.reason,
          lead_id: s.primary_action.lead_id,
        }),
      });
      setResult(r);
      onRequested?.(r);
      setStep(undefined);
      setTick((t) => t + 1);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  if (!enabled) return null;
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <p className="text-[12px] text-muted">Next step</p>
      {error && <p className="error mt-1.5 text-[13px]">{error}</p>}
      {step === undefined && !error && <p className="mt-1.5 text-muted">Working out the next step…</p>}
      {step === null && <p className="mt-1.5 text-muted">No document worth requesting for the open leads.</p>}
      {step && (
        <>
          <p className="mt-1.5 font-medium">{step.title}</p>
          <p className="mt-1 text-[13px] text-ink-2">{step.why}</p>
          <p className="num mt-2 text-[12px] text-muted">
            {step.primary_action.tx_ids.join(", ")} · {step.cost_units} unit{step.cost_units === 1 ? "" : "s"}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void request(step)}
            className="mt-3 rounded-lg bg-ink px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-40"
          >
            Request document · {step.cost_units} unit{step.cost_units === 1 ? "" : "s"}
          </button>
        </>
      )}
      {result && (
        <p className="mt-2 text-[12px] text-muted">
          Last request: {result.mode}, {result.units_charged} unit(s), {result.document_ids.length} document(s)
          {result.error && <span className="error"> · {result.error}</span>}
        </p>
      )}
      <p className="mt-3 text-[11px] text-faint">Chosen by the planner, explained by Gemini.</p>
    </div>
  );
}
