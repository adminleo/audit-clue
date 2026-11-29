/**
 * Component 3 — Graph & Entity Matching Analytics.
 *
 * Implements:
 *   1. Raw-preserving entity normalization for addresses, names, and bank accounts (`NormalizedValue`).
 *   2. Bipartite Pointwise Mutual Information (PMI) comparing high-risk `(preparer, approver)` and
 *      `(requester, supplier)` pairs against normal workflow frequencies.
 *   3. Hub-suppressed Personalized PageRank (PPR) starting from evidence-backed seeds, suppressing busy
 *      hub nodes and attaching the exact 2-hop or 3-hop explanatory path to every referred person.
 */
import type { GraphEdge, GraphNode } from "@audit-clue/contracts";

export type NormalizedValue = {
  kind: "address" | "name" | "account";
  /** Original verbatim text preserved for display and quote verification. */
  raw: string;
  /** Canonical comparison key. */
  normalized: string;
};

const STREET_ABBR: Record<string, string> = {
  st: "street",
  ave: "avenue",
  rd: "road",
  ln: "lane",
  dr: "drive",
  blvd: "boulevard",
  ct: "court",
  pl: "place",
};

/** Normalizes a street address while retaining the original verbatim string. */
export function normalizeAddress(raw: string): NormalizedValue {
  const tokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => STREET_ABBR[t] ?? t);
  return { kind: "address", raw, normalized: tokens.join(" ") };
}

