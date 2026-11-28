import { Link, useParams } from "react-router";
import { z } from "zod";
import { AccusationDraft } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { Async } from "../Layout.tsx";
import { ReleaseGate } from "../components/ReleaseGate.tsx";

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
                <p>
                  Entries:{" "}
                  {draft.transaction_ids.map((t) => (
                    <Link key={t} to={`/app/entry/${t}`}>
                      {t}{" "}
                    </Link>
                  ))}
                </p>
                <p>
                  Documents:{" "}
                  {draft.document_ids.map((d) => (
                    <Link key={d} to={`/app/doc/${d}`}>
                      {d}{" "}
                    </Link>
                  ))}
                  {draft.zip_paths.map((p) => (
                    <Link key={p} to={`/app/zip/${p}`}>
                      {p}{" "}
                    </Link>
                  ))}
                </p>
                <pre style={{ whiteSpace: "pre-wrap" }}>{draft.reasoning}</pre>
                <p className="muted">{draft.reasoning.length} / 4000 characters</p>
                <h3>Neighbours cleared</h3>
                <ul>
                  {draft.neighbours_cleared.map((n) => (
                    <li key={n.person_id}>
                      {n.person_id}: {n.reason}
                    </li>
                  ))}
                </ul>
                <ReleaseGate draft={draft} />
              </>
            );
          }
          if (!drafts.length) return <p className="muted">No drafts yet. A draft needs a proven lead.</p>;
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
