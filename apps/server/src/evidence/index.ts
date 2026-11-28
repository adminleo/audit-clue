/**
 * Document reader (WS-D): received PBC files → EvidenceItems + graph edges. Never requests documents; it reads
 * what the cached PbcClient already holds (downloads are unmetered and only happen when asked).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import type { PbcClient } from "../pbc/client.ts";
import { assertInside } from "../safe-path.ts";
import { type BuildResult, buildEvidence } from "./build.ts";
import { readFacts } from "./facts.ts";
import { loadDirectory, loadPayments } from "./master.ts";
import { type ParseOptions, parseFile } from "./parse/index.ts";
import { type EdgeSink, graphSink, writeEvidence } from "./sink.ts";
import type { DocFacts, DocRef } from "./types.ts";

export { buildEvidence } from "./build.ts";
export { readFacts } from "./facts.ts";
export { parseFile } from "./parse/index.ts";

/** Parses files and reads their facts. Unreadable files (e.g. images without OCR) are returned as skipped. */
export async function readBundle(
  refs: DocRef[],
  opts: ParseOptions & { roots?: readonly string[] } = {},
): Promise<{ docs: DocFacts[]; skipped: DocRef[] }> {
  const docs: DocFacts[] = [];
  const skipped: DocRef[] = [];
  for (const ref of refs) {
    // Received files are read only from the folders they were written to.
    const path = opts.roots ? assertInside(opts.roots, ref.local_path) : ref.local_path;
    const bytes = new Uint8Array(readFileSync(path));
    const parsed = await parseFile(bytes, ref.filename, ref.content_type, opts);
    if (parsed) docs.push(readFacts(parsed, ref));
    else skipped.push(ref);
  }
  return { docs, skipped };
}

/** Every received document as a DocRef: entries from the cached responses, lead from the PBC log. */
export async function receivedRefs(client: PbcClient, { download = false } = {}): Promise<DocRef[]> {
  const leadOf = new Map<string, string>();
  for (const e of client.log()) for (const id of e.document_ids) if (e.lead_id) leadOf.set(id, e.lead_id);
  const refs = new Map<string, DocRef>();
  for (const res of client.cachedResponses()) {
    for (const doc of res.documents ?? []) {
      const path = client.localPath(doc);
      if (!existsSync(path) && !(download && (await client.download(doc)))) continue;
      const prev = refs.get(doc.document_id);
      refs.set(doc.document_id, {
        source: "pbc",
        document_id: doc.document_id,
        zip_path: null,
        filename: doc.filename,
        content_type: doc.content_type,
        local_path: path,
        tx_ids: [...new Set([...(prev?.tx_ids ?? []), ...(res._requested_ids ?? [])])],
        lead_id: leadOf.get(doc.document_id) ?? null,
      });
    }
  }
  return [...refs.values()];
}

export type ReadResult = BuildResult & { skipped: DocRef[]; written: { added: number; total: number }; graph: boolean };

/** Reads all received documents, writes EvidenceItems and pushes edges to the graph store when it exists. */
export async function readReceived(
  cfg: Config,
  db: Db,
  client: PbcClient,
  opts: ParseOptions & { download?: boolean; sink?: EdgeSink } = {},
): Promise<ReadResult> {
  const refs = await receivedRefs(client, { download: opts.download });
  const { docs, skipped } = await readBundle(refs, {
    doclingUrl: Bun.env.DOCLING_URL || null,
    roots: [client.docDir, join(cfg.dataDir, "records")],
    ...opts,
  });
  const result = buildEvidence(docs, {
    dataset: cfg.dataset,
    directory: await loadDirectory(db),
    payments: await loadPayments(db, docs),
  });
  const written = writeEvidence(cfg, result.evidence);
  const graph = await (opts.sink ?? graphSink(db))(result.edges, result.nodes);
  return { ...result, skipped, written, graph };
}
