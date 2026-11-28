import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { Graph, GraphEdge, GraphNode } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { EdgeDetail, EvidenceGraph, PathFinder, edgeKey } from "../components/EvidenceGraph.tsx";
import { Async } from "../Layout.tsx";

const Shared = z.array(
  z.object({ node: GraphNode, parties: z.array(GraphNode), edges: z.array(GraphEdge), mixed: z.boolean() }),
);
const Clusters = z.array(z.object({ person_ids: z.array(z.string()), graph: Graph }));

const nodeLink = (n: GraphNode) =>
  n.type === "person" ? (
    <Link to={`/app/rules/people/${n.id}`}>{n.label}</Link>
  ) : (
    <span>
      {n.label} <span className="num text-[12px] text-muted">{n.id === n.label ? "" : n.id}</span>
    </span>
  );

function ClusterCard({ graph, index }: { graph: Graph; index: number }) {
  const [edge, setEdge] = useState<GraphEdge | null>(null);
  const select = useCallback((e: GraphEdge | null) => setEdge(e), []);
  const label = (id: string) => graph.nodes.find((n) => n.id === id)?.label ?? id;
  const people = graph.nodes.filter((n) => n.focus);
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="border-b border-line px-4 py-3">
        <p className="text-[13px] font-semibold">
          Cluster {index + 1} · {people.length} suspects
        </p>
        <p className="mt-1 text-[13px]">
          {people.map((n, i) => (
            <span key={n.id}>
              {i > 0 && ", "}
              {nodeLink(n)}
            </span>
          ))}
        </p>
      </div>
      <div className="h-[280px]">
        <EvidenceGraph nodes={graph.nodes} edges={graph.edges} onSelect={select} />
      </div>
      <div className="border-t border-line px-4 py-3 text-[13px]">
        {edge ? <EdgeDetail edge={edge} label={label} /> : <p className="text-muted">Click a line for its source.</p>}
      </div>
    </div>
  );
}

/** Graph explorer: identifiers shared by several parties, clusters of connected suspects, and a free path query. */
export function GraphExplorer() {
  const shared = useApi("/api/graph/shared", Shared);
  const clusters = useApi("/api/graph/clusters", Clusters);
  const [path, setPath] = useState<Graph | null>(null);
  const [edge, setEdge] = useState<GraphEdge | null>(null);
  const select = useCallback((e: GraphEdge | null) => setEdge(e), []);
  const highlight = useMemo(() => new Set(path?.edges.map(edgeKey) ?? []), [path]);
  const suggestions = useMemo(
    () => [
      ...(shared.data?.flatMap((s) => [s.node, ...s.parties]) ?? []),
      ...(clusters.data?.flatMap((c) => c.graph.nodes) ?? []),
    ],
    [shared.data, clusters.data],
  );

  return (
    <>
      <h1 className="text-[28px]">Graph explorer</h1>
      <p className="mt-1 text-muted">
        Every link below comes from a ledger entry, a records file or a document quote. Click through to check it.
      </p>

      <h2>How is X linked to Y?</h2>
      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-xl border border-line bg-panel p-4">
          <PathFinder suggestions={suggestions} onPath={setPath} />
        </div>
        {path && path.edges.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-line bg-panel">
            <div className="h-[260px]">
              <EvidenceGraph nodes={path.nodes} edges={path.edges} onSelect={select} highlight={highlight} />
            </div>
            {edge && (
              <div className="border-t border-line px-4 py-3 text-[13px]">
                <EdgeDetail edge={edge} label={(id) => path.nodes.find((n) => n.id === id)?.label ?? id} />
              </div>
            )}
          </div>
        )}
      </div>

      <h2>Shared accounts, addresses and registry numbers</h2>
      <Async state={shared}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="text-muted">
              None yet. These appear when documents (supplier master records, registry extracts, payroll files) add
              accounts and addresses to the graph. An account held by an employee and paid to a supplier shows up here
              first.
            </p>
          ) : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[12px] text-muted">
                  <th className="py-2 font-normal">Identifier</th>
                  <th className="py-2 font-normal">Linked to</th>
                  <th className="py-2 font-normal">Sources</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.node.id} className="border-t border-line align-top">
                    <td className="py-2 pr-4">
                      <span className="num">{s.node.label}</span>
                      {s.mixed && <p className="mt-1 text-[12px] text-refutes">employee and party</p>}
                    </td>
                    <td className="py-2 pr-4">
                      {s.parties.map((p) => (
                        <p key={p.id} className="m-0">
                          {nodeLink(p)}
                        </p>
                      ))}
                    </td>
                    <td className="py-2">
                      {s.edges.map((e) => (
                        <EdgeDetail
                          key={edgeKey(e)}
                          edge={e}
                          label={(id) => [s.node, ...s.parties].find((n) => n.id === id)?.label ?? id}
                        />
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </Async>

      <h2>Clusters of connected suspects</h2>
      <Async state={clusters}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="text-muted">
              No two people with leads are linked directly or through a shared, non-routine party yet.
            </p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {rows.map((c, i) => (
                <ClusterCard key={c.person_ids.join()} graph={c.graph} index={i} />
              ))}
            </div>
          )
        }
      </Async>
    </>
  );
}
