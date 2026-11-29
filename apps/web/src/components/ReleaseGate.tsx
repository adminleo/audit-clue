/**
 * The one irreversible action, at the bottom of the case: sending in the verdict. It says in plain words what is
 * sent, then "Confirm and send in" starts a Vonage step-up bound to exactly this draft (fresh for 10 minutes).
 * "Send accusation" unlocks only when the server's gates all pass (pbc/accuse.ts); on a laptop it shows the exact
 * JSON instead and never sends.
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
import { Btn } from "../wb/ui.tsx";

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
    <section id="send-verdict" aria-label="Send in the verdict" className="rounded-xl border border-line bg-panel p-5">
      <h2 className="text-[17px] font-semibold">Send in the verdict</h2>
      <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
        Accuse <span className="font-medium text-ink">{draft.name}</span>, based on{" "}
        <span className="num">{draft.transaction_ids.length}</span> ledger{" "}
        {draft.transaction_ids.length === 1 ? "entry" : "entries"} and <span className="num">{documents}</span>{" "}
        {documents === 1 ? "document" : "documents"}
        {draft.neighbours_cleared.length > 0 && (
          <>
            , with <span className="num">{draft.neighbours_cleared.length}</span> colleagues cleared
          </>
        )}
        . You confirm it on your phone; the confirmation holds for 10 minutes and only for this accusation.
      </p>

      {error && (
        <p role="alert" className="mt-3 text-[14px] text-refutes">
          {error}
        </p>
      )}

      {draft.needs.length > 0 && draft.document_ids.length === 0 && (
        <p className="mt-3 text-[14px]">
          <b>Needs documents.</b> Request first:{" "}
          {draft.needs.map((n) => (
            <span key={n.tx_id} className="num">
              {n.tx_id}
            </span>
          ))}
          . Then run the proof check.
        </p>
      )}

      <div className="mt-4">
        {!canRelease ? (
          <p className="text-[14px] text-muted">Only admins and auditors send in a verdict.</p>
        ) : fresh ? (
          <div className="rounded-lg border border-checked/40 bg-checked-soft p-4 text-[14px]">
            <p className="font-medium text-checked">
              Confirmed by {user.name} at {clock(fresh.approved_at!)} · valid until {clock(fresh.expires_at!)}
            </p>
            <SendAccusation url={accuseUrl} onSent={reload} />
          </div>
        ) : challenge ? (
          <div>
            <SecondFactor
              challenge={challenge}
              verifyResponse={StepUpStatus}
              onApproved={approved}
              onRestart={restart}
              submitLabel="Confirm the verdict"
            />
            <Btn kind="ghost" size="sm" className="mt-3" onClick={() => setChallenge(null)}>
              Cancel
            </Btn>
          </div>
        ) : verdict !== "proven" ? (
          <div>
            <Btn kind="primary" disabled title="Only a proven verdict can be sent">
              Confirm and send in
            </Btn>
            <p className="mt-2 text-[13px] text-muted">
              {verdict
                ? `The proof check says “${verdict}”. Only a proven verdict can be sent: a wrong accusation costs points.`
                : "The proof check has not run yet. Only a proven verdict can be sent."}
            </p>
          </div>
        ) : draft.document_ids.length === 0 ? (
          <p className="text-[14px] text-muted">
            Sending needs at least one received document cited in the accusation; the send checks the rest.
          </p>
        ) : (
          <Btn kind="primary" disabled={busy} onClick={() => void release()}>
            {busy ? "Sending the code to your phone…" : "Confirm and send in"}
          </Btn>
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
        <Btn kind="primary" disabled={busy} onClick={onSend}>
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
