import { useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { Lead, LeadStatus } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { Async } from "../Layout.tsx";

const Leads = z.array(Lead);

export function LeadBoard() {
  const leads = useApi("/api/leads", Leads);
  const [status, setStatus] = useState<string>("");
  return (
    <section>
      <h1>Lead board</h1>
      <label>
        Status{" "}
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">all</option>
          {LeadStatus.options.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <Async state={leads}>
        {(all) => {
          const shown = all.filter((l) => !status || l.status === status);
          if (!all.length)
            return <p className="muted">No leads yet. Detectors write them to state/&lt;dataset&gt;/leads.json.</p>;
          return (
            <table>
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Pattern</th>
                  <th>Score</th>
                  <th>Status</th>
                  <th>Top signal</th>
                  <th>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((l) => {
                  const top = [...l.signals].sort((a, b) => b.weight - a.weight)[0];
                  return (
                    <tr key={l.lead_id}>
                      <td>
                        <Link to={`/app/person/${l.person_id}`}>{l.person_id}</Link>
                        <div className="muted">{l.hypothesis}</div>
                      </td>
                      <td>{l.pattern_id}</td>
                      <td>
                        <span className="bar" style={{ width: `${l.suspicion_score * 6}rem` }} />{" "}
                        {l.suspicion_score.toFixed(2)}
                      </td>
                      <td>{l.status}</td>
                      <td>
                        {top?.summary}
                        {top && <div className="muted">base rate {Math.round(top.base_rate * 100)} %</div>}
                      </td>
                      <td>{l.evidence_ids.length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          );
        }}
      </Async>
    </section>
  );
}
