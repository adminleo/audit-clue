/**
 * `bun run e2e [--dataset <name>] [--requests N]`: the whole pipeline in one go, step by step, stopping at the
 * first failure. ingest → detect → (local datasets only) request the top leads' documents → free-data graph →
 * read evidence into it → golden replay (if a golden set exists) → audit trail check. Stop the dev server first (chDB lock).
 *
 * Never spends units: on `practice` / `final` it only reads documents already received. Requests are made only
 * for `local-<name>` datasets, whose documents come from `data/<dataset>/pbc/` and never touch the API.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { verifyTrail, trailPath } from "../audit/trail.ts";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { runDetectors } from "../detectors/v0.ts";
import { goldenDir, replayGolden } from "../evidence/golden.ts";
import { readReceived } from "../evidence/index.ts";
import { buildFromFreeData } from "../graph/store.ts";
import { ingest } from "../ingest/index.ts";
import { PbcClient } from "../pbc/client.ts";

const { values } = parseArgs({ options: { dataset: { type: "string" }, requests: { type: "string" } } });
const cfg = loadConfig(values.dataset);
const maxRequests = Number(values.requests ?? 5);
const db = await openDb(cfg);
const client = new PbcClient(cfg);

async function step<T>(name: string, run: () => Promise<T>, show: (r: T) => string): Promise<T> {
  const started = performance.now();
  try {
    const r = await run();
    console.log(`✓ ${name.padEnd(9)} ${show(r)} (${Math.round(performance.now() - started)} ms)`);
    return r;
  } catch (err) {
    console.log(`✗ ${name.padEnd(9)} ${(err as Error).message}`);
    db.close();
    process.exit(1);
  }
}

console.log(`${cfg.dataset}${cfg.local ? " (local files, nothing sent)" : cfg.dryRun ? " (dry run)" : ""}`);

await step(
  "ingest",
  async () => {
    await ingest(cfg, db, { force: true });
    const [c] = await db.rows<{ lines: string; entries: string }>(
      "SELECT count() AS lines, uniqExact(tx_id) AS entries FROM ledger",
    );
    return c;
  },
  (c) => `${c?.lines} ledger lines, ${c?.entries} entries`,
);

const leads = await step(
  "detect",
  async () => {
    const found = await runDetectors(cfg.dataset, db);
    mkdirSync(cfg.stateDir, { recursive: true });
    writeFileSync(join(cfg.stateDir, "leads.json"), JSON.stringify(found, null, 2) + "\n");
    return found;
  },
  (l) => `${l.length} leads for ${new Set(l.map((x) => x.person_id)).size} people → state/${cfg.dataset}/leads.json`,
);

if (cfg.local) {
  await step(
    "request",
    async () => {
      const top = leads.slice(0, maxRequests).flatMap((l) => (l.candidate_tx[0] ? [l.candidate_tx[0]] : []));
      const entries = [];
      for (const c of top) entries.push(await client.request([c.tx_id], `e2e: ${c.reason}`));
      return entries;
    },
    (e) =>
      `${e.length} requests: ${e.filter((x) => x.mode === "live" || x.mode === "cache_hit").length} answered, ` +
      `${e.reduce((n, x) => n + x.document_ids.length, 0)} documents`,
  );
} else {
  console.log(`  request   skipped: ${cfg.dataset} spends real units, request in the workbench`);
}

await step(
  "graph",
  () => buildFromFreeData(db, cfg.dataset),
  (g) => `${g.nodes} nodes, ${g.edges} edges`,
);

await step(
  "evidence",
  () => readReceived(cfg, db, client, { download: cfg.local }),
  (r) => `${r.evidence.length} evidence items, ${r.edges.length} edges, ${r.skipped.length} files skipped`,
);

await step(
  "golden",
  () => replayGolden(cfg, db),
  (rows) => {
    if (!rows.length) return `no golden set in ${goldenDir(cfg)}`;
    const wrong = rows.filter((r) => r.correct === false && r.verdict.verdict === "proven").length;
    const missed = rows.filter((r) => r.correct === true && r.verdict.verdict === "insufficient").length;
    if (wrong) throw new Error(`${wrong} wrong accusations would pass the proof check`);
    return `${rows.length} accusations, wrong but proven 0, correct but insufficient ${missed}`;
  },
);

await step(
  "trail",
  async () => {
    const res = verifyTrail(trailPath(cfg.logDir), [join(cfg.cacheDir, "docs")]);
    if (res.problems.length) throw new Error(`${res.problems.length} problems in the audit trail`);
    return res;
  },
  (r) => `${r.records} records, chain intact`,
);

db.close();
console.log(`done. Start the app (bun run dev) with AUDIT_CLUE_DATASET=${cfg.dataset} to review the cases.`);
