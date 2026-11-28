/** `bun run proof:golden`: our real Practice accusations through the proof check (see golden.ts). No units. */
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { goldenDir, replayGolden } from "./golden.ts";

const cfg = loadConfig();
const db = await openDb(cfg);
try {
  const rows = await replayGolden(cfg, db);
  if (!rows.length) console.log(`no golden set in ${goldenDir(cfg)} (accusations.json + docs/)`);
  for (const r of rows) {
    const api = r.correct === null ? "open" : r.correct ? "correct" : "wrong";
    console.log(`${api.padEnd(7)} ${r.verdict.verdict.padEnd(12)} ${r.name}`);
    for (const c of r.verdict.checks) console.log(`          ${c.ok ? "✓" : "✗"} ${c.id}: ${c.detail.slice(0, 160)}`);
    for (const m of r.verdict.missing) console.log(`          → ${m}`);
  }
  const wrongProven = rows.filter((r) => r.correct === false && r.verdict.verdict === "proven").length;
  const rightMissed = rows.filter((r) => r.correct === true && r.verdict.verdict === "insufficient").length;
  if (rows.length)
    console.log(
      `\n${rows.length} accusations · wrong but proven: ${wrongProven} · correct but insufficient: ${rightMissed}`,
    );
} finally {
  db.close();
}
