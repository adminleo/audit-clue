import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import type { z } from "zod";
import { type AccusationDraft, PayloadValidation } from "@audit-clue/contracts";
import { api } from "../api.ts";

export function DraftCheck({
  draft,
  documentLabels = {},
}: {
  draft: AccusationDraft;
  documentLabels?: Record<string, string>;
}) {
  const [reasoning, setReasoning] = useState(draft.reasoning);
  const [documents, setDocuments] = useState(draft.document_ids);
  const [entries, setEntries] = useState(draft.transaction_ids);
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<z.infer<typeof PayloadValidation> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function validate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setCopied(false);
    setError("");
    setResult(null);
    const payload = {
      name: draft.name,
      employee_id: draft.employee_id,
      transaction_ids: entries,
      document_ids: documents,
      reasoning,
    };
    try {
      setResult(
        await api(`/api/drafts/${encodeURIComponent(draft.draft_id)}/validate`, PayloadValidation, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function copyPayload() {
    if (!result?.valid || !result.payload) return;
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
            setResult(null);
            setError("");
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
                  setResult(null);
                  setError("");
                }}
              />
              <Link className="num" to={`/app/entry/${encodeURIComponent(id)}`}>
                {id}
              </Link>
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
                  setResult(null);
                  setError("");
                }}
              />
              <Link to={`/app/doc/${encodeURIComponent(id)}`}>{documentLabels[id] ?? "Supporting record"}</Link>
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
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="text-muted">Payload for human review</p>
                <button type="button" onClick={() => void copyPayload()}>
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
