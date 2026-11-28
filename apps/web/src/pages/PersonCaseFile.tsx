import { Link, useParams } from "react-router";
import { PersonCase } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { Async } from "../Layout.tsx";
import { EntriesTable } from "./EntriesTable.tsx";

export function PersonCaseFile() {
  const { personId } = useParams();
  const state = useApi(`/api/persons/${personId}`, PersonCase);
  return (
    <Async state={state}>
      {({ person, leads, entries, graph }) => (
        <>
          <section>
            <h1>{person.name}</h1>
            <p>
              {person.person_id} · employee {person.employee_no} · {person.title}, {person.department} · {person.site}
              {person.manager_id && (
                <>
                  {" "}
                  · manager <Link to={`/app/person/${person.manager_id}`}>{person.manager_id}</Link>
                </>
              )}
            </p>
            <p className="muted">
              roles {person.roles.join(", ") || "none"} · approval limit {person.approval_limit ?? "none"} · prepared{" "}
              {person.activity.entries_prepared} · approved {person.activity.entries_approved} · named in memo{" "}
              {person.activity.entries_named_in_memo}
            </p>
          </section>
          <section>
            <h2>Leads</h2>
            {leads.length ? (
              leads.map((l) => (
                <div key={l.lead_id}>
                  <strong>
                    {l.pattern_id} · {l.status}
                  </strong>{" "}
                  {l.hypothesis}
                  <ul>
                    {l.neighbours.map((n) => (
                      <li key={n.person_id}>
                        <Link to={`/app/person/${n.person_id}`}>{n.person_id}</Link> ({n.relation}):{" "}
                        {n.why_not_to_blame}
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            ) : (
              <p className="muted">No leads for this person.</p>
            )}
          </section>
          <section>
            <h2>
              Entries ({entries.length}, graph {graph.edges.length} edges)
            </h2>
            <EntriesTable entries={entries} personId={person.person_id} />
          </section>
        </>
      )}
    </Async>
  );
}
