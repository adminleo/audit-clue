import { Link } from "react-router";
import { PracticeResultsResponse, type WbCaseCard } from "@audit-clue/contracts";
import { useWb } from "./data.tsx";
import { ErrorLine } from "./ui.tsx";

export function PracticeResults({ cases }: { cases: readonly WbCaseCard[] }) {
  const { data, error } = useWb("/api/wb/practice-results", PracticeResultsResponse);
  if (error) return <ErrorLine error={`Could not load confirmed Practice results. ${error}`} />;
  if (!data) return null;
  if (!data.people.length) {
    return <p className="mt-4 text-sm text-muted">Verified Practice results are unavailable for this dataset.</p>;
  }
  const casesByPerson = new Map(cases.map((c) => [c.person_id, c.case_id]));
  return (
    <section
      aria-labelledby="practice-confirmed-title"
      className="mt-6 rounded-lg border border-line bg-panel p-4 md:p-6"
    >
      <h2 id="practice-confirmed-title" className="text-xl font-semibold tracking-tight">
        Confirmed fraud in Practice
      </h2>
      <p className="mt-1 text-sm text-muted">
        The challenge checker confirmed {data.people.length} {data.people.length === 1 ? "person" : "people"}. Each
        submission below links to the ledger entries the team cited.
      </p>
      <ul className="mt-4 divide-y divide-line border-t border-line">
        {data.people.map((p) => {
          const caseId = casesByPerson.get(p.person_id);
          const sources = [...new Set(p.entries.map((entry) => entry.source))];
          const personUrl = caseId
            ? `/app/cases/${encodeURIComponent(caseId)}`
            : `/app/rules/people/${encodeURIComponent(p.person_id)}`;
          return (
            <li key={p.person_id} className="py-3">
              <Link to={personUrl} className="font-semibold text-ink hover:underline">
                {p.name}
              </Link>
              <span className="ml-2 text-sm text-muted">{p.title}</span>
              {p.explanation_tags.length > 0 && (
                <ul aria-label="Team explanation" className="mt-1.5 flex flex-wrap gap-1.5">
                  {p.explanation_tags.map((tag) => (
                    <li
                      key={tag}
                      className="rounded border border-line-2 bg-bg px-2 py-0.5 text-xs font-medium text-ink-2"
                    >
                      {tag}
                    </li>
                  ))}
                </ul>
              )}
              {sources.length > 0 && (
                <p className="mt-1 text-sm text-ink-2">Ledger sources cited by the team · {sources.join(", ")}</p>
              )}
              {p.submitted_reasoning.length > 0 && (
                <details className="mt-1 text-sm">
                  <summary className="cursor-pointer text-ink-2">
                    Team submission · {p.entries.length} cited ledger {p.entries.length === 1 ? "entry" : "entries"}
                  </summary>
                  <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
                    {p.entries.map((entry) => (
                      <li key={entry.tx_id}>
                        <Link
                          to={`/app/entry/${encodeURIComponent(entry.tx_id)}`}
                          className="text-accent hover:underline"
                        >
                          {entry.tx_id}
                        </Link>
                        <span className="ml-1 text-muted">{entry.source}</span>
                      </li>
                    ))}
                  </ul>
                  <h3 className="mt-3 font-semibold">Team’s submitted reasoning</h3>
                  {p.submitted_reasoning.map((note) => (
                    <p key={note} className="mt-1 text-ink-2">
                      {note}
                    </p>
                  ))}
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
