/**
 * A document request where the case needs it: on the warning sign (or the act) in the case's trail. The card says
 * what the answer would settle and what it costs; its button opens the review (records, reason, cost) and only the
 * confirmed review sends it. Skipping takes a reason. Requests are not collected on a page of their own.
 */
import { useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "motion/react";
import { Link } from "react-router";
import { type WbRequests, WbSent, type WbSuggestion } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useLlmEnabled } from "../components/llm.ts";
import { RequestedRecords, RequestReason } from "../components/RequestReason.tsx";
import { Reveal } from "../motion.tsx";
import { useSessionOptional } from "../session.tsx";
import { useDecide, useWbCtx } from "./data.tsx";
import { cap, n } from "./format.ts";
import { Btn, ConfirmDialog, ErrorLine, Num, ReasonPrompt } from "./ui.tsx";

const MODE: Record<string, string> = {
  live: "Live",
  dry_run: "Dry run",
  blocked_repeat: "Blocked",
  blocked_budget: "Blocked",
  error: "Error",
};
const modeLabel = (mode: string) => MODE[mode] ?? cap(mode.replaceAll("_", " "));
const units = (u: number) => `${n(u)} ${u === 1 ? "unit" : "units"}`;

/**
 * What a request is worth: its cost (one unit per ledger entry) against the cases it can settle. A request that
 * can settle two or more people at once is the efficient kind, so it is highlighted.
 */
export function ExpectedValue({ s }: { s: Pick<WbSuggestion, "units" | "settles"> }) {
  const many = s.settles.length >= 2;
  return (
    <span
      className={`inline-flex flex-wrap items-center gap-x-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
        many ? "bg-accent text-white" : "border border-line-2 text-ink-2"
      }`}
    >
      <span className="num">{n(s.units)}</span> {s.units === 1 ? "request" : "requests"} ·{" "}
      {s.settles.length ? (
        <>
          settles <span className="num">{n(s.settles.length)}</span> {s.settles.length === 1 ? "case" : "cases"}
        </>
      ) : (
        "names who acted"
      )}
      {many && <span>· several people at once</span>}
    </span>
  );
}

/** Names that open their case; the first few, the rest on demand. */
function CaseNames({ settles }: { settles: WbSuggestion["settles"] }) {
  const [all, setAll] = useState(false);
  const shown = all ? settles : settles.slice(0, 4);
  return (
    <span>
      {shown.map((c, i) => (
        <span key={c.case_id}>
          {i > 0 && ", "}
          <Link
            to={`/app/cases/${c.case_id}`}
            className="underline decoration-line-2 underline-offset-2 hover:decoration-ink"
          >
            {c.name}
          </Link>
        </span>
      ))}
      {!all && settles.length > shown.length && (
        <button type="button" className="ml-1 text-muted hover:text-ink" onClick={() => setAll(true)}>
          +{settles.length - shown.length} more
        </button>
      )}
    </span>
  );
}

