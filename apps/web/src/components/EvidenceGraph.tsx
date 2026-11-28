import cytoscape, { type Core } from "cytoscape";
import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Graph, type GraphEdge, type GraphNode } from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { useDrawer } from "../wb/drawer.tsx";

export const edgeKey = (e: GraphEdge) => [e.source, e.target, e.relation, e.document_id ?? e.zip_path ?? ""].join("|");
export const relationText = (e: GraphEdge) => e.relation.replaceAll("_", " ");

/** Union of two graphs; nodes keep their first `focus`, edges are unique by key. */
export function mergeGraphs(a: Graph, b: Graph): Graph {
  const nodes = new Map(a.nodes.map((n) => [n.id, n]));
  for (const n of b.nodes) if (!nodes.has(n.id)) nodes.set(n.id, { ...n, focus: false });
  const edges = new Map(a.edges.map((e) => [edgeKey(e), e]));
  for (const e of b.edges) edges.set(edgeKey(e), e);
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** Where an edge comes from: document quote, records file, ledger entries. Each opens the evidence drawer. */
export function EdgeSources({ edge }: { edge: GraphEdge }) {
  const { open } = useDrawer();
  const link = (sourceId: string, label: string) => (
    <button type="button" onClick={() => open(sourceId)} className="num text-[13px] text-accent hover:underline">
      {label}
    </button>
  );
  return (
    <ul className="m-0 mt-1 list-none space-y-1">
      {edge.document_id && (
        <li className="text-[13px]">
          {link(`doc:${edge.document_id}`, edge.document_id)}
          {edge.quote && <q className="ml-2 text-ink-2">{edge.quote}</q>}
        </li>
      )}
      {edge.zip_path && <li>{link(`zip:${edge.zip_path}`, `records/${edge.zip_path}`)}</li>}
      {edge.tx_ids?.map((t) => (
        <li key={t}>{link(`tx:${t}`, t)}</li>
      ))}
    </ul>
  );
}

const FONT = "Inter, system-ui, sans-serif";
const INK = "#0e0f11";
const MUTED = "#6b7079";
const LINE = "#d0d0cb";
const ACCENT = "#2547d0";
const SUPPORTS = "#15803d";

/**
 * The evidence graph: with one focus node it is drawn as an ego graph (focus in the centre, colleagues on the
 * inner ring, parties outside), otherwise as a force layout. Tap an edge to select it, tap a node to expand it.
 */
export function EvidenceGraph({
  nodes,
  edges,
  onSelect,
  onNode,
  highlight,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  onSelect: (e: GraphEdge | null) => void;
  onNode?: (id: string) => void;
  /** Edge keys to draw as a path. */
  highlight?: Set<string>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const ego = nodes.filter((n) => n.focus).length === 1;
    const inst = cytoscape({
      container: ref.current,
      elements: [
        ...nodes.map((n) => ({ data: { ...n, label: n.label.length > 28 ? n.label.slice(0, 27) + "…" : n.label } })),
        ...edges.map((e, i) => ({
          data: {
            id: `e${i}`,
            source: e.source,
            target: e.target,
            label: relationText(e),
            idx: i,
            stance: e.stance ?? "",
            origin: e.origin ?? "",
            path: highlight?.has(edgeKey(e)) ? "yes" : "",
            weight: Math.min(4, 1 + Math.log10(1 + (e.count ?? 1))),
          },
        })),
      ],
      style: [
        {
          selector: "node",
          style: {
            label: "data(label)",
            "font-family": FONT,
            "font-size": 11,
            color: INK,
            "text-valign": "bottom",
            "text-margin-y": 7,
            "text-wrap": "wrap",
            "text-max-width": "130px",
            "background-color": "#fff",
            "border-width": 1.5,
            "border-color": INK,
            width: 20,
            height: 20,
          },
        },
        {
          selector: 'node[type = "supplier"]',
          style: { shape: "round-rectangle", "border-color": MUTED, color: MUTED },
        },
        { selector: 'node[type = "customer"]', style: { shape: "diamond", "border-color": MUTED, color: MUTED } },
        {
          selector:
            'node[type = "bank_account"], node[type = "address"], node[type = "registry"], node[type = "document"], node[type = "entry"]',
          style: { shape: "round-tag", "border-color": MUTED, "border-style": "dashed" },
        },
        {
          selector: "node[?focus]",
          style: {
            "background-color": ACCENT,
            "border-color": ACCENT,
            width: ego ? 36 : 26,
            height: ego ? 36 : 26,
            "font-weight": 600,
            "font-size": 13,
            color: INK,
          },
        },
        {
          selector: "edge",
          style: {
            label: "",
            "font-family": FONT,
            "font-size": 10,
            color: ACCENT,
            "text-background-color": "#fff",
            "text-background-opacity": 1,
            "text-background-padding": "3px",
            width: "data(weight)",
            "line-color": LINE,
            "target-arrow-color": LINE,
            "target-arrow-shape": "triangle",
            "arrow-scale": 0.7,
            "curve-style": "bezier",
          },
        },
        { selector: 'edge[origin = "document"], edge[origin = "human"]', style: { "line-color": MUTED } },
        {
          selector: 'edge[stance = "refutes"]',
          style: { "line-color": SUPPORTS, "target-arrow-color": SUPPORTS, "line-style": "dashed" },
        },
        {
          selector: 'edge[path = "yes"]',
          style: { label: "data(label)", "line-color": ACCENT, "target-arrow-color": ACCENT, width: 3 },
        },
        {
          selector: "edge:selected",
          style: { label: "data(label)", "line-color": ACCENT, "target-arrow-color": ACCENT, width: 2.5 },
        },
        { selector: "node:selected", style: { "border-width": 3 } },
        { selector: "node:active, edge:active", style: { "overlay-opacity": 0 } },
      ],
      layout: (ego
        ? {
            name: "concentric",
            concentric: (n: cytoscape.NodeSingular) => (n.data("focus") ? 3 : n.data("type") === "person" ? 2 : 1),
            levelWidth: () => 1,
            minNodeSpacing: 26,
            spacingFactor: 0.85,
            avoidOverlap: true,
            padding: 40,
            animate: false,
          }
        : {
            name: "cose",
            padding: 40,
            animate: false,
            nodeRepulsion: () => 9000,
            idealEdgeLength: () => 90,
          }) as cytoscape.LayoutOptions,
      wheelSensitivity: 0.2,
      minZoom: 0.3,
      maxZoom: 2.5,
    });
    inst.on("tap", "edge", (ev) => onSelect(edges[ev.target.data("idx") as number] ?? null));
    inst.on("tap", "node", (ev) => onNode?.(ev.target.id()));
    inst.on("tap", (ev) => {
      if (ev.target === inst) onSelect(null);
    });
    cy.current = inst;
    // The container may get its size after the first layout (async data, grid reflow): refit when it does.
    const container = ref.current;
    const resized = new ResizeObserver(() => {
      inst.resize();
      inst.fit(undefined, 40);
    });
    resized.observe(container);
    return () => {
      resized.disconnect();
      inst.destroy();
    };
  }, [nodes, edges, onSelect, onNode, highlight]);

  return <div ref={ref} className="h-full w-full" />;
}

