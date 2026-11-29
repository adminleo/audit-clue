import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { readUpload, saveUpload, uploadDataset } from "./upload.ts";

const HEADER =
  "Entry number,Line,Line ID,Parent line ID,Posting date,Source,Document number,Memo,Account,Debit,Credit,Preparer,Approver,Status,Company,Company code,Preparer ID,Approver ID";
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
const blob = (b: string | Uint8Array) => new Blob([typeof b === "string" ? b : new Uint8Array(b)]);
const form = (ledger: string | Uint8Array | null, records: string | Uint8Array | null) => {
  const f = new FormData();
  if (ledger !== null) f.set("ledger", blob(ledger), "ledger.csv");
  if (records !== null) f.set("records", blob(records), "records.zip");
  return f;
};

test("uploads go to local-<name> datasets only", () => {
  expect(uploadDataset("local-acme")).toBe("local-acme");
  for (const bad of ["final", "practice", "local-../x", "local-ACME", "acme"])
    expect(() => uploadDataset(bad)).toThrow("local-<name>");
});

test("a plain CSV ledger is gzipped; a gzipped one is kept as is", async () => {
  const plain = await readUpload(form(`${HEADER}\n`, ZIP));
  expect(new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(plain.ledger)))).toBe(`${HEADER}\n`);
  const gz = Bun.gzipSync(`${HEADER}\n`);
  expect((await readUpload(form(gz, ZIP))).ledger).toEqual(gz);
});

test("wrong files are refused before anything is written", async () => {
  await expect(readUpload(form(`${HEADER}\n`, null))).rejects.toThrow("send two files");
  await expect(readUpload(form(`${HEADER}\n`, "not a zip"))).rejects.toThrow("not a zip");
  await expect(readUpload(form("a,b,c\n1,2,3\n", ZIP))).rejects.toThrow("ledger header lacks: Entry number");
});

test("save replaces raw/ and drops the unpacked records so the next ingest reads the upload", () => {
  const root = mkdtempSync(join(tmpdir(), "upload-"));
  const cfg = loadConfig("local-acme", {}, root);
  mkdirSync(join(cfg.dataDir, "raw"), { recursive: true });
  mkdirSync(join(cfg.dataDir, "records"), { recursive: true });
  writeFileSync(join(cfg.dataDir, "raw", "stale.csv"), "old");
  saveUpload(cfg, { ledger: Bun.gzipSync("x"), records: ZIP });
  expect(existsSync(join(cfg.dataDir, "raw", "stale.csv"))).toBe(false);
  expect(existsSync(join(cfg.dataDir, "records"))).toBe(false);
  expect(readFileSync(join(cfg.dataDir, "raw", "records.zip"))).toEqual(Buffer.from(ZIP));
});
