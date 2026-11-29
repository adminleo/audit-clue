/**
 * A dataset uploaded from the web app (`POST /api/datasets/:name/upload`): the same two files the challenge hands out,
 * the ledger (CSV, plain or gzip) and the records zip, saved as data/<dataset>/raw/ so the normal ingest takes them
 * from there. Only `local-<name>` datasets: an upload never replaces the Practice or Final data.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { LocalDataset } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import { inside } from "../safe-path.ts";

export class UploadError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const isGzip = (b: Uint8Array) => b[0] === 0x1f && b[1] === 0x8b;
const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
/** The ledger's header must carry the columns ingest reads; a wrong file fails here, not halfway through a load. */
const LEDGER_COLUMNS = ["Entry number", "Line", "Posting date", "Account", "Debit", "Credit", "Preparer", "Approver"];

/** The dataset name a client may upload to, or a 400. */
export function uploadDataset(name: string): string {
  const parsed = LocalDataset.safeParse(name);
  if (!parsed.success) throw new UploadError(400, "uploads go to a dataset named local-<name> (a-z, 0-9, dashes)");
  return parsed.data;
}

/** Reads `ledger` and `records` from the form and checks both before anything is written. */
export async function readUpload(form: {
  get(name: string): unknown;
}): Promise<{ ledger: Uint8Array; records: Uint8Array }> {
  const ledgerFile = form.get("ledger");
  const recordsFile = form.get("records");
  if (!(ledgerFile instanceof Blob) || !(recordsFile instanceof Blob))
    throw new UploadError(400, "send two files: ledger (CSV or CSV.gz) and records (zip)");
  let ledger = new Uint8Array(await ledgerFile.arrayBuffer());
  const records = new Uint8Array(await recordsFile.arrayBuffer());
  if (!isZip(records)) throw new UploadError(400, "records is not a zip file");
  if (!isGzip(ledger)) ledger = Bun.gzipSync(ledger);
  let header: string;
  try {
    header = new TextDecoder().decode(Bun.gunzipSync(ledger).subarray(0, 4096)).split(/\r?\n/)[0] ?? "";
  } catch {
    throw new UploadError(400, "ledger is not a readable gzip file");
  }
  const missing = LEDGER_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) throw new UploadError(400, `ledger header lacks: ${missing.join(", ")}`);
  return { ledger, records };
}

/**
 * Replaces data/<dataset>/raw with the upload and drops the unpacked records, so the next ingest
 * (forced by the caller) loads exactly these files. Written beside the target and renamed: a failed write leaves
 * the previous data in place.
 */
export function saveUpload(cfg: Config, files: { ledger: Uint8Array; records: Uint8Array }): void {
  // Every path is rebuilt from the checked dataset name and kept inside data/<local-name>/ (safe-path.ts).
  const dataDir = inside(dirname(cfg.dataDir), uploadDataset(cfg.dataset));
  const raw = inside(dataDir, "raw");
  const partial = inside(dataDir, "raw.upload");
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  writeFileSync(inside(partial, "ledger.csv.gz"), files.ledger);
  writeFileSync(inside(partial, "records.zip"), files.records);
  rmSync(raw, { recursive: true, force: true });
  renameSync(partial, raw);
  rmSync(inside(dataDir, "records"), { recursive: true, force: true });
}
