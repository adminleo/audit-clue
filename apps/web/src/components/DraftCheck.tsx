import { type FormEvent, useState } from "react";
import { z } from "zod";
import { type AccusationDraft, PayloadValidation, ProofVerdict } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { SourceChip } from "../wb/ui.tsx";

export function DraftCheck({
  draft,
  documentLabels = {},
  onProof,
}: {
  draft: AccusationDraft;
  documentLabels?: Record<string, string>;
  /** Told the verdict after each proof check (null when the draft is changed and must be checked again). */
  onProof?: (verdict: z.infer<typeof ProofVerdict>["verdict"] | null) => void;
}) {
  const [reasoning, setReasoning] = useState(draft.reasoning);
  const [documents, setDocuments] = useState(draft.document_ids);
  const [entries, setEntries] = useState(draft.transaction_ids);
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<z.infer<typeof PayloadValidation> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState<z.infer<typeof ProofVerdict> | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideHash, setOverrideHash] = useState("");
  const proven = proof?.verdict === "proven";
  const released = proven || !!overrideHash;
  function reset() {
    setResult(null);
    setProof(null);
    onProof?.(null);
    setOverrideHash("");
    setError("");
  }
  async function recordOverride() {
    if (!proof || proven) return;
    try {
      const r = await api(
        `/api/drafts/${encodeURIComponent(draft.draft_id)}/override`,
        z.object({ recorded: z.string() }),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ verdict: proof.verdict, reason: overrideReason }),
        },
      );
      setOverrideHash(r.recorded);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function validate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setCopied(false);
    reset();
    const payload = {
      name: draft.name,
      employee_id: draft.employee_id,
      transaction_ids: entries,
      document_ids: documents,
      reasoning,
    };
    const post = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) };
    try {
      const validation = await api(
        `/api/drafts/${encodeURIComponent(draft.draft_id)}/validate`,
        PayloadValidation,
        post,
      );
      setResult(validation);
      // The documents must prove the case on their own before the payload can be released.
      if (validation.valid) {
        const checked = await api(`/api/drafts/${encodeURIComponent(draft.draft_id)}/proof`, ProofVerdict, post);
        setProof(checked);
        onProof?.(checked.verdict);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function copyPayload() {
    if (!result?.valid || !result.payload || !released) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(result.payload, null, 2));
      setCopied(true);
    } catch {
      setError("Clipboard unavailable. Select the JSON below to copy it.");
    }
  }
  return (
    <form onSubmit={validate} className="rounded-xl border border-line bg-panel p-5">
      <fieldset disabled={busy}>
        <legend className="text-[15px] font-semibold">Review the draft for {draft.name}</legend>
        <label className="mt-3 block text-[13px] font-medium" htmlFor="reasoning">
          Reasoning
        </label>
        <textarea
          id="reasoning"
          value={reasoning}
          onChange={(e) => {
            setReasoning(e.target.value);
            reset();
          }}
          rows={5}
          className="mt-1 w-full"
        />
        <p className="text-[12px] text-muted">{reasoning.length.toLocaleString()} / 4,000 characters</p>
        <fieldset className="my-3">
          <legend className="mb-1 text-[13px] font-medium">Cited ledger entries</legend>
          {draft.transaction_ids.map((id) => (
            <div key={id} className="flex items-baseline gap-2 py-0.5 text-[13px]">
              <input
                type="checkbox"
                aria-label={`Cite ledger entry ${id}`}
                checked={entries.includes(id)}
                onChange={(e) => {
                  setEntries(e.target.checked ? [...entries, id] : entries.filter((entry) => entry !== id));
                  reset();
                }}
              />
              <SourceChip source={{ source_id: `tx:${id}`, label: id }} />
            </div>
          ))}
        </fieldset>
        <fieldset className="my-3">
          <legend className="mb-1 text-[13px] font-medium">Cited documents</legend>
          {draft.document_ids.map((id) => (
            <div key={id} className="flex flex-wrap items-baseline gap-2 py-0.5 text-[13px]">
              <input
                type="checkbox"
                aria-label={`Cite ${documentLabels[id] ?? id}`}
                checked={documents.includes(id)}
                onChange={(e) => {
                  setDocuments(e.target.checked ? [...documents, id] : documents.filter((d) => d !== id));
                  reset();
                }}
              />
              <SourceChip source={{ source_id: `doc:${id}`, label: documentLabels[id] ?? "Supporting record" }} />
              <span className="num break-all text-[11px] text-muted">{id}</span>
            </div>
          ))}
        </fieldset>
        <button type="submit">{busy ? "Checking…" : "Validate draft"}</button>
      </fieldset>
      {error && (
        <p role="alert" className="error mt-3">
          {error}
        </p>
      )}
      {result && (
        <div aria-live="polite" className="mt-4 border-t border-line pt-3">
          {result.valid && result.payload ? (
            <>
              <p className="font-semibold text-supports">Draft validated locally</p>
              {proof && <ProofPanel proof={proof} />}
              {proof && !proven && !overrideHash && (
                <div className="mt-3">
                  <label className="block text-[13px] font-medium" htmlFor="override-reason">
                    Copy the payload anyway? Write why (recorded in the audit trail). Freigeben stays locked until the
                    check says proven.
                  </label>
                  <textarea
                    id="override-reason"
                    rows={2}
                    className="mt-1 w-full"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={overrideReason.trim().length < 20}
                    onClick={() => void recordOverride()}
                  >
                    Record reason
                  </button>
                </div>
              )}
              {overrideHash && (
                <p className="mt-2 text-[12px] text-muted">
                  Below “proven”: the payload can be copied, Freigeben stays locked. Reason recorded in the audit trail{" "}
                  <span className="num">{overrideHash.slice(0, 12)}</span>
                </p>
              )}
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="text-muted">Payload for human review</p>
                <button type="button" disabled={!released} onClick={() => void copyPayload()}>
                  {copied ? "Copied" : "Copy JSON"}
                </button>
              </div>
              <pre className="num mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-bg p-3 text-[12px]">
                {JSON.stringify(result.payload, null, 2)}
              </pre>
            </>
          ) : (
            <>
              <p className="font-semibold text-refutes">Draft needs changes</p>
              <ul>
                {result.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </form>
  );
}

const VERDICT_TONE = { proven: "text-supports", strong: "text-final", insufficient: "text-refutes" } as const;
const CHECK_LABEL: Record<string, string> = {
  citations: "Entries and documents exist",
  quotes_verbatim: "Quotes appear in the documents",
  names_person: "A document names the person",
  benefit: "Benefit shown",
  concealment: "Concealment shown",
  independent_documents: "Two or more documents support it",
};

/** What the cited documents prove on their own: verdict, every check with its reason, and what is missing. */
function ProofPanel({ proof }: { proof: z.infer<typeof ProofVerdict> }) {
  return (
    <section aria-label="Proof check" className="mt-3 rounded-lg border border-line p-3">
      <p className={`font-semibold ${VERDICT_TONE[proof.verdict]}`}>
        Proof check: {proof.verdict}
        {proof.verdict !== "proven" && " (the documents do not yet prove the case on their own)"}
      </p>
      <ul className="mt-2 space-y-1 text-[13px]">
        {proof.checks.map((c) => (
          <li key={c.id}>
            <span aria-hidden="true">{c.ok ? "✓" : "✗"}</span>{" "}
            <span className="font-medium">{CHECK_LABEL[c.id] ?? c.id}</span>
            <span className="text-muted"> · {c.detail}</span>
          </li>
        ))}
      </ul>
      {proof.missing.length > 0 && (
        <div className="mt-2 text-[13px]">
          <p className="font-medium">Still missing</p>
          <ul className="list-disc pl-5 text-muted">
            {proof.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
