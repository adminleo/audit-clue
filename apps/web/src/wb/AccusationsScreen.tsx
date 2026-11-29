/**
 * Accusations to release: the backend's drafts, shown at the end of the Report step. A draft opens to what it
 * accuses (entries and documents open the drawer), and "Freigeben" with its phone step-up (ReleaseGate) is the
 * only way out. The AI never releases; this screen only reads drafts.
 */

import { Link, Navigate, useParams } from "react-router";
import { z } from "zod";
import { AccusationDraft } from "@audit-clue/contracts";
import { useWb } from "./data.tsx";
import { n } from "./format.ts";
import { Empty, ErrorLine, Working } from "./ui.tsx";
import { PAGE } from "../page.ts";

const Drafts = z.array(AccusationDraft);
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

/**
 * An accusation link (from older pages and reviews) opens the person's case at its end, where the verdict is sent
 * in: the case shows what the accusation rests on, so there is no second page for it.
 */
export function AccusationScreen() {
  const { draftId } = useParams();
  const state = useWb("/api/drafts", Drafts);
  const draft = state.data?.find((d) => d.draft_id === draftId);
  if (draft) return <Navigate to={`/app/cases/c-${draft.person_id}#send-verdict`} replace />;
  return (
    <div className={PAGE}>
      {state.error && !state.data && <ErrorLine error={state.error} />}
      {!state.data && !state.error && <Working>Opening the case…</Working>}
      {state.data && <Empty>This accusation no longer exists.</Empty>}
    </div>
  );
}
