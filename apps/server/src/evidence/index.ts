/**
 * Document reader (WS-D): received PBC files → EvidenceItems + graph edges. Never requests documents; it reads
 * what the cached PbcClient already holds (downloads are unmetered and only happen when asked).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config.ts";
import { attributeDetectorLeads } from "../detectors/run.ts";
import type { Db } from "../db.ts";
import type { PbcClient } from "../pbc/client.ts";
import { confinedPath } from "../safe-path.ts";
import { type BuildResult, buildEvidence } from "./build.ts";
import { readFacts } from "./facts.ts";
import { loadDirectory, loadEntryOwners, loadPayments } from "./master.ts";
import { type ParseOptions, parseFile } from "./parse/index.ts";
import { type EdgeSink, graphSink, writeEvidence } from "./sink.ts";
import type { DocFacts, DocRef, ParsedDoc } from "./types.ts";

export { buildEvidence } from "./build.ts";
export { readFacts } from "./facts.ts";
export { parseFile } from "./parse/index.ts";

/** Files read at once. docling-serve answers each file after a fixed ~5 s, so a bundle read in parallel takes ~5 s. */
const CONCURRENCY = 8;

/**
 * Parses files (in parallel, results in input order) and reads their facts. Unreadable files are returned as skipped.
 * `roots` is required: a file is read only if it lies inside one of these folders (no path from input is trusted).
 */
export async function readBundle(
  refs: DocRef[],
  opts: ParseOptions & { concurrency?: number; roots: readonly string[] },
): Promise<{ docs: DocFacts[]; skipped: DocRef[] }> {
  const parsed: (ParsedDoc | null)[] = Array.from({ length: refs.length }, () => null);
  let next = 0;
  const worker = async () => {
    while (next < refs.length) {
      const i = next++;
      const ref = refs[i]!;
      // Received files are read only from the folders they were written to.
      const bytes = new Uint8Array(readFileSync(confinedPath(opts.roots, ref.local_path)));
      parsed[i] = await parseFile(bytes, ref.filename, ref.content_type, opts);
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? CONCURRENCY, refs.length)) }, worker),
  );
  const docs: DocFacts[] = [];
  const skipped: DocRef[] = [];
  refs.forEach((ref, i) => {
    const p = parsed[i];
    if (p) docs.push(readFacts(p, ref));
    else skipped.push(ref);
  });
  return { docs, skipped };
}

/** Every received document as a DocRef: entries from the cached responses, lead from the PBC log. */
export async function receivedRefs(client: PbcClient, { download = false } = {}): Promise<DocRef[]> {
  const leadOf = new Map<string, string>();
  for (const e of client.log()) for (const id of e.document_ids) if (e.lead_id) leadOf.set(id, e.lead_id);
  const refs = new Map<string, DocRef>();
  const txSets = new Map<string, Set<string>>();
  for (const res of client.cachedResponses()) {
    for (const doc of res.documents ?? []) {
      const path = client.localPath(doc);
      if (!existsSync(path) && !(download && (await client.download(doc)))) continue;
      let txSet = txSets.get(doc.document_id);
      if (!txSet) {
        txSet = new Set<string>();
        txSets.set(doc.document_id, txSet);
      }
      for (const id of res._requested_ids ?? []) txSet.add(id);
      if (!refs.has(doc.document_id)) {
        refs.set(doc.document_id, {
          source: "pbc",
          document_id: doc.document_id,
          zip_path: null,
          filename: doc.filename,
          content_type: doc.content_type,
          local_path: path,
          tx_ids: [],
          lead_id: leadOf.get(doc.document_id) ?? null,
        });
      }
    }
  }
  for (const [docId, ref] of refs) {
    ref.tx_ids = [...(txSets.get(docId) ?? [])];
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
    doclingCacheDir: join(cfg.stateDir, "docling-cache"),
    roots: [client.docDir, join(cfg.dataDir, "records")],
    ...opts,
  });
  const result = buildEvidence(docs, {
    dataset: cfg.dataset,
    directory: await loadDirectory(db),
    payments: await loadPayments(db, docs),
    entryOwners: await loadEntryOwners(db, docs),
  });
  const written = writeEvidence(cfg, result.evidence);
  // Scheme-first leads get the person their documents name.
  attributeDetectorLeads(
    cfg,
    result.evidence,
    docs.flatMap((d) =>
      d.ref.document_id ? [{ document_id: d.ref.document_id, tx_ids: d.ref.tx_ids, text: d.text }] : [],
    ),
  );
  const graph = await (opts.sink ?? graphSink(db))(result.edges, result.nodes);
  return { ...result, skipped, written, graph };
}
