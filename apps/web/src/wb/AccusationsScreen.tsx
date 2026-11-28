/**
 * Accusations to release: the backend's drafts, shown at the end of the Report step. A draft opens to what it
 * accuses (entries and documents open the drawer), and "Freigeben" with its phone step-up (ReleaseGate) is the
 * only way out. The AI never releases; this screen only reads drafts.
 */
import { useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { z } from "zod";
import { AccusationDraft, WbProgress } from "@audit-clue/contracts";
import { DraftCheck } from "../components/DraftCheck.tsx";
import { RelatedReviews } from "../pages/ExpenseReviews.tsx";
import { ReleaseGate } from "../components/ReleaseGate.tsx";
import { useWb, useWbCtx } from "./data.tsx";
import { n } from "./format.ts";
import { Empty, ErrorLine, SourceChip, Working } from "./ui.tsx";

const Drafts = z.array(AccusationDraft);
type Verdict = WbProgress["proof"][number]["verdict"];
const STATUS_WORD: Record<AccusationDraft["status"], string> = {
  draft: "Draft",
  ready: "Ready to release",
  approved: "Approved, not sent",
  rejected: "Not approved",
  sent: "Sent",
  withdrawn: "Withdrawn",
};

/** The list under the case table in Report. */
export function AccusationList() {
  const state = useWb("/api/drafts", Drafts);
  const drafts = state.data;
  return (
    <section className="mt-10">
      <h2 className="text-[13px] font-semibold text-ink-2">
        Accusations to release {drafts && <span className="num font-normal text-muted">· {n(drafts.length)}</span>}
      </h2>
      <div className="mt-3">
        {state.error && !drafts && <ErrorLine error={state.error} />}
        {!drafts && !state.error && <Working>Reading the accusation drafts…</Working>}
        {drafts &&
          (drafts.length === 0 ? (
            <Empty>
              No accusation drafts yet. Once a case is concluded as fraud and its documents are in, its draft appears
              here for you to release.
            </Empty>
          ) : (
            <ul className="space-y-2">
              {drafts.map((d) => (
                <li key={d.draft_id}>
                  <Link
                    to={`/app/accusations/${encodeURIComponent(d.draft_id)}`}
                    className="flex items-center justify-between gap-4 rounded-lg border border-line bg-panel px-4 py-3 hover:border-ink-2"
                  >
                    <span className="font-medium">{d.name}</span>
                    <span className="text-[13px] text-ink-2">
                      <span className="num">{n(d.transaction_ids.length)}</span> entries ·{" "}
                      <span className="num">{n(d.document_ids.length + d.zip_paths.length)}</span> documents ·{" "}
                      <span className={d.status === "ready" ? "font-medium text-accent" : "text-muted"}>
                        {STATUS_WORD[d.status]}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </section>
  );
}

/** Links from before the Report page was removed (/app/report/accusations/:id, /app/accuse/:id). */
export function OldAccusationLink() {
  const { draftId } = useParams();
  return <Navigate to={`/app/accusations/${encodeURIComponent(draftId ?? "")}`} replace />;
}

/** One draft: what it says, what backs it, and the release gate. */
export function AccusationScreen() {
  const { draftId } = useParams();
  const state = useWb("/api/drafts", Drafts);
  const draft = state.data?.find((d) => d.draft_id === draftId);
  const progress = useWb("/api/wb/progress", WbProgress);
  const { refresh } = useWbCtx();
  // The verdict from a check run here; until then the last one recorded in the audit trail.
  const [checked, setChecked] = useState<{ id: string; verdict: Verdict } | null>(null);
  const verdict =
    checked && checked.id === draftId
      ? checked.verdict
      : (progress.data?.proof.find((p) => p.draft_id === draftId)?.verdict ?? null);
  return (
    <div className="mx-auto w-full max-w-[900px] px-4 py-6 md:px-8 md:py-8">
      <Link
        to={draft ? `/app/cases/c-${draft.person_id}` : "/app/cases"}
        className="text-[13px] text-muted hover:text-ink"
      >
        ← {draft ? `Case · ${draft.name}` : "Analyst"}
      </Link>
      {state.error && !state.data && <ErrorLine error={state.error} />}
      {!state.data && !state.error && <Working>Reading the accusation draft…</Working>}
      {state.data && !draft && <Empty>This draft no longer exists. The Report lists the current ones.</Empty>}
      {draft && (
        <>
          <h1 className="mt-3 text-[22px] font-semibold tracking-[-0.02em]">Accusation · {draft.name}</h1>
          <p className="mt-1 text-[14px] text-muted">
            <span className="num">{draft.employee_id}</span> ·{" "}
            <Link to={`/app/cases/c-${draft.person_id}`} className="underline decoration-faint underline-offset-[3px]">
              Open the case
            </Link>{" "}
            · {STATUS_WORD[draft.status]}
          </p>

          <section className="mt-6">
            <h2 className="text-[13px] font-semibold text-ink-2">
              Ledger entries <span className="num font-normal text-muted">· {n(draft.transaction_ids.length)}</span>
            </h2>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {draft.transaction_ids.map((t) => (
                <SourceChip key={t} source={{ source_id: `tx:${t}`, label: t }} />
              ))}
            </div>
          </section>

          <section className="mt-5">
            <h2 className="text-[13px] font-semibold text-ink-2">
              Documents{" "}
              <span className="num font-normal text-muted">
                · {n(draft.document_ids.length + draft.zip_paths.length)}
              </span>
            </h2>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {draft.document_ids.map((d) => (
                <SourceChip key={d} source={{ source_id: `doc:${d}`, label: d }} />
              ))}
              {draft.zip_paths.map((p) => (
                <SourceChip key={p} source={{ source_id: `zip:${p}`, label: p.split("/").pop() ?? p }} />
              ))}
            </div>
          </section>

          <section className="mt-5">
            <h2 className="text-[13px] font-semibold text-ink-2">Reasoning</h2>
            <p className="mt-2 whitespace-pre-wrap rounded-lg border border-line bg-panel p-4 text-[14px] leading-relaxed">
              {draft.reasoning}
            </p>
            <p className="mt-1 text-[12px] text-muted">
              <span className="num">{n(draft.reasoning.length)}</span> of <span className="num">4,000</span> characters
            </p>
          </section>

          {draft.neighbours_cleared.length > 0 && (
            <section className="mt-5">
              <h2 className="text-[13px] font-semibold text-ink-2">
                People around them, cleared{" "}
                <span className="num font-normal text-muted">· {n(draft.neighbours_cleared.length)}</span>
              </h2>
              <ul className="mt-2 space-y-1 text-[14px]">
                {draft.neighbours_cleared.map((c) => (
                  <li key={c.person_id}>
                    <Link
                      to={`/app/rules/people/${c.person_id}`}
                      className="underline decoration-faint underline-offset-[3px]"
                    >
                      {c.person_id}
                    </Link>
                    <span className="text-muted">: {c.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <RelatedReviews draftId={draft.draft_id} />
          <DraftCheck
            key={draft.draft_id}
            draft={draft}
            onProof={(v) => {
              setChecked({ id: draft.draft_id, verdict: v });
              if (v) refresh();
            }}
          />
          <ReleaseGate key={draft.draft_id + "-release"} draft={draft} verdict={verdict} />
        </>
      )}
    </div>
  );
}
