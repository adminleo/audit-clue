/** Questions over the stored graph, answered in memory with graphology (loaded once per dataset and version). */
import { MultiUndirectedGraph } from "graphology";
import { bidirectional } from "graphology-shortest-path/dijkstra";
import type { Db } from "../db.ts";
import { graphVersion, readGraph, type NodeType, type StoredEdge, type StoredNode } from "./store.ts";

export type View = { nodes: (StoredNode & { focus?: boolean })[]; edges: StoredEdge[] };
type G = MultiUndirectedGraph<StoredNode, StoredEdge>;

/** Identifier nodes: a party's account, address or registry no. Linked to two parties, they are worth a look. */
const IDENTIFIERS: NodeType[] = ["bank_account", "address", "registry"];
const PARTIES: NodeType[] = ["person", "supplier", "customer"];

const loaded = new WeakMap<Db, { version: string; graph: G }>();

export async function loadGraph(db: Db): Promise<G> {
  const version = await graphVersion(db);
  const hit = loaded.get(db);
  if (hit?.version === version) return hit.graph;
  const { nodes, edges } = await readGraph(db);
  const graph: G = new MultiUndirectedGraph();
  for (const n of nodes) graph.mergeNode(n.id, n);
  for (const e of edges) if (graph.hasNode(e.source) && graph.hasNode(e.target)) graph.addEdge(e.source, e.target, e);
  loaded.set(db, { version, graph });
  return graph;
}

const node = (g: G, id: string): StoredNode => g.getNodeAttributes(id);

/** Neighbours with whom a node shares an edge, regardless of how many edges. */
const degree = (g: G, id: string) => g.neighbors(id).length;

/**
 * How strong an edge is as an explanation (lower = stronger): document facts over records over ledger
 * aggregates, ownership first. Edges at busy nodes cost more, so routine hubs (an AP clerk who keys every
 * invoice) do not become the explanation.
 */
const RELATION_COST: Record<string, number> = {
  owns: 0.5,
  manages: 0.7,
  holds_account: 0.8,
  paid_to_account: 0.8,
  registered_at: 0.9,
};
const ORIGIN_COST = { human: 1, document: 1, records: 2, ledger: 3 } as const;

function cost(g: G, e: StoredEdge): number {
  const base = RELATION_COST[e.relation] ?? ORIGIN_COST[e.origin];
  return base + 0.5 * Math.log2(degree(g, e.source)) + 0.5 * Math.log2(degree(g, e.target));
}

function cheapestEdge(g: G, a: string, b: string): StoredEdge | null {
  let best: StoredEdge | null = null;
  for (const e of g.edges(a, b)) {
    const attrs = g.getEdgeAttributes(e);
    if (!best || cost(g, attrs) < cost(g, best)) best = attrs;
  }
  return best;
}

/** The best-explained path from one node to another, as hops in order; null when they are not connected. */
export async function path(db: Db, from: string, to: string): Promise<View | null> {
  const g = await loadGraph(db);
  if (!g.hasNode(from) || !g.hasNode(to)) return null;
  if (from === to) return { nodes: [{ ...node(g, from), focus: true }], edges: [] };
  const ids = bidirectional(g, from, to, (_e, attrs) => cost(g, attrs));
  if (!ids?.length) return null;
  const edges: StoredEdge[] = [];
  for (let i = 1; i < ids.length; i++) {
    const e = cheapestEdge(g, ids[i - 1]!, ids[i]!);
    if (e) edges.push(e);
  }
  return { nodes: ids.map((id) => ({ ...node(g, id), ...(id === from || id === to ? { focus: true } : {}) })), edges };
}

export type SharedNode = {
  node: StoredNode;
  parties: StoredNode[];
  edges: StoredEdge[];
  /** Linked to a person and a supplier/customer at once: the classic "employee is the supplier" signal. */
  mixed: boolean;
};

/** Accounts, addresses and registry numbers linked to more than one party; person + party links first. */
export async function sharedNodes(db: Db): Promise<SharedNode[]> {
  const g = await loadGraph(db);
  const out: SharedNode[] = [];
  g.forEachNode((id, attrs) => {
    if (!IDENTIFIERS.includes(attrs.type)) return;
    const parties = g.neighbors(id).filter((n) => PARTIES.includes(node(g, n).type));
    if (parties.length < 2) return;
    const types = new Set(parties.map((n) => node(g, n).type));
    out.push({
      node: attrs,
      parties: parties.map((n) => node(g, n)),
      edges: g.edges(id).map((e) => g.getEdgeAttributes(e)),
      mixed: types.has("person") && (types.has("supplier") || types.has("customer")),
    });
  });
  return out.sort((a, b) => Number(b.mixed) - Number(a.mixed) || b.parties.length - a.parties.length);
}