/** One open request on a step of the case trail: worth, purpose, outcomes, entries, and Approve / Reject. */
export function RequestCard({ s, plan }: { s: WbSuggestion; plan: WbRequests }) {
  const session = useSessionOptional();
  const canApprove = !session || session.user.role === "admin" || session.user.role === "auditor";
  const [reviewing, setReviewing] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const decide = useDecide();
  const affordable = plan.used + s.units <= plan.budget;
  return (
    <div className="mt-2.5 rounded-lg border border-accent/35 bg-panel p-3 text-[13px]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <ExpectedValue s={s} />
            <span className="inline-flex items-center rounded-full bg-open-soft px-2 py-0.5 text-[11px] font-medium text-open">
              Approval required
            </span>
          </div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.04em] text-muted">{s.label}</p>
          <p className="text-[14px] font-medium leading-snug text-ink">{s.purpose}</p>
          {s.settles.length > 1 && (
            <p className="text-ink-2">
              <span className="text-muted">Also settles:</span> <CaseNames settles={s.settles} />
            </p>
          )}
          {s.outcomes.length > 0 && (
            <ul className="space-y-0.5 text-ink-2">
              {s.outcomes.map((o, i) => (
                <li key={i}>
                  <span className="text-muted">If</span> {o.if.replace(/^./, (c) => c.toLowerCase())}{" "}
                  <span className="text-muted">→</span> {o.then}
                </li>
              ))}
            </ul>
          )}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
            <span>{s.tx_ids.length === 1 ? "Entry" : "Entries"}</span>
            {s.tx_ids.slice(0, 3).map((id) => (
              <Num key={id} source={`tx:${id}`}>
                {id}
              </Num>
            ))}
            {s.tx_ids.length > 3 && <span title={s.tx_ids.slice(3).join(", ")}>+{s.tx_ids.length - 3}</span>}
            <span>
              · {units(s.units)}
              {plan.dry_run ? " (dry run: nothing spent)" : ""}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 flex-row items-center gap-2 sm:flex-col sm:items-end sm:gap-1.5">
          {canApprove ? (
            <>
              <Btn
                kind="primary"
                size="sm"
                title={`Review and approve: ${s.label}`}
                onClick={() => {
                  setRejecting(false);
                  setReviewing(true);
                }}
              >
                Approve…
              </Btn>
              {!affordable && <span className="text-[12px] text-muted">Over the budget</span>}
              <Btn size="sm" kind="secondary" onClick={() => setRejecting((v) => !v)}>
                Reject…
              </Btn>
            </>
          ) : (
            <p className="max-w-[190px] text-[12px] text-muted sm:text-right">
              Only admins and auditors approve or reject document requests.
            </p>
          )}
        </div>
      </div>
      <Reveal show={canApprove && rejecting}>
        <ReasonPrompt
          label="Why reject this document request?"
          placeholder="e.g. Existing records already settle this, or not worth a unit"
          confirm="Reject request"
          onCancel={() => setRejecting(false)}
          onSubmit={(reason) => {
            setRejecting(false);
            void decide(
              { target: { kind: "suggestion", id: s.suggestion_id }, action: "reject", reason },
              `Rejected “${s.label}” (0 units spent)`,
            );
          }}
        />
      </Reveal>
      {/* At the page's root: the trail's animated steps would otherwise hold the dialog inside the step. */}
      {createPortal(
        <AnimatePresence>
          {canApprove && reviewing && <RequestReview s={s} plan={plan} onClose={() => setReviewing(false)} />}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}

/** The review before sending: the records, the reason, the cost; only "Approve & request" sends. */
function RequestReview({ s, plan, onClose }: { s: WbSuggestion; plan: WbRequests; onClose: () => void }) {
  const session = useSessionOptional();
  const { refresh, showToast } = useWbCtx();
  const llmEnabled = useLlmEnabled();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const over = plan.used + s.units > plan.budget;

  async function send() {
    if (busy || !plan.dataset || over) return;
    setBusy(true);
    setError(undefined);
    try {
      const sent = await api(`/api/wb/requests/${encodeURIComponent(s.suggestion_id)}/send`, WbSent, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirm: true,
          dataset: plan.dataset,
          tx_ids: s.tx_ids,
          max_units: plan.dry_run ? 0 : s.units,
          dry_run: plan.dry_run,
        }),
      });
      showToast(
        sent.mode === "dry_run"
          ? { text: "Dry run approved: logged, nothing sent, no units spent.", decision_id: null }
          : sent.error
            ? { text: `Not sent: ${sent.error}`, decision_id: null, error: true }
            : { text: `Request ${modeLabel(sent.mode).toLowerCase()}: ${units(sent.units)}.`, decision_id: null },
      );
      refresh();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <ConfirmDialog
      title="Approve document request"
      confirm={busy ? "Sending…" : plan.dry_run ? "Approve dry run" : "Approve & request"}
      busy={busy}
      confirmDisabled={!plan.dataset || over}
      onCancel={() => {
        if (!busy) onClose();
      }}
      onConfirm={() => void send()}
    >
      <div className="space-y-4">
        {session && (
          <p className="text-[12px] text-muted">
            Approving as <span className="font-medium text-ink">{session.user.name}</span>. Nothing is requested until
            you confirm below.
          </p>
        )}
        <RequestedRecords label={s.label} entries={s.tx_ids} />
        <RequestReason
          request={{ suggestion_id: s.suggestion_id, tx_ids: s.tx_ids }}
          fallback={s.purpose}
          enabled={llmEnabled}
        />
      </div>
      {s.settles.length > 0 && (
        <p className="mt-2 text-ink-2">
          Related cases: <CaseNames settles={s.settles} />
        </p>
      )}
      {/* Units are the challenge's score (fewer is better), not an allowance: say what this request costs. A cap only
          exists if the server sets one (AUDIT_CLUE_BUDGET_<DATASET>), so it is mentioned only when it stops this one. */}
      {plan.dry_run ? (
        <p className="mt-3 text-ink-2">
          <span className="font-medium text-ink">Dry run:</span> nothing is sent and no units are spent. Sent live, this
          would cost {units(s.units)}.
        </p>
      ) : (
        <p className="mt-3 text-ink-2">
          <span className="font-medium text-ink">Costs {units(s.units)}.</span> Units are the challenge score: fewer is
          better. {units(plan.used)} spent so far.
        </p>
      )}
      {!plan.dataset && <p className="mt-2 text-muted">Reload the case to confirm the dataset before sending.</p>}
      {over && (
        <p className="mt-2 text-fraud">
          {plan.budget === 0
            ? `This server has no units to spend: set AUDIT_CLUE_BUDGET_${(plan.dataset ?? "").toUpperCase().replaceAll("-", "_")} in its .env.`
            : `Over this server's unit cap: ${plan.used} of ${plan.budget} spent.`}
        </p>
      )}
      <div className="mt-2">
        <ErrorLine error={error} />
      </div>
    </ConfirmDialog>
  );
}
