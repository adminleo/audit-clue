/**
 * Golden replay: our real Practice accusations (API said correct / wrong) through the proof check. Local only:
 * skipped unless state/practice/golden and the ingested ledger exist (the public repo carries neither).
 */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { goldenDir, replayGolden } from "./golden.ts";

const cfg = loadConfig("practice");
const available = existsSync(join(goldenDir(cfg), "accusations.json")) && existsSync(join(cfg.dataDir, "chdb"));

test.skipIf(!available)("no wrong accusation passes as proven; no correct one is insufficient", async () => {
  const db = await openDb(cfg);
  try {
    const rows = await replayGolden(cfg, db);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows.filter((x) => x.correct === false))
      expect([r.name, r.verdict.verdict]).not.toEqual([r.name, "proven"]);
    for (const r of rows.filter((x) => x.correct === true))
      expect([r.name, r.verdict.verdict]).not.toEqual([r.name, "insufficient"]);
  } finally {
    db.close();
  }
});
