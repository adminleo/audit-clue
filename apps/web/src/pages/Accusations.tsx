import { Link, useParams } from "react-router";
import { z } from "zod";
import { AccusationDraft } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { DraftCheck } from "../components/DraftCheck.tsx";
import { ReleaseGate } from "../components/ReleaseGate.tsx";
import { Async } from "../Layout.tsx";
import { RelatedReviews } from "./ExpenseReviews.tsx";

const Drafts = z.array(AccusationDraft);

export function Accusations() {
  const { draftId } = useParams();
  const state = useApi("/api/drafts", Drafts);
  return (
    <section>
      <h1>Accusation review</h1>
      <Async state={state}>
        {(drafts) => {
          const draft = drafts.find((d) => d.draft_id === draftId);
          if (draft) {
            return (
              <>
                <h2>
                  {draft.name} ({draft.employee_id},{" "}
                  <Link to={`/app/person/${draft.person_id}`}>{draft.person_id}</Link>) · {draft.status}
                </h2>
                <RelatedReviews draftId={draft.draft_id} />
                <DraftCheck key={draft.draft_id} draft={draft} />
                {draft.zip_paths.length > 0 && (
                  <p>
                    Company records{" "}
                    {draft.zip_paths.map((p) => (
                      <Link key={p} to={`/app/zip/${p}`}>
                        {p}{" "}
                      </Link>
                    ))}
                  </p>
                )}
                {draft.neighbours_cleared.length > 0 && (
                  <>
                    <h3>Neighbours cleared</h3>
                    <ul>
                      {draft.neighbours_cleared.map((n) => (
                        <li key={n.person_id}>
                          {n.person_id}: {n.reason}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <ReleaseGate key={`release-${draft.draft_id}`} draft={draft} />
              </>
            );
          }
          if (draftId)
            return (
              <p className="muted">
                Draft unavailable. <Link to="/app/accuse">View all drafts</Link>
              </p>
            );
          if (!drafts.length) return <p className="muted">No drafts are available for review.</p>;
          return (
            <ul>
              {drafts.map((d) => (
                <li key={d.draft_id}>
                  <Link to={`/app/accuse/${d.draft_id}`}>{d.name}</Link> · {d.status}
                </li>
              ))}
            </ul>
          );
        }}
      </Async>
    </section>
  );
}
