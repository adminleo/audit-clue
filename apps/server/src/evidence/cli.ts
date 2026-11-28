/**
 * `bun run evidence` — read every received PBC document into EvidenceItems + graph edges. Spends no units.
 * `--download` also fetches files listed in cached responses but not yet on disk (unmetered, needs the token).
 * `--fixture <dir>` reads a folder of files instead (e.g. the field-guide bundle) and prints the result.
 * With DOCLING_URL set, PDFs also go through docling-serve (answers cached in state/<dataset>/docling-cache).
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { PbcClient } from "../pbc/client.ts";
import { buildEvidence } from "./build.ts";
import { readBundle, readReceived } from "./index.ts";

const args = process.argv.slice(2);
const cfg = loadConfig();
const fixture = args.includes("--fixture") ? args[args.indexOf("--fixture") + 1] : null;

if (fixture) {
  const refs = readdirSync(fixture)
    .sort()
    .map((filename) => ({
      source: "zip" as const,
      document_id: null,
      zip_path: filename,
      filename,
      content_type: "",
      local_path: join(fixture, filename),
      tx_ids: [],
      lead_id: null,
    }));
  const started = performance.now();
  const { docs } = await readBundle(refs, {
    doclingUrl: Bun.env.DOCLING_URL || null,
    doclingCacheDir: join(cfg.stateDir, "docling-cache"),
    // The folder the operator named on the command line is the only one read.
    roots: [fixture],
  });
  const res = buildEvidence(docs, { dataset: cfg.dataset, directory: { persons: [], suppliers: [] } });
  for (const e of res.edges) console.log(`${e.source} —${e.relation}→ ${e.target}${e.stance ? ` [${e.stance}]` : ""}`);
  console.log(
    `${res.evidence.length} evidence items, ${res.evidence.filter((e) => e.stance !== "neutral").length} with a stance, ` +
      `${refs.length} files read in ${((performance.now() - started) / 1000).toFixed(1)} s`,
  );
} else {
  const db = await openDb(cfg);
  try {
    const res = await readReceived(cfg, db, new PbcClient(cfg), { download: args.includes("--download") });
    console.log(
      `${cfg.dataset}: ${res.evidence.length} evidence items (${res.written.added} new, ${res.written.total} total), ` +
        `${res.edges.length} edges ${res.graph ? "written to the graph" : "(graph store not available yet)"}, ` +
        `${res.skipped.length} files skipped`,
    );
  } finally {
    db.close();
  }
}
