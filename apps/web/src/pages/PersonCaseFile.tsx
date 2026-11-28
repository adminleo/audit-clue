import { useCallback, useState } from "react";
import { Link, useParams } from "react-router";
import { type GraphEdge, PersonCase } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { EvidenceGraph } from "../components/EvidenceGraph.tsx";
import { Async } from "../Layout.tsx";
import { PATTERNS } from "../patterns.ts";
import { EntriesTable } from "./EntriesTable.tsx";

const money = (v?: number) => (v == null ? "" : v.toLocaleString("en-US", { maximumFractionDigits: 0 }));

function Stat({ k, v }: { k: string; v: number }) {
  return (
    <div>
      <p className="num text-[20px] font-medium tracking-tight">{v.toLocaleString("en-US")}</p>
      <p className="text-[12px] text-muted">{k}</p>
    </div>
  );
}

export function PersonCaseFile() {
  const { personId } = useParams();
  const state = useApi(`/api/persons/${personId}`, PersonCase);
  const [edge, setEdge] = useState<GraphEdge | null>(null);
  const select = useCallback((e: GraphEdge | null) => setEdge(e), []);

  return (
    <Async state={state}>
      {({ person, leads, entries, graph }) => {
        const label = (id: string) => graph.nodes.find((n) => n.id === id)?.label ?? id;
        return (
          <>
            <Link to="/app" className="text-[13px] text-muted">
              ← Leads
            </Link>
            <div className="mt-3 flex flex-wrap items-end justify-between gap-6">
              <div>
                <h1 className="text-[28px]">{person.name}</h1>
                <p className="mt-1 text-muted">
                  {person.title} · {person.department} · {person.site} · <span className="num">{person.person_id}</span>
                  {person.employee_no && (
                    <>
                      {" "}
                      · employee no. <span className="num">{person.employee_no}</span>
                    </>
                  )}
                  {person.manager_id && (
                    <>
                      {" "}
                      · manager <Link to={`/app/person/${person.manager_id}`}>{person.manager_id}</Link>
                    </>
                  )}
                </p>
                <p className="mt-1 text-[13px] text-muted">
                  Access {person.roles.join(", ") || "none"} · approval limit {person.approval_limit ?? "none"}
                </p>
              </div>
              <div className="flex gap-8">
                <Stat k="entries keyed" v={person.activity.entries_prepared} />
                <Stat k="entries approved" v={person.activity.entries_approved} />
                <Stat k="named in memos" v={person.activity.entries_named_in_memo} />
              </div>
            </div>

            {leads.length > 0 && (
              <div className="mt-6 grid gap-3 md:grid-cols-2">
                {leads.map((l) => (
                  <div key={l.lead_id} className="rounded-xl border border-line bg-panel p-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[13px] font-semibold">{PATTERNS[l.pattern_id] ?? l.pattern_id}</span>
                      <span className="num text-[12px] text-muted">
                        score {l.suspicion_score.toFixed(2)} · peers {Math.round((l.signals[0]?.base_rate ?? 0) * 100)}{" "}
                        % · {l.status}
                      </span>
                    </div>
                    <p className="mt-1.5 text-ink-2">{l.signals[0]?.summary ?? l.hypothesis}</p>
                    {l.candidate_tx.length > 0 && (
                      <>
                        <p className="mt-3 text-[12px] text-muted">Worth requesting</p>
                        <ul className="m-0 mt-1 list-none space-y-0.5">
                          {l.candidate_tx.map((c) => (
                            <li key={c.tx_id} className="flex gap-3 text-[13px]">
                              <Link to={`/app/entry/${c.tx_id}`} className="num">
                                {c.tx_id}
                              </Link>
                              <span className="text-muted">{c.reason}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                    {l.neighbours.length > 0 && (
                      <ul className="m-0 mt-3 list-none space-y-0.5 text-[13px]">
                        {l.neighbours.map((n) => (
                          <li key={n.person_id}>
                            <Link to={`/app/person/${n.person_id}`}>{n.person_id}</Link>{" "}
                            <span className="text-muted">
                              ({n.relation}) {n.why_not_to_blame}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="mt-6 grid overflow-hidden rounded-xl border border-line bg-panel lg:grid-cols-[1fr_300px]">
              <div className="h-[480px] border-b border-line lg:border-r lg:border-b-0">
                <EvidenceGraph nodes={graph.nodes} edges={graph.edges} onSelect={select} />
              </div>
              <div className="p-5">
                <p className="text-[12px] text-muted">Link</p>
                {edge ? (
                  <div className="mt-2">
                    <p>
                      <span className="font-medium">{label(edge.source)}</span>{" "}
                      <span className="text-muted">{edge.relation}</span>{" "}
                      <span className="font-medium">{label(edge.target)}</span>
                    </p>
                    {edge.amount != null && (
                      <p className="num mt-2 text-[13px] text-ink-2">{money(edge.amount)} total</p>
                    )}
                    {edge.detail && (
                      <p className={`mt-2 text-[13px] ${edge.stance === "refutes" ? "text-supports" : "text-ink-2"}`}>
                        {edge.detail}
                      </p>
                    )}
                    <p className="mt-4 text-[12px] text-muted">Source</p>
                    <ul className="m-0 mt-1 list-none space-y-0.5">
                      {edge.zip_path && (
                        <li>
                          <Link to={`/app/zip/${edge.zip_path}`} className="num text-[13px]">
                            records/{edge.zip_path}
                          </Link>
                        </li>
                      )}
                      {edge.tx_ids?.map((t) => (
                        <li key={t}>
                          <Link to={`/app/entry/${t}`} className="num text-[13px]">
                            {t}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="mt-2 text-muted">Click a line in the graph to see where the link comes from.</p>
                )}
                <div className="mt-8 space-y-1.5 border-t border-line pt-4 text-[12px] text-muted">
                  <p>
                    <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full bg-accent align-middle" />
                    this person
                  </p>
                  <p>
                    <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full border-[1.5px] border-ink align-middle" />
                    colleague
                  </p>
                  <p>
                    <span className="mr-2 inline-block h-2.5 w-2.5 rounded-[3px] border-[1.5px] border-muted align-middle" />
                    supplier · ◇ customer
                  </p>
                  <p>
                    <span className="mr-2 inline-block w-4 border-t-2 border-dashed border-supports align-middle" />
                    declared interest (clears)
                  </p>
                </div>
              </div>
            </div>

            <h2>Entries ({entries.length})</h2>
            <EntriesTable entries={entries} personId={person.person_id} />
          </>
        );
      }}
    </Async>
  );
}
