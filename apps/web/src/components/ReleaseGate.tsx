/**
 * The one irreversible action: releasing an accusation. Shows what is being released, then "Freigeben" starts a
 * Vonage step-up bound to exactly this draft (fresh for 10 minutes). "Send accusation" unlocks only when the server's
 * gates all pass (pbc/accuse.ts); on a laptop it shows the exact JSON instead and never sends.
 */
import { useCallback, useState } from "react";
import {
  AccuseResult,
  AccuseStatus,
  type AccusationDraft,
  type LoginResponse,
  LoginResponse as Challenge,
  StepUpStatus,
} from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { useSession } from "../session.tsx";
import { SecondFactor } from "./SecondFactor.tsx";

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * `verdict` is the draft's last proof check. Freigeben is enabled only when it is "proven": a wrong accusation
 * costs points, so "strong" is not enough (the server refuses it too).
 */
export function ReleaseGate({
  draft,
  verdict,
}: {
  draft: AccusationDraft;
  verdict: "proven" | "strong" | "insufficient" | null;
}) {
  const { user } = useSession();
  const status = useApi(`/api/auth/stepup/${encodeURIComponent(draft.draft_id)}`, StepUpStatus);
  const [challenge, setChallenge] = useState<LoginResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canRelease = user.role === "admin" || user.role === "auditor";
  const documents = draft.document_ids.length + draft.zip_paths.length;

  async function release() {
    setBusy(true);
    setError(null);
    try {
      setChallenge(await api("/api/auth/stepup", Challenge, post({ draft_id: draft.draft_id })));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const reload = status.reload;
  const approved = useCallback(() => {
    setChallenge(null);
    reload();
  }, [reload]);
  const restart = useCallback((message: string) => {
    setChallenge(null);
    setError(message);
  }, []);

  const fresh = status.data?.approved ? status.data : null;
  const accuseUrl = `/api/wb/drafts/${encodeURIComponent(draft.draft_id)}/accuse`;

  return (
    <div className="my-6 max-w-2xl rounded-xl border border-line bg-panel p-6">
      <h3 className="mt-0 text-[17px] font-semibold">Release the saved draft</h3>
      <dl className="mt-4 grid grid-cols-[9rem_1fr] gap-y-2 text-[14px]">
        <dt className="text-muted">Person</dt>
        <dd className="m-0 font-medium">
          {draft.name} <span className="num text-[12px] font-normal text-muted">{draft.employee_id}</span>
        </dd>
        <dt className="text-muted">Ledger entries</dt>
        <dd className="num m-0">{draft.transaction_ids.length}</dd>
        <dt className="text-muted">Documents</dt>
        <dd className="num m-0">{documents}</dd>
        <dt className="text-muted">Neighbours cleared</dt>
        <dd className="num m-0">{draft.neighbours_cleared.length}</dd>
        <dt className="text-muted">Dataset</dt>
        <dd className="m-0">{draft.dataset}</dd>
      </dl>
      <p className="mt-4 text-[13px] text-muted">
        The phone confirmation applies to the saved draft and expires after 10 minutes. Changes in the local validator
        apply to the copied payload.
      </p>

      {error && (
        <p role="alert" className="mt-4 text-[14px] text-refutes">
          {error}
        </p>
      )}

      {draft.needs.length > 0 && draft.document_ids.length === 0 && (
        <p className="mt-4 text-[14px]">
          <b>Needs documents.</b> Request first:{" "}
          {draft.needs.map((n) => (
            <span key={n.tx_id} className="num">
              {n.tx_id}
            </span>
          ))}
          . Then run the proof check.
        </p>
      )}

      {!canRelease ? (
        <p className="mt-5 text-[14px] text-muted">Only admins and auditors release accusations.</p>
      ) : fresh ? (
        <div className="mt-5 rounded-lg border border-supports/40 bg-supports/5 p-4 text-[14px]">
          <p className="m-0 font-medium text-supports">
            Freigegeben by {user.name} at {clock(fresh.approved_at!)} · valid until {clock(fresh.expires_at!)}
          </p>
          <SendAccusation url={accuseUrl} onSent={reload} />
        </div>
      ) : challenge ? (
        <div className="mt-5">
          <SecondFactor
            challenge={challenge}
            verifyResponse={StepUpStatus}
            onApproved={approved}
            onRestart={restart}
            submitLabel="Confirm release"
          />
          <button
            type="button"
            onClick={() => setChallenge(null)}
            className="mt-4 bg-transparent p-0 text-[14px] font-normal text-muted hover:text-ink"
          >
            Cancel
          </button>
        </div>
      ) : verdict !== "proven" ? (
        <div className="mt-5">
          <button disabled title="Freigeben needs the proof check to say proven">
            Freigeben
          </button>
          <p className="mt-2 mb-0 text-[13px] text-muted">
            {verdict
              ? `The proof check says “${verdict}”. Freigeben unlocks only at “proven”: a wrong accusation costs points.`
              : "Run the proof check above first. Freigeben unlocks only when it says “proven”."}
          </p>
        </div>
      ) : draft.document_ids.length === 0 ? (
        <p className="mt-5 text-[14px] text-muted">
          Freigeben needs at least one received document cited in the draft; the send gates check the rest.
        </p>
      ) : (
        <button disabled={busy} onClick={() => void release()} className="mt-5">
          {busy ? "Sending to your phone…" : "Freigeben"}
        </button>
      )}
    </div>
  );
}

/** The gates the server checks before /accuse, the exact JSON, and the one button that sends it. */
export function SendAccusation({ url, onSent }: { url: string; onSent: () => void }) {
  const state = useApi(url, AccuseStatus);
  const [result, setResult] = useState<AccuseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = state.data;

  async function send() {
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
  return <AccuseView s={s} result={result} error={error} busy={busy} onSend={() => void send()} />;
}

/** What the sender shows: the button only when every gate passes, else the failed gates; on a laptop the JSON. */
export function AccuseView({
  s,
  result,
  error,
  busy,
  onSend,
}: {
  s: AccuseStatus;
  result: AccuseResult | null;
  error: string | null;
  busy: boolean;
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
      ) : s.can_send ? (
        <button disabled={busy} onClick={onSend}>
          {busy ? "Sending…" : "Send accusation"}
        </button>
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