const money = (v?: number) => (v == null ? "" : v.toLocaleString("en-US", { maximumFractionDigits: 0 }));

/** One link in words with its numbers and sources. */
export function EdgeDetail({ edge, label }: { edge: GraphEdge; label: (id: string) => string }) {
  return (
    <div>
      <p>
        <span className="font-medium">{label(edge.source)}</span>{" "}
        <span className="text-muted">{relationText(edge)}</span>{" "}
        <span className="font-medium">{label(edge.target)}</span>
      </p>
      {edge.amount != null && <p className="num mt-1 text-[13px] text-ink-2">{money(edge.amount)} total</p>}
      {edge.detail && (
        <p className={`mt-1 text-[13px] ${edge.stance === "refutes" ? "text-supports" : "text-ink-2"}`}>
          {edge.detail}
        </p>
      )}
      <EdgeSources edge={edge} />
    </div>
  );
}

/** "How is X linked to Y?": fetches the best-explained path and lists each hop with its source. */
export function PathFinder({
  from: fixedFrom,
  suggestions,
  onPath,
}: {
  from?: string;
  suggestions: GraphNode[];
  onPath?: (path: Graph | null) => void;
}) {
  const [from, setFrom] = useState(fixedFrom ?? "");
  const [to, setTo] = useState("");
  const [result, setResult] = useState<{ path?: Graph; error?: string }>({});
  const listId = useId();
  const find = (ev: FormEvent) => {
    ev.preventDefault();
    const a = (fixedFrom ?? from).trim();
    if (!a || !to.trim()) return;
    api(`/api/graph/path?from=${encodeURIComponent(a)}&to=${encodeURIComponent(to.trim())}`, Graph).then(
      (path) => {
        setResult({ path });
        onPath?.(path);
      },
      (err: Error) => {
        setResult({ error: err.message });
        onPath?.(null);
      },
    );
  };
  const label = (id: string) =>
    result.path?.nodes.find((n) => n.id === id)?.label ?? suggestions.find((n) => n.id === id)?.label ?? id;
  const input = "w-full rounded-lg border border-line bg-panel px-2.5 py-1.5 text-[13px]";
  return (
    <form onSubmit={find}>
      <datalist id={listId}>
        {suggestions.map((n) => (
          <option key={n.id} value={n.id}>
            {n.label}
          </option>
        ))}
      </datalist>
      <div className="flex gap-2">
        {fixedFrom == null && (
          <input
            className={input}
            list={listId}
            placeholder="from (p-…, supplier-…)"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        )}
        <input
          className={input}
          list={listId}
          placeholder="to (p-…, supplier-…, ACCT-…)"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <button type="submit" className="rounded-lg border border-line px-3 text-[13px]">
          Link
        </button>
      </div>
      {result.error && <p className="mt-2 text-[13px] text-muted">{result.error}</p>}
      {result.path && (
        <ol className="m-0 mt-3 list-none space-y-3 border-l border-line pl-3">
          {result.path.edges.map((e) => (
            <li key={edgeKey(e)}>
              <EdgeDetail edge={e} label={label} />
            </li>
          ))}
        </ol>
      )}
    </form>
  );
}

