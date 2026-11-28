import { LogResponse } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { Async } from "../Layout.tsx";

export function Log() {
  const state = useApi("/api/log", LogResponse);
  return (
    <section>
      <h1>Audit log</h1>
      <Async state={state}>
        {(log) => {
          const live = log.pbc.filter((e) => e.mode === "live");
          const units = live.reduce((sum, e) => sum + e.units_charged, 0);
          const exportUrl = URL.createObjectURL(new Blob([JSON.stringify(log, null, 2)], { type: "application/json" }));
          return (
            <>
              <p>
                {units} units · {new Set(live.flatMap((e) => e.tx_ids)).size} unique IDs · {log.accusations.length}{" "}
                accusations · {log.llm.length} model calls ·{" "}
                <a href={exportUrl} download="audit-log.json">
                  export JSON
                </a>
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>IDs</th>
                    <th>Reason</th>
                    <th>Lead</th>
                    <th>Mode</th>
                    <th>Units</th>
                    <th>Budget after</th>
                    <th>Documents</th>
                    <th>Unavailable</th>
                  </tr>
                </thead>
                <tbody>
                  {log.pbc.toReversed().map((e) => (
                    <tr key={`${e.ts}-${e.idempotency_key}`}>
                      <td>{e.ts}</td>
                      <td>{e.tx_ids.join(", ")}</td>
                      <td>{e.reason}</td>
                      <td>{e.lead_id}</td>
                      <td>
                        {e.mode}
                        {e.error && <div className="error">{e.error}</div>}
                      </td>
                      <td>{e.units_charged}</td>
                      <td>
                        {e.budget.used_after} / {e.budget.limit}
                      </td>
                      <td>{e.document_ids.length}</td>
                      <td>{e.unavailable.map((u) => `${u.reference}: ${u.reason}`).join("; ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          );
        }}
      </Async>
    </section>
  );
}
