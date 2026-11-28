/** bun run detect: runs the detectors on the free data and writes state/{dataset}/leads.json (stop the server first). */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { ingest } from "../ingest/index.ts";
import { runDetectors } from "./v0.ts";

const cfg = loadConfig(process.argv[2]);
const db = await openDb(cfg);
await ingest(cfg, db);
const leads = await runDetectors(cfg.dataset, db);
mkdirSync(cfg.stateDir, { recursive: true });
writeFileSync(join(cfg.stateDir, "leads.json"), JSON.stringify(leads, null, 2) + "\n");
console.log(
  `${leads.length} leads for ${new Set(leads.map((l) => l.person_id)).size} people → ${join(cfg.stateDir, "leads.json")}`,
);
for (const l of leads.slice(0, 10))
  console.log(`  ${l.suspicion_score.toFixed(2)}  ${l.pattern_id}  ${l.person_id}  ${l.signals[0]?.summary}`);
db.close();
