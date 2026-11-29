import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import type { Db } from "../db.ts";
import { ingest } from "./index.ts";

test("a records zip that cannot be unpacked leaves no records folder behind", async () => {
  const root = mkdtempSync(join(tmpdir(), "ingest-"));
  const cfg = loadConfig("local-broken", {}, root);
  const raw = join(cfg.dataDir, "raw");
  mkdirSync(raw, { recursive: true });
  writeFileSync(join(raw, "ledger.csv.gz"), Bun.gzipSync(new TextEncoder().encode("Entry number\n")));
  writeFileSync(join(raw, "records.zip"), "not a zip");
  const db = { hasTable: async () => false } as unknown as Db;
  await expect(ingest(cfg, db, { force: true })).rejects.toThrow("could not unpack");
  expect(existsSync(join(cfg.dataDir, "records"))).toBe(false);
});
