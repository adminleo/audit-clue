/**
 * `bun run replay:build [--from practice] [--to local-practice-replay]`: a local dataset made of documents the team
 * already received, so attribution and the request planner can be tested with no API call and no unit.
 *
 * Copies the source dataset's free data (raw/) and places each received document of its golden set
 * (state/<from>/golden: accusations.json + docs/) under data/<to>/pbc/<tx_id>/: by the entry number in the file
 * name where there is one (entry_change_history-123.csv → the entry ending 0000123), otherwise with the first entry
 * of the accusation it was cited with whose own documents are there. Only entries the team requested have
 * documents; a request for any other entry comes back empty, so replay numbers are a floor for what the planner
 * would see live. Everything stays in gitignored folders.
 *
 * `--into-cache` instead loads the same documents into the source dataset's own PBC cache (cache/<from>/pbc and
 * docs), the shape the client writes after a real request. The app then reads them as received (evidence, proof,
 * document attribution) on a machine that did not make the requests. Entries already cached are left alone; the
 * client answers cached entries from the cache, so nothing is ever requested or charged again.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../config.ts";
import { assertSafeId, inside, safeFileName } from "../safe-path.ts";
import { goldenDir } from "./golden.ts";

type GoldenAccusation = { transaction_ids: string[]; document_ids: string[] };

/** The ledger entry a document's file name points at, if any (…-123.csv, …_entry_123.csv, …-123.1.html). */
export function entryOfFile(file: string, entries: string[]): string | null {
  const n = file.match(/(?:[-_]entry[-_]|-)(\d{2,7})(?:\.\d+)?\.[a-z]+$/i)?.[1];
  if (!n) return null;
  return entries.find((e) => e.replace(/\D/g, "").endsWith(n.padStart(7, "0"))) ?? null;
}

/** document_id → tx_id for every received golden document. */
export function placeDocuments(
  accusations: GoldenAccusation[],
  files: string[],
): Map<string, { tx: string; file: string }> {
  const fileOf = new Map(files.map((f) => [f.slice(0, f.indexOf("__")), f.slice(f.indexOf("__") + 2)]));
  const placed = new Map<string, { tx: string; file: string }>();
  for (const a of accusations)
    for (const id of a.document_ids) {
      const file = fileOf.get(id);
      const tx = file && entryOfFile(file, a.transaction_ids);
      if (file && tx && !placed.has(id)) placed.set(id, { tx, file });
    }
  for (const a of accusations) {
    const withDocs =
      a.transaction_ids.find((t) => [...placed.values()].some((p) => p.tx === t)) ?? a.transaction_ids[0];
    for (const id of a.document_ids) {
      const file = fileOf.get(id);
      if (file && withDocs && !placed.has(id)) placed.set(id, { tx: withDocs, file });
    }
  }
  return placed;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { from: { type: "string" }, to: { type: "string" }, "into-cache": { type: "boolean" } },
  });
  const from = loadConfig(values.from ?? "practice");
  const to = loadConfig(values.to ?? `local-${from.dataset}-replay`);
  if (!to.local) throw new Error("the replay target must be a local-<name> dataset");
  const golden = goldenDir(from);
  const docs = join(golden, "docs");
  if (!existsSync(join(golden, "accusations.json")) || !existsSync(docs))
    throw new Error(`no golden set in ${golden}: nothing received to replay`);
  const { accusations } = JSON.parse(readFileSync(inside(golden, "accusations.json"), "utf8")) as {
    accusations: GoldenAccusation[];
  };
  const files = readdirSync(docs);
  const placed = placeDocuments(accusations, files);

  if (values["into-cache"]) {
    const pbcDir = join(from.cacheDir, "pbc");
    const docDir = join(from.cacheDir, "docs");
    mkdirSync(pbcDir, { recursive: true });
    mkdirSync(docDir, { recursive: true });
    const byTx = new Map<string, { document_id: string; filename: string; content_type: string }[]>();
    for (const [id, { tx, file }] of placed)
      byTx.set(tx, [...(byTx.get(tx) ?? []), { document_id: id, filename: file, content_type: "" }]);
    let added = 0;
    for (const [tx, documents] of byTx) {
      const path = inside(pbcDir, `${assertSafeId(tx, "entry")}.json`);
      if (existsSync(path)) continue;
      for (const d of documents)
        copyFileSync(
          inside(docs, `${d.document_id}__${d.filename}`),
          inside(docDir, `${assertSafeId(d.document_id, "document id")}__${safeFileName(d.filename)}`),
        );
      writeFileSync(path, JSON.stringify({ documents, _requested_ids: [tx] }, null, 2) + "\n");
      added++;
    }
    console.log(`${from.dataset}: ${added} received entries added to ${pbcDir} (${byTx.size - added} already cached)`);
    process.exit(0);
  }

  rmSync(to.dataDir, { recursive: true, force: true });
  mkdirSync(join(to.dataDir, "raw"), { recursive: true });
  for (const f of readdirSync(join(from.dataDir, "raw")))
    copyFileSync(inside(join(from.dataDir, "raw"), f), inside(join(to.dataDir, "raw"), f));
  for (const [id, { tx, file }] of placed) {
    const dir = inside(join(to.dataDir, "pbc"), assertSafeId(tx, "entry"));
    mkdirSync(dir, { recursive: true });
    copyFileSync(inside(docs, `${id}__${file}`), inside(dir, safeFileName(file)));
  }
  const entries = new Set([...placed.values()].map((p) => p.tx));
  console.log(`${to.dataset}: ${placed.size} documents under ${entries.size} entries → ${join(to.dataDir, "pbc")}`);
}
