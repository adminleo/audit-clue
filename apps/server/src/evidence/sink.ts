/** Where results go: state/{dataset}/evidence.jsonl (read by Store) and the graph store (WS-G's addEdges). */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EvidenceItem, type GraphEdge, type GraphNode } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";

/** Merges items into evidence.jsonl by evidence_id (re-reading a file replaces its items, never duplicates). */
export function writeEvidence(cfg: Config, items: EvidenceItem[]): { added: number; total: number } {
  mkdirSync(cfg.stateDir, { recursive: true });
  const path = join(cfg.stateDir, "evidence.jsonl");
  const all = new Map<string, EvidenceItem>();
  if (existsSync(path))
    for (const line of readFileSync(path, "utf8").split("\n"))
      if (line.trim()) {
        const item = EvidenceItem.parse(JSON.parse(line));
        all.set(item.evidence_id, item);
      }
  const before = all.size;
  for (const item of items) all.set(item.evidence_id, EvidenceItem.parse(item));
  writeFileSync(path, [...all.values()].map((i) => JSON.stringify(i)).join("\n") + (all.size ? "\n" : ""));
  return { added: all.size - before, total: all.size };
}

export type EdgeSink = (edges: GraphEdge[], nodes: GraphNode[]) => Promise<boolean>;

/**
 * Writes edges through graph/'s `addEdges(db, edges, nodes?)` once WS-G exports it; until then it reports
 * false and the caller keeps the edges (tests assert on them directly).
 */
export function graphSink(db: Db): EdgeSink {
  return async (edges, nodes) => {
    const graph: Record<string, unknown> = await import("../graph/index.ts");
    const addEdges = graph.addEdges;
    if (typeof addEdges !== "function") return false;
    // The store keys edges by origin and source refs: everything the reader builds comes from a document,
    // and its single tx_id becomes the store's tx_ids.
    await addEdges(
      db,
      edges.map((e) => ({
        ...e,
        origin: e.origin ?? "document",
        tx_ids: e.tx_ids?.length ? e.tx_ids : e.tx_id ? [e.tx_id] : [],
      })),
      nodes,
    );
    return true;
  };
}
