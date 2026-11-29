/**
 * The one irreversible action, at the bottom of the case: sending in the verdict. It says in plain words what is
 * sent, then "Confirm and send in" starts a Vonage step-up bound to exactly this draft (fresh for 10 minutes).
 * Submitting itself is not built yet.
 */
import { useCallback, useState } from "react";
import {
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

  const verdictWord = verdict === "proven" ? "proven" : verdict === "strong" ? "strong, not proven" : verdict;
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
        . You confirm it on your phone; the confirmation holds for 10 minutes and only for this draft.
      </p>

      {error && (
        <p role="alert" className="mt-3 text-[14px] text-fraud">
          {error}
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
            <p className="mt-1 text-[13px] text-ink-2">
              Submitting the accusation itself is not built yet: the sender will use this confirmation once, for this
              draft, within the 10 minutes.
            </p>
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
                ? `The proof check says “${verdictWord}”. Only a proven verdict can be sent: a wrong accusation costs points.`
                : "The proof check has not run yet. Only a proven verdict can be sent."}
            </p>
          </div>
        ) : draft.status !== "ready" ? (
          <p className="text-[14px] text-muted">
            The draft is {draft.status}: it can be sent once all its documents are received and linked.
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
