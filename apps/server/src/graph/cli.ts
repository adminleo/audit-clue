/** `bun run --filter @audit-clue/server graph [--dataset practice|final]`: rebuild the free-data graph (stop the server first). */
import { parseArgs } from "node:util";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { buildFromFreeData } from "./store.ts";

const { values } = parseArgs({ options: { dataset: { type: "string" } } });
const cfg = loadConfig(values.dataset);
const db = await openDb(cfg);
const started = performance.now();
const built = await buildFromFreeData(db, cfg.dataset);
console.log(
  `${cfg.dataset}: graph ${built.nodes} nodes, ${built.edges} edges (${Math.round(performance.now() - started)} ms)`,
);
db.close();