/** Normalizes a personal name (drops middle initials and punctuation) while retaining the original string. */
export function normalizeName(raw: string): NormalizedValue {
  const normalized = raw
    .toLowerCase()
    .replace(/\b[a-z]\.\s*/g, "")
    .replace(/[^a-z' -]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return { kind: "name", raw, normalized };
}

/** Normalizes a bank account identifier (strips whitespace/punctuation inside digits) while retaining raw. */
export function normalizeAccount(raw: string): NormalizedValue {
  const upper = raw.trim().toUpperCase();
  const m = upper.match(/^(ACCT)[\s-]*([0-9\s-]+)$/);
  const normalized = m ? `${m[1]}-${m[2]!.replace(/[^0-9]/g, "")}` : upper.replace(/[^A-Z0-9]+/g, "");
  return { kind: "account", raw, normalized };
}

export type WorkflowPair = {
  leftId: string;
  rightId: string;
  highRisk: boolean;
  txId: string;
};

export type PairPmiResult = {
  pairType: "preparer_approver" | "requester_supplier";
  leftId: string;
  rightId: string;
  highRiskCount: number;
  normalCount: number;
  pmi: number;
  lift: number;
  sampleTxIds: string[];
};

const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

/**
 * Compares high-risk pair frequencies against normal workflow marginals using Laplace-smoothed PMI:
 *   PMI(u, v) = log2( P_high(u, v) / (P_normal(u) * P_normal(v)) )
 * High positive PMI flags colluding pairs that co-occur disproportionately on risky entries vs. baseline work.
 */
export function computePairPMI(
  pairs: WorkflowPair[],
  pairType: "preparer_approver" | "requester_supplier",
  opts: { minHighRiskCount?: number; smoothing?: number } = {},
): PairPmiResult[] {
  const minHigh = opts.minHighRiskCount ?? 2;
  const alpha = opts.smoothing ?? 0.5;

  const highPairCounts = new Map<string, { leftId: string; rightId: string; count: number; txs: string[] }>();
  const normalPairCounts = new Map<string, number>();
  const normalLeft = new Map<string, number>();
  const normalRight = new Map<string, number>();
  let totalHigh = 0;
  let totalNormal = 0;

  for (const p of [...pairs].sort((a, b) => a.txId.localeCompare(b.txId))) {
    const key = `${p.leftId}|${p.rightId}`;
    if (p.highRisk) {
      totalHigh += 1;
      const cur = highPairCounts.get(key) ?? { leftId: p.leftId, rightId: p.rightId, count: 0, txs: [] };
      cur.count += 1;
      if (cur.txs.length < 5) cur.txs.push(p.txId);
      highPairCounts.set(key, cur);
    } else {
      totalNormal += 1;
      normalPairCounts.set(key, (normalPairCounts.get(key) ?? 0) + 1);
      normalLeft.set(p.leftId, (normalLeft.get(p.leftId) ?? 0) + 1);
      normalRight.set(p.rightId, (normalRight.get(p.rightId) ?? 0) + 1);
    }
  }

  if (totalHigh === 0) return [];
  const nLeft = Math.max(normalLeft.size, 1);
  const nRight = Math.max(normalRight.size, 1);
  const out: PairPmiResult[] = [];

  for (const [key, item] of highPairCounts) {
    if (item.count < minHigh) continue;
    const pHighPair = (item.count + alpha) / (totalHigh + alpha * Math.max(highPairCounts.size, 1));
    const pNormL = ((normalLeft.get(item.leftId) ?? 0) + alpha) / (totalNormal + alpha * nLeft);
    const pNormR = ((normalRight.get(item.rightId) ?? 0) + alpha) / (totalNormal + alpha * nRight);
    const normalRate = normalPairCounts.get(key) ?? 0;
    const expectedNormal = pNormL * pNormR;
    const lift = pHighPair / Math.max(expectedNormal, 1e-9);
    const pmi = Math.log2(Math.max(lift, 1e-9));
    out.push({
      pairType,
      leftId: item.leftId,
      rightId: item.rightId,
      highRiskCount: item.count,
      normalCount: normalRate,
      pmi: round4(pmi),
      lift: round4(lift),
      sampleTxIds: item.txs,
    });
  }

  return out.sort(
    (a, b) =>
      b.pmi - a.pmi ||
      b.highRiskCount - a.highRiskCount ||
      a.leftId.localeCompare(b.leftId) ||
      a.rightId.localeCompare(b.rightId),
  );
}

export type PprReferral = {
  personId: string;
  label: string;
  score: number;
  seedId: string;
  hops: number;
  pathNodes: GraphNode[];
  pathEdges: GraphEdge[];
};

export type PprReport = {
  seeds: string[];
  suppressedHubs: string[];
  referrals: PprReferral[];
};

export type PprOptions = {
  /** Restart probability toward evidence-backed seeds (default 0.25). */
  alpha?: number;
  iterations?: number;
  /** Maximum degree before a non-identifier node is suppressed as a busy hub. */
  hubDegreeThreshold?: number;
  minScore?: number;
};

const IDENTIFIER_TYPES = new Set<GraphNode["type"]>(["bank_account", "address", "registry"]);

function edgeWeight(e: GraphEdge): number {
  let w = e.origin === "document" || e.origin === "human" ? 3.0 : 1.0;
  if (e.stance === "supports") w *= 2.0;
  if (e.stance === "refutes") w *= 0.1;
  return w;
}

/**
 * Runs hub-suppressed Personalized PageRank starting from evidence-backed seed nodes,
 * then attaches the shortest 2- or 3-hop explanatory path from a seed to every referred person.
 */
export function personalizedPageRank(
  nodes: GraphNode[],
  edges: GraphEdge[],
  seeds: string[],
  opts: PprOptions = {},
): PprReport {
  const alpha = opts.alpha ?? 0.25;
  const iterations = opts.iterations ?? 30;
  const minScore = opts.minScore ?? 0.005;

  // Canonicalize duplicate address/account nodes cleanly while preserving original node labels.
  const canonicalId = new Map<string, string>();
  const nodeMap = new Map<string, GraphNode>();
  const byNormKey = new Map<string, string>();
  for (const n of nodes) {
    let key: string | null = null;
    if (n.type === "address") key = `addr:${normalizeAddress(n.label).normalized}`;
    else if (n.type === "bank_account") key = `acct:${normalizeAccount(n.label).normalized}`;
    if (key && byNormKey.has(key)) {
      canonicalId.set(n.id, byNormKey.get(key)!);
    } else {
      if (key) byNormKey.set(key, n.id);
      canonicalId.set(n.id, n.id);
      nodeMap.set(n.id, n);
    }
  }
  const canon = (id: string) => canonicalId.get(id) ?? id;

  // Build undirected weighted adjacency list.
  const adj = new Map<string, Array<{ to: string; weight: number; edge: GraphEdge }>>();
  for (const id of nodeMap.keys()) adj.set(id, []);
  for (const e of edges) {
    const u = canon(e.source);
    const v = canon(e.target);
    if (u === v || !nodeMap.has(u) || !nodeMap.has(v)) continue;
    const w = edgeWeight(e);
    adj.get(u)!.push({ to: v, weight: w, edge: e });
    adj.get(v)!.push({ to: u, weight: w, edge: e });
  }

  const personCount = [...nodeMap.values()].filter((n) => n.type === "person").length;
  const hubThreshold = opts.hubDegreeThreshold ?? Math.max(10, Math.round(0.05 * personCount));
  const seedSet = new Set(seeds.map(canon).filter((s) => nodeMap.has(s)));

  // Suppress busy non-identifier hub nodes (e.g. AP clerk or company head-office hub touched by everyone).
  const suppressedHubs = new Set<string>();
  for (const [id, nbrs] of adj) {
    if (seedSet.has(id)) continue;
    const n = nodeMap.get(id)!;
    if (IDENTIFIER_TYPES.has(n.type)) continue;
    const uniqNbrs = new Set(nbrs.map((x) => x.to)).size;
    if (uniqNbrs > hubThreshold) suppressedHubs.add(id);
  }

  if (!seedSet.size) {
    return { seeds: [], suppressedHubs: [...suppressedHubs].sort(), referrals: [] };
  }

  // Power iteration over non-suppressed subgraph.
  const activeIds = [...nodeMap.keys()].filter((id) => !suppressedHubs.has(id));
  let rank = new Map<string, number>();
  for (const id of activeIds) rank.set(id, seedSet.has(id) ? 1 / seedSet.size : 0);

  for (let iter = 0; iter < iterations; iter++) {
    const next = new Map<string, number>();
    for (const id of activeIds) next.set(id, seedSet.has(id) ? alpha / seedSet.size : 0);
    for (const u of activeIds) {
      const r = rank.get(u) ?? 0;
      if (r <= 1e-12) continue;
      const validNbrs = (adj.get(u) ?? []).filter((x) => !suppressedHubs.has(x.to));
      const totW = validNbrs.reduce((s, x) => s + x.weight, 0);
      if (totW <= 0) {
        // Dangling mass returns to seeds.
        for (const s of seedSet) next.set(s, (next.get(s) ?? 0) + ((1 - alpha) * r) / seedSet.size);
        continue;
      }
      for (const { to, weight } of validNbrs) {
        next.set(to, (next.get(to) ?? 0) + (1 - alpha) * r * (weight / totW));
      }
    }
    rank = next;
  }

  // Bounded BFS (2 or 3 hops) from seeds to find the shortest explanatory path to each referred person.
  const findTwoOrThreeHopPath = (
    targetId: string,
  ): { seedId: string; pathNodes: GraphNode[]; pathEdges: GraphEdge[] } | null => {
    const queue: Array<{ cur: string; seedId: string; nodes: string[]; edges: GraphEdge[] }> = [];
    const visited = new Map<string, number>();
    for (const s of seedSet) {
      queue.push({ cur: s, seedId: s, nodes: [s], edges: [] });
      visited.set(s, 0);
    }
    while (queue.length) {
      const item = queue.shift()!;
      const depth = item.edges.length;
      if (depth >= 3) continue;
      const nbrs = (adj.get(item.cur) ?? [])
        .filter((x) => !suppressedHubs.has(x.to))
        .sort((a, b) => b.weight - a.weight);
      for (const { to, edge } of nbrs) {
        const nextDepth = depth + 1;
        if (to === targetId && (nextDepth === 2 || nextDepth === 3)) {
          return {
            seedId: item.seedId,
            pathNodes: [...item.nodes, to].map((id) => nodeMap.get(id)!),
            pathEdges: [...item.edges, edge],
          };
        }
        if (nextDepth < 3 && (visited.get(to) ?? 99) > nextDepth) {
          visited.set(to, nextDepth);
          queue.push({ cur: to, seedId: item.seedId, nodes: [...item.nodes, to], edges: [...item.edges, edge] });
        }
      }
    }
    return null;
  };

  const referrals: PprReferral[] = [];
  for (const id of activeIds) {
    if (seedSet.has(id)) continue;
    const node = nodeMap.get(id)!;
    if (node.type !== "person") continue;
    const score = rank.get(id) ?? 0;
    if (score < minScore) continue;
    const path = findTwoOrThreeHopPath(id);
    if (!path) continue; // Every referral MUST carry a 2- or 3-hop explanatory path.
    referrals.push({
      personId: id,
      label: node.label,
      score: round4(score),
      seedId: path.seedId,
      hops: path.pathEdges.length,
      pathNodes: path.pathNodes,
      pathEdges: path.pathEdges,
    });
  }

  referrals.sort((a, b) => b.score - a.score || a.hops - b.hops);
  return {
    seeds: [...seedSet].sort(),
    suppressedHubs: [...suppressedHubs].sort(),
    referrals,
  };
}
