/**
 * The one irreversible action, at the bottom of the case: sending in the verdict. It says in plain words what is
 * sent; "Send accusation" appears only when the server's gates all pass (pbc/accuse.ts) and asks once more in a
 * dialog (person, entries, documents) before anything is sent. No phone step-up (dropped in v1.7). On a laptop it
 * shows the exact JSON instead and never sends.
 */
import { useState } from "react";
import { AccuseResult, AccuseStatus, type AccusationDraft } from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { useSession } from "../session.tsx";
import { Btn } from "../wb/ui.tsx";

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/**
 * `verdict` is the draft's last proof check. Sending opens only when it is "proven": a wrong accusation costs points,
 * so "strong" is not enough (the server refuses it too).
 */
export function ReleaseGate({
  draft,
  verdict,
  onSent = () => {},
}: {
  draft: AccusationDraft;
  verdict: "proven" | "strong" | "insufficient" | null;
  onSent?: () => void;
}) {
  const { user } = useSession();
  const canRelease = user.role === "admin" || user.role === "auditor";
  const documents = draft.document_ids.length + draft.zip_paths.length;
  const accuseUrl = `/api/wb/drafts/${encodeURIComponent(draft.draft_id)}/accuse`;

  return (
    <section id="send-verdict" aria-label="Send in the verdict" className="rounded-xl border border-line bg-panel p-5">
      <h2 className="text-[17px] font-semibold">Send in the verdict</h2>
      <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
        Accuse <span className="font-medium text-ink">{draft.name || "the person the documents name"}</span>, based on{" "}
        <span className="num">{draft.transaction_ids.length}</span> ledger{" "}
        {draft.transaction_ids.length === 1 ? "entry" : "entries"} and <span className="num">{documents}</span>{" "}
        {documents === 1 ? "document" : "documents"}
        {draft.neighbours_cleared.length > 0 && (
          <>
            , with <span className="num">{draft.neighbours_cleared.length}</span> colleagues cleared
          </>
        )}
        . You confirm it once more before it is sent.
      </p>

      {draft.needs.length > 0 && draft.document_ids.length === 0 && (
        <p className="mt-3 text-[14px]">
          <b>Needs documents.</b> Request first:{" "}
          {draft.needs.map((n) => (
            <span key={n.tx_id} className="num">
              {n.tx_id}{" "}
            </span>
          ))}
          . The accusation picks up the documents and runs the proof check by itself.
        </p>
      )}

      <div className="mt-4">
        {!canRelease ? (
          <p className="text-[14px] text-muted">Only admins and auditors send in a verdict.</p>
        ) : verdict !== "proven" ? (
          <p className="text-[13px] text-muted">
            {verdict
              ? `The proof check says “${verdict}”. Only a proven verdict can be sent: a wrong accusation costs points.`
              : "The proof check has not run yet. Only a proven verdict can be sent."}
          </p>
        ) : draft.document_ids.length === 0 ? (
          <p className="text-[14px] text-muted">
            Sending needs at least one received document cited in the accusation; the send checks the rest.
          </p>
        ) : (
          <SendAccusation url={accuseUrl} onSent={onSent} />
        )}
      </div>
    </section>
  );
}

/** The gates the server checks before /accuse, the exact JSON, and the one button that sends it. */
export function SendAccusation({ url, onSent }: { url: string; onSent: () => void }) {
  const state = useApi(url, AccuseStatus);
  const [result, setResult] = useState<AccuseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const s = state.data;

  async function send() {
    setConfirming(false);
    setBusy(true);
    setError(null);
    try {
      setResult(await api(url, AccuseResult, post({})));
      onSent();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      state.reload();
    }
  }

  if (!s) return <p className="mt-3 mb-0 text-[13px] text-muted">{state.error ?? "Checking the gates…"}</p>;
  return (
    <AccuseView
      s={s}
      result={result}
      error={error}
      busy={busy}
      confirming={confirming}
      onAsk={() => setConfirming(true)}
      onCancel={() => setConfirming(false)}
      onSend={() => void send()}
    />
  );
}

/**
 * What the sender shows: the button only when every gate passes, else the failed gates; on a laptop the JSON. The
 * button asks first (`confirming`): person, entries and documents, then "Send" or "Cancel".
 */
export function AccuseView({
  s,
  result,
  error,
  busy,
  confirming = false,
  onAsk = () => {},
  onCancel = () => {},
  onSend,
}: {
  s: AccuseStatus;
  result: AccuseResult | null;
  error: string | null;
  busy: boolean;
  confirming?: boolean;
  onAsk?: () => void;
  onCancel?: () => void;
  onSend: () => void;
}) {
  const failed = s.gates.filter((g) => !g.ok);
  return (
    <div className="mt-4">
      {result ? (
        <p className="m-0 font-medium">
          {result.sent
            ? `Sent · accusation ${result.accusation_id ?? "recorded"}`
            : `Not accepted (HTTP ${result.http_status})`}
        </p>
      ) : s.can_send && confirming ? (
        <div
          role="dialog"
          aria-label="Confirm the accusation"
          className="rounded-lg border border-line bg-bg p-4 text-[14px]"
        >
          <p className="font-medium">Send this accusation to the challenge server?</p>
          <dl className="mt-2 grid grid-cols-[8rem_1fr] gap-y-1 text-[13px]">
            <dt className="text-muted">Person</dt>
            <dd>
              {s.payload.name} <span className="num text-muted">{s.payload.employee_id}</span>
            </dd>
            <dt className="text-muted">Ledger entries</dt>
            <dd className="num">{s.payload.transaction_ids.length}</dd>
            <dt className="text-muted">Documents</dt>
            <dd className="num">{s.payload.document_ids.length}</dd>
          </dl>
          <p className="mt-2 text-[12px] text-muted">A wrong accusation costs points. A sent one can be withdrawn.</p>
          <div className="mt-3 flex gap-2">
            <Btn kind="primary" disabled={busy} onClick={onSend}>
              Send
            </Btn>
            <Btn kind="ghost" onClick={onCancel}>
              Cancel
            </Btn>
          </div>
        </div>
      ) : s.can_send ? (
        <Btn kind="primary" disabled={busy} onClick={onAsk}>
          {busy ? "Sending…" : "Send accusation"}
        </Btn>
      ) : (
        <p className="m-0 text-[13px] text-muted">Not sendable yet:</p>
      )}
      {error && (
        <p role="alert" className="mt-2 mb-0 text-[13px] text-refutes">
          {error}
        </p>
      )}
      {failed.length > 0 && (
        <ul className="mt-3 mb-0 pl-5 text-[13px] text-muted">
          {failed.map((g) => (
            <li key={g.id}>{g.detail}</li>
          ))}
        </ul>
      )}
      {s.preview_only && (
        <details className="mt-3 text-[13px]">
          <summary className="cursor-pointer text-muted">Exact JSON the challenge server would receive</summary>
          <pre className="mt-2 overflow-x-auto rounded-md border border-line bg-bg p-3 text-[12px]">
            {JSON.stringify(s.payload, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}