/**
 * The case-file graph: the person's stored neighbourhood; tap a node to expand it, ask how two nodes are linked.
 * Mount with `key={personId}` so expansions reset when the person changes.
 */
export function GraphPanel({ personId }: { personId: string }) {
  const state = useApi(`/api/graph/person/${encodeURIComponent(personId)}`, Graph);
  const [extra, setExtra] = useState<Graph>({ nodes: [], edges: [] });
  const [edge, setEdge] = useState<GraphEdge | null>(null);
  const [highlight, setHighlight] = useState<Set<string>>(new Set());
  const expanded = useRef(new Set([personId]));
  const graph = useMemo(() => (state.data ? mergeGraphs(state.data, extra) : null), [state.data, extra]);
  const select = useCallback((e: GraphEdge | null) => setEdge(e), []);
  const expand = useCallback((id: string) => {
    if (expanded.current.has(id)) return;
    expanded.current.add(id);
    api(`/api/graph/node/${encodeURIComponent(id)}`, Graph).then(
      (more) => setExtra((g) => mergeGraphs(g, more)),
      () => expanded.current.delete(id),
    );
  }, []);
  const showPath = useCallback((path: Graph | null) => {
    if (path) setExtra((g) => mergeGraphs(g, path));
    setHighlight(new Set(path?.edges.map(edgeKey) ?? []));
  }, []);

  if (state.error) return <p className="p-5 text-muted">{state.error}</p>;
  if (!graph) return <p className="p-5 text-muted">Loading graph…</p>;
  const label = (id: string) => graph.nodes.find((n) => n.id === id)?.label ?? id;
  return (
    <div className="grid overflow-hidden rounded-xl border border-line bg-panel lg:grid-cols-[1fr_320px]">
      <div className="h-[480px] border-b border-line lg:border-r lg:border-b-0">
        <EvidenceGraph
          nodes={graph.nodes}
          edges={graph.edges}
          onSelect={select}
          onNode={expand}
          highlight={highlight}
        />
      </div>
      <div className="max-h-[480px] overflow-y-auto p-5">
        <p className="text-[12px] text-muted">Link</p>
        <div className="mt-2">
          {edge ? (
            <EdgeDetail edge={edge} label={label} />
          ) : (
            <p className="text-muted">Click a line to see where the link comes from, a node to expand it.</p>
          )}
        </div>
        <p className="mt-6 text-[12px] text-muted">How is {label(personId)} linked to …?</p>
        <div className="mt-2">
          <PathFinder from={personId} suggestions={graph.nodes.filter((n) => n.id !== personId)} onPath={showPath} />
        </div>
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
            supplier · ◇ customer · dashed tag: account, address, registry no.
          </p>
          <p>
            <span className="mr-2 inline-block w-4 border-t-2 border-dashed border-supports align-middle" />
            declared interest (clears)
          </p>
          <p>
            <Link to="/app/graph">Graph explorer: shared accounts and clusters →</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
