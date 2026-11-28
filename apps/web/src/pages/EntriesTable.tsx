import { Link } from "react-router";
import type { LedgerEntry } from "@audit-clue/contracts";

export function EntriesTable({ entries, personId }: { entries: LedgerEntry[]; personId?: string }) {
  return (
    <table>
      <thead>
        <tr>
          <th>Entry</th>
          <th>Date</th>
          <th>Source</th>
          <th>Memo</th>
          <th>Amount</th>
          {personId && <th>Role</th>}
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => (
          <tr key={e.tx_id}>
            <td>
              <Link to={`/app/entry/${e.tx_id}`}>{e.tx_id}</Link>
            </td>
            <td>{e.posting_date}</td>
            <td>{e.source}</td>
            <td>{e.memo}</td>
            <td>{e.lines.reduce((sum, l) => sum + Number(l.debit ?? 0), 0).toFixed(2)}</td>
            {personId && (
              <td>
                {e.persons
                  .filter((p) => p.person_id === personId)
                  .map((p) => p.relation)
                  .join(", ")}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
