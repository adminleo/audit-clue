import { constants, copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { Dataset, TxId } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import { PbcClient } from "../pbc/client.ts";
import { indexExpense } from "./expense.ts";
import { assertSafeId, inside } from "../safe-path.ts";

const Receipt = z.object({
  dataset: Dataset,
  dataset_version: z.string(),
  request_id: z.string(),
  resolved_scope: z.object({ transaction_ids: z.array(TxId) }),
  documents: z.array(
    z.object({
      document_id: z.string().regex(/^[\w-]+$/),
      filename: z
        .string()
        .min(1)
        .refine((s) => !/[\\/:\p{Cc}]/u.test(s) && s !== "." && s !== ".."),
      download_path: z.string(),
      content_type: z.string(),
      sha256: z.string().nullable().optional(),
    }),
  ),
});

/** Import a team's previously granted singleton responses, retaining the original document IDs. */
export async function importCache(source: string, pbc: PbcClient, onlyTx?: string) {
  const sourceTx = join(source, "tx");
  const ids = onlyTx
    ? [TxId.parse(onlyTx)]
    : readdirSync(sourceTx)
        .filter((f) => f.endsWith(".json"))
        .map((f) => TxId.parse(f.slice(0, -5)));
  let copies = 0;
  const versions = new Set(
    pbc
      .cachedResponses()
      .map((r) => (r as { dataset_version?: string }).dataset_version)
      .filter(Boolean),
  );
  for (const tx of ids) {
    // The source cache is read only inside its tx/ and docs/ folders (path guard, #24).
    const raw = JSON.parse(readFileSync(inside(sourceTx, `${tx}.json`), "utf8"));
    const receipt = Receipt.parse(raw);
    if (
      receipt.dataset !== pbc.cfg.dataset ||
      receipt.resolved_scope.transaction_ids.length !== 1 ||
      receipt.resolved_scope.transaction_ids[0] !== tx
    )
      throw new Error(`Unexpected dataset or transaction scope for ${tx}`);
    versions.add(receipt.dataset_version);
    if (versions.size > 1) throw new Error("The source cache and local cache contain different dataset versions.");
    const existing = pbc.cached(tx);
    if (existing && existing.request_id !== receipt.request_id)
      throw new Error(`A different request is already cached for ${tx}`);
    for (const doc of receipt.documents) {
      if (doc.download_path !== `/api/${pbc.cfg.dataset}/documents/${doc.document_id}`)
        throw new Error("Invalid document grant path");
      const origin = inside(join(source, "docs"), `${assertSafeId(doc.document_id, "document id")}__${doc.filename}`);
      if (!existsSync(origin)) continue;
      const target = pbc.localPath(doc);
      const data = readFileSync(origin);
      if (doc.sha256 && createHash("sha256").update(data).digest("hex") !== doc.sha256.toLowerCase())
        throw new Error(`Bad checksum for ${doc.document_id}`);
      if (existsSync(target)) {
        if (!readFileSync(target).equals(data)) throw new Error(`Cached bytes differ for ${doc.document_id}`);
      } else {
        copyFileSync(origin, target, constants.COPYFILE_EXCL);
        copies++;
      }
    }
    if (!existing)
      writeFileSync(join(pbc.pbcDir, tx + ".json"), JSON.stringify({ ...raw, _requested_ids: [tx] }), { flag: "wx" });
    await indexExpense(pbc, tx);
  }
  return { transactions: ids.length, documents_copied: copies };
}

if (import.meta.main) {
  const [source, tx] = process.argv.slice(2);
  if (!source)
    throw new Error("Usage: bun apps/server/src/review/import.ts <local cache with tx/ and docs/> [Entry number]");
  console.log(await importCache(resolve(source), new PbcClient(loadConfig()), tx));
}
