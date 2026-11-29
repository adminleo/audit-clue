import { useEffect, useState } from "react";
import { z } from "zod";
import { api } from "../api.ts";

type Request =
  | { suggestion_id: string; tx_ids?: string[] }
  | { tx_ids: string[]; reason: string; lead_id: string | null };
const Explanation = z.object({ why: z.string().trim().min(1) });

/** A records-desk request retrieves the available bundle for each entry. A particular document can be missing. */
export function RequestedRecords({ label, entries }: { label: string; entries: readonly string[] }) {
  const record =
    label.startsWith("Request ") && label !== "Request supporting docs"
      ? label.slice(8).replace("commission calc", "commission calculation")
      : null;
  return (
    <div>
      <h3 className="text-sm font-semibold text-ink">What is requested?</h3>
      <p className="mt-1 text-sm text-ink-2">
        Supporting records for {entries.length === 1 ? "this ledger entry" : "these ledger entries"}.
        {record && ` Look for ${record}.`}
      </p>
      <p className="num mt-1 max-h-24 overflow-y-auto break-words text-sm text-ink">{entries.join(", ")}</p>
    </div>
  );
}

/** Generate wording only for the request being reviewed. The deterministic reason remains readable during loading. */
export function RequestReason({
  request,
  fallback,
  enabled,
}: {
  request: Request;
  fallback: string;
  enabled: boolean;
}) {
  const body = JSON.stringify(request);
  const [result, setResult] = useState<{ body: string; why: string | null }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    api("/api/llm/request-reason", Explanation, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: controller.signal,
    }).then(
      ({ why }) => {
        if (!controller.signal.aborted) setResult({ body, why });
      },
      () => {
        if (!controller.signal.aborted) setResult({ body, why: null });
      },
    );
    return () => controller.abort();
  }, [body, enabled]);

  const current = enabled && result?.body === body ? result : undefined;
  const source = current?.why
    ? "Gemini explanation"
    : enabled && !current
      ? "Preparing Gemini explanation…"
      : "Gemini unavailable · request details";
  return (
    <div>
      <h3 className="text-sm font-semibold text-ink">Why is this document requested?</h3>
      <div aria-live="polite" aria-atomic="true">
        <p className="mt-1 text-sm leading-relaxed text-ink-2">{current?.why ?? fallback}</p>
        <p className="mt-1 text-xs text-muted">{source}</p>
      </div>
    </div>
  );
}
