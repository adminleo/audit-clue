import { useState } from "react";
import { Link, NavLink, useParams } from "react-router";
import { z } from "zod";
import { AdminRecords as AdminRecordsSchema } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { Async } from "../Layout.tsx";
import { count } from "./format.ts";

const TableList = z.array(z.object({ table: z.string(), zip_path: z.string() }));
/** Splits on person IDs ("Yuki Y. Blackford (p-00194)"); odd indexes are the IDs. */
const PERSON_IDS = /(p-\d+)/;

export function AdminRecords() {
  const tables = useApi("/api/admin/records", TableList);
  const table = useParams().table ?? tables.data?.[0]?.table;
  return (
    <section>
      <h1>Company records</h1>
      <Async state={tables}>
        {(list) => (
          <nav className="tabs" aria-label="Records tables">
            {list.map((t) => (
              <NavLink
                key={t.table}
                to={`/admin/records/${t.table}`}
                className={t.table === table ? "active" : undefined}
              >
                {t.table.replaceAll("_", " ")}
              </NavLink>
            ))}
          </nav>
        )}
      </Async>
      {table && <RecordsTable key={table} table={table} />}
    </section>
  );
}

function RecordsTable({ table }: { table: string }) {
  const state = useApi(`/api/admin/records/${table}`, AdminRecordsSchema);
  const [filter, setFilter] = useState("");
  return (
    <Async state={state}>
      {(r) => {
        const needle = filter.toLowerCase();
        const rows = needle ? r.rows.filter((row) => row.some((v) => v.toLowerCase().includes(needle))) : r.rows;
        return (
          <>
            <p>
              <input
                type="search"
                placeholder={`Filter ${table.replaceAll("_", " ")}`}
                aria-label="Filter rows"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />{" "}
              {count(rows.length)} of {count(r.rows.length)} rows · source{" "}
              <a href={`/api/zip/${r.zip_path}?raw=1`}>{r.zip_path}</a>
            </p>
            {r.columns.length === 0 ? (
              <p className="muted">This table is not in the records zip for this dataset.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    {r.columns.map((c) => (
                      <th key={c}>{c.replaceAll("_", " ")}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((v, j) => (
                        <td key={r.columns[j]}>
                          {v.split(PERSON_IDS).map((part, k) =>
                            k % 2 ? (
                              <Link key={k} to={`/app/rules/people/${part}`}>
                                {part}
                              </Link>
                            ) : (
                              part
                            ),
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        );
      }}
    </Async>
  );
}
