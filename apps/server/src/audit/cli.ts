/** `bun run verify-trail`: recompute the audit trail's hash chain and re-hash every downloaded document. */
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { trailPath, verifyTrail } from "./trail.ts";

const cfg = loadConfig(process.argv[2]);
const path = trailPath(cfg.logDir);
const { records, problems } = verifyTrail(path, [join(cfg.cacheDir, "docs")]);
console.log(`${path}: ${records} records`);
for (const p of problems) console.log(`  #${p.seq}: ${p.problem}`);
console.log(
  problems.length
    ? `${problems.length} problems — the trail or the files were changed`
    : "chain intact, every file matches its recorded SHA-256",
);
process.exit(problems.length ? 1 : 0);