export type Cluster = { person_ids: string[]; graph: View };

/**
 * Suspects (people with leads) linked directly (any edge) or through one shared non-person node that is not
 * routine: an account, address or registry no., or a party where at least one link is more than ledger work (a
 * document, a disclosure). A node is routine when more than max(10, 5 % of all people) people touch it; the bound
 * scales with the company and is not tuned to one dataset.
 */
export async function clusters(db: Db, suspects: string[]): Promise<Cluster[]> {
  const g = await loadGraph(db);
  const people = g.filterNodes((_id, a) => a.type === "person").length;
  const routine = Math.max(10, Math.round(0.05 * people));
  const ids = [...new Set(suspects)].filter((s) => g.hasNode(s)).sort();
  const isSuspect = new Set(ids);

  const parent = new Map(ids.map((s) => [s, s]));
  const find = (s: string): string => {
    const p = parent.get(s)!;
    if (p === s) return s;
    const root = find(p);
    parent.set(s, root);
    return root;
  };
  const links: [string, string][] = [];
  const union = (a: string, b: string) => parent.set(find(a), find(b));

  const strong = (a: string, b: string) => g.edges(a, b).some((e) => g.getEdgeAttributes(e).origin !== "ledger");
  for (const s of ids) {
    for (const n of g.neighbors(s)) {
      if (isSuspect.has(n)) {
        union(s, n);
        links.push([s, n]);
        continue;
      }
      // Through a colleague is org structure, not acting together; through a party only with more than ledger work.
      if (node(g, n).type === "person") continue;
      const peopleAtN = g.neighbors(n).filter((m) => node(g, m).type === "person").length;
      if (peopleAtN > routine) continue;
      for (const m of g.neighbors(n)) {
        if (m === s || !isSuspect.has(m)) continue;
        if (!IDENTIFIERS.includes(node(g, n).type) && !strong(s, n) && !strong(n, m)) continue;
        union(s, m);
        links.push([s, n], [n, m]);
      }
    }
  }

  const groups = new Map<string, string[]>();
  for (const s of ids) {
    const root = find(s);
    const list = groups.get(root);
    if (list) list.push(s);
    else groups.set(root, [s]);
  }
  const out: Cluster[] = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const memberSet = new Set(members);
    const used = links.filter(([a, b]) => memberSet.has(a) || memberSet.has(b));
    const nodeIds = new Set(used.flat());
    const edges = new Map<string, StoredEdge>();
    for (const [a, b] of used) {
      const key = [a, b].sort().join("|");
      if (!edges.has(key)) {
        const e = cheapestEdge(g, a, b);
        if (e) edges.set(key, e);
      }
    }
    out.push({
      person_ids: members,
      graph: {
        nodes: [...nodeIds].map((id) => ({ ...node(g, id), ...(memberSet.has(id) ? { focus: true } : {}) })),
        edges: [...edges.values()],
      },
    });
  }
  return out.sort((a, b) => b.person_ids.length - a.person_ids.length);
}

const PER_RELATION = 8;
const INDUCED_MAX = 40;

/**
 * A node and its neighbours, kept readable: every document and human edge, the top edges per relation for the
 * aggregated ledger and records links (by amount, then count), plus links among the shown neighbours.
 */
export async function neighbourhood(db: Db, id: string, perRelation = PER_RELATION): Promise<View | null> {
  const g = await loadGraph(db);
  if (!g.hasNode(id)) return null;
  const incident = g.edges(id).map((e) => g.getEdgeAttributes(e));
  const byRelation = new Map<string, StoredEdge[]>();
  for (const e of incident) {
    const list = byRelation.get(e.relation);
    if (list) list.push(e);
    else byRelation.set(e.relation, [e]);
  }
  const kept: StoredEdge[] = [];
  for (const group of byRelation.values()) {
    const strong = group.filter((e) => e.origin === "document" || e.origin === "human");
    const weak = group
      .filter((e) => e.origin === "ledger" || e.origin === "records")
      .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0) || (b.count ?? 0) - (a.count ?? 0))
      .slice(0, perRelation);
    kept.push(...strong, ...weak);
  }
  const shown = new Set([id, ...kept.flatMap((e) => [e.source, e.target])]);
  const induced: StoredEdge[] = [];
  for (const n of shown) {
    if (n === id) continue;
    for (const e of g.edges(n)) {
      const a = g.getEdgeAttributes(e);
      const other = a.source === n ? a.target : a.source;
      if (other !== id && other > n && shown.has(other)) induced.push(a);
    }
  }
  return {
    nodes: [...shown].map((n) => ({ ...node(g, n), ...(n === id ? { focus: true } : {}) })),
    edges: [...kept, ...induced.slice(0, INDUCED_MAX)],
  };
}
