import { useMemo, useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { Lead, PeopleResponse } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { PATTERNS } from "../patterns.ts";

const Leads = z.array(Lead);

const STATUS_TONE: Record<string, string> = {
  open: "text-muted",
  suspect: "text-refutes",
  proven: "text-final",
  cleared: "text-supports",
};

function Score({ v }: { v: number }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-ink" style={{ width: `${Math.round(v * 100)}%` }} />
      </div>
      <span className="num w-8 text-[13px] text-ink-2">{v.toFixed(2)}</span>
    </div>
  );
}

export function LeadBoard() {
  const leads = useApi("/api/leads", Leads);
  const people = useApi("/api/people", PeopleResponse);
  const [pattern, setPattern] = useState("all");
  const byId = useMemo(() => new Map((people.data ?? []).map((p) => [p.person_id, p])), [people.data]);
  const all = leads.data ?? [];
  const patterns = [...new Set(all.map((l) => l.pattern_id))].sort();
  const shown = all.filter((l) => pattern === "all" || l.pattern_id === pattern);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1>Leads</h1>
          <p className="mt-1 text-muted">
            Investigate signals from the ledger and supporting records.{" "}
            <Link to="/app/reviews">Review cached claim evidence →</Link>
          </p>
        </div>
        {leads.data && (
          <p className="text-[13px] text-muted">
            <span className="num text-ink">{all.length}</span> leads ·{" "}
            <span className="num text-ink">{new Set(all.flatMap((l) => (l.person_id ? [l.person_id] : []))).size}</span>{" "}
            people
          </p>
        )}
      </div>

      <div className="mt-6 flex flex-wrap gap-1.5">
        {["all", ...patterns].map((p) => (
          <button
            key={p}
            onClick={() => setPattern(p)}
            className={`rounded-md border px-2.5 py-1 text-[13px] font-normal transition ${pattern === p ? "border-ink bg-ink text-white" : "border-line-2 bg-panel text-ink-2 hover:border-ink/40"}`}
          >
            {p === "all" ? "All patterns" : (PATTERNS[p] ?? p)}
          </button>
        ))}
      </div>

      {leads.error && <p className="error mt-6">{leads.error}</p>}
      {leads.data && !all.length && (
        <p className="mt-6 text-muted">
          No leads yet. Run <span className="num">bun run detect</span> to write state/&lt;dataset&gt;/leads.json.
        </p>
      )}
      {!!all.length && (
        <table className="mt-4 text-[14px]">
          <thead>
            <tr>
              <th>Person</th>
              <th>Pattern</th>
              <th>Signal</th>
              <th>Peers with it</th>
              <th>Score</th>
              <th>Status</th>
              <th className="text-right">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => {
              const p = byId.get(l.person_id);
              const top = [...l.signals].sort((a, b) => b.weight - a.weight)[0];
              return (
                <tr key={l.lead_id} className="group hover:bg-bg/70">
                  <td>
                    {l.person_id ? (
                      <>
                        <Link
                          to={`/app/person/${l.person_id}`}
                          className="font-medium text-ink group-hover:text-accent"
                        >
                          {p?.name ?? l.person_id}
                        </Link>
                        <p className="text-[12px] text-muted">{p?.title}</p>
                      </>
                    ) : (
                      <>
                        <span className="font-medium text-ink">{l.subject?.label ?? l.lead_id}</span>
                        <p className="text-[12px] text-muted">
                          {l.subject?.kind === "supplier" ? "Supplier" : "Employee record"} · who acted: from its
                          documents
                        </p>
                      </>
                    )}
                  </td>
                  <td className="text-ink-2">{PATTERNS[l.pattern_id] ?? l.pattern_id}</td>
                  <td className="max-w-md text-ink-2">{top?.summary}</td>
                  <td className="num text-[13px] text-muted">{Math.round((top?.base_rate ?? 0) * 100)} %</td>
                  <td>
                    <Score v={l.suspicion_score} />
                  </td>
                  <td>
                    <span className={`inline-flex items-center gap-1.5 text-[13px] ${STATUS_TONE[l.status]}`}>
                      <span className="h-1.5 w-1.5 rounded-full bg-current" />
                      {l.status}
                    </span>
                  </td>
                  <td className="num text-right text-[13px] text-ink-2">{l.evidence_ids.length}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
