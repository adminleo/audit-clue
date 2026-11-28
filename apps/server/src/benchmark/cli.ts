/**
 * CLI runner for Benchmark 1 (seeded synthetic companies) and Benchmark 2 (Practice cache replay).
 *
 * Examples:
 *   bun run apps/server/src/benchmark/cli.ts
 *   bun run apps/server/src/benchmark/cli.ts --budget 25 --practice-data ./data/practice/raw --practice-cache ./cache/practice
 *   bun run apps/server/src/benchmark/cli.ts --investigator v1        (answer-key-v1 with the proof gate)
 */
import { DEFAULT_PROFILES, generateSyntheticCompany } from "./generator.ts";
import { evaluatePracticeReplay, evaluateSynthetic, PracticeCacheOracle } from "./oracle.ts";
import { loadFreeRecordsFromDir, loadVerifiedLabels } from "./practice.ts";
import { answerKeyV1Proven, answerKeyV1Strong } from "./investigator-v1.ts";
import { baselineV0Investigator, type Investigator } from "./runner.ts";
import type { PracticeReplayReport, SyntheticEvalReport } from "./types.ts";

function arg(name: string): string | null {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && idx + 1 < process.argv.length ? (process.argv[idx + 1] ?? null) : null;
}

const budget = Number(arg("--budget") ?? "25");
const practiceData = arg("--practice-data");
const practiceCache = arg("--practice-cache");
const labelsPath = arg("--labels");
const investigators: Record<string, Investigator> = {
  baseline: baselineV0Investigator,
  v1: answerKeyV1Proven,
  "v1-strong": answerKeyV1Strong,
};
const investigator = investigators[arg("--investigator") ?? "baseline"];
if (!investigator) throw new Error(`--investigator must be one of ${Object.keys(investigators).join(", ")}`);

const syntheticReports: SyntheticEvalReport[] = [];
for (const profile of DEFAULT_PROFILES) {
  const world = generateSyntheticCompany(profile);
  try {
    const res = await investigator.run(world.freeRecords, world.oracle, budget);
    syntheticReports.push(evaluateSynthetic(profile, world.answerKey, res, world.oracle));
  } finally {
    world.oracle.cleanup();
  }
}

let practiceReport: PracticeReplayReport | null = null;
if (practiceData && practiceCache) {
  const free = loadFreeRecordsFromDir(practiceData);
  const oracle = new PracticeCacheOracle(practiceCache);
  const labels = labelsPath ? loadVerifiedLabels(labelsPath) : null;
  const res = await investigator.run(free, oracle, budget);
  practiceReport = evaluatePracticeReplay(res, oracle, labels);
}

console.log(JSON.stringify({ synthetic: syntheticReports, practice: practiceReport }, null, 2));
