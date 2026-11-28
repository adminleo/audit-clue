import { Link, useParams } from "react-router";
import { LedgerEntry } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { Async } from "../Layout.tsx";
import { RelatedReviews } from "./ExpenseReviews.tsx";

export function Entry() {
  const { txId } = useParams();
  const state = useApi(`/api/entries/${txId}`, LedgerEntry);
  return (
    <Async state={state}>
      {(e) => (
        <section>
          <h1>{e.tx_id}</h1>
          <p>
            {e.posting_date} · {e.source} · {e.document_number}
          </p>
          <p>{e.memo}</p>
          <RelatedReviews txId={e.tx_id} />
          <table>
            <thead>
              <tr>
                <th>Line</th>
                <th>Account</th>
                <th>Debit</th>
                <th>Credit</th>
              </tr>
            </thead>
            <tbody>
              {e.lines.map((l) => (
                <tr key={l.line}>
                  <td>{l.line}</td>
                  <td>{l.account}</td>
                  <td>{l.debit}</td>
                  <td>{l.credit}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>People</h2>
          <ul>
            {e.persons.map((p) => (
              <li key={`${p.person_id}-${p.relation}`}>
                <Link to={`/app/person/${p.person_id}`}>{p.person_id}</Link> ({p.relation})
              </li>
            ))}
          </ul>
          <h2>Documents</h2>
          {e.document_ids.length ? (
            <ul>
              {e.document_ids.map((d) => (
                <li key={d}>
                  <Link to={`/app/doc/${d}`}>{d}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Not requested yet.</p>
          )}
        </section>
      )}
    </Async>
  );
}
