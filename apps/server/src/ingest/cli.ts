/** `bun run ingest [--dataset practice|final]`: reload the free data into chDB (stop the server first). */
import { parseArgs } from "node:util";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { ingest } from "./index.ts";

const { values } = parseArgs({ options: { dataset: { type: "string" } } });
const cfg = loadConfig(values.dataset);
const db = await openDb(cfg);
const started = performance.now();
await ingest(cfg, db, { force: true });
const [counts] = await db.rows<{ lines: string; entries: string; persons: string }>(
  "SELECT count() AS lines, uniqExact(tx_id) AS entries, (SELECT count() FROM persons) AS persons FROM ledger",
);
console.log(
  `${cfg.dataset}: ${counts?.lines} ledger lines, ${counts?.entries} entries, ${counts?.persons} persons (${Math.round(performance.now() - started)} ms)`,
);
db.close();
