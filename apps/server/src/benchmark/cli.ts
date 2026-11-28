/**
 * CLI runner for Benchmark 1 (seeded synthetic companies) and Benchmark 2 (Practice cache replay),
 * with optional `--ablation` mode comparing independently switched components side by side.
 *
 * Examples:
 *   bun run apps/server/src/benchmark/cli.ts
 *   bun run apps/server/src/benchmark/cli.ts --budget 25 --practice-data ./data/practice/raw --practice-cache ./cache/practice
 *   bun run apps/server/src/benchmark/cli.ts --investigator v1        (answer-key-v1 with the proof gate)
 *   bun run apps/server/src/benchmark/cli.ts --investigator pipeline  (plans from `bun run detect`, stops at proven)
 *   bun run apps/server/src/benchmark/cli.ts --ablation --budget 25 --practice-data ./data/practice/raw --practice-cache ./cache/practice
 */
import { ALL_COMPONENTS_OFF, ALL_COMPONENTS_ON, createSwitchableInvestigator } from "./ablation.ts";
import { DEFAULT_PROFILES, generateSyntheticCompany } from "./generator.ts";
import { evaluatePracticeReplay, evaluateSynthetic, PracticeCacheOracle } from "./oracle.ts";
import { loadFreeRecordsFromDir, loadVerifiedLabels } from "./practice.ts";
import { answerKeyV1Proven, answerKeyV1Strong, detectPipelineProven } from "./investigator-v1.ts";
import { baselineV0Investigator, type Investigator } from "./runner.ts";
import type { PracticeReplayReport, SyntheticEvalReport } from "./types.ts";

function arg(name: string): string | null {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && idx + 1 < process.argv.length ? (process.argv[idx + 1] ?? null) : null;
}

const budget = Number(arg("--budget") ?? "25");
const ablationMode = process.argv.includes("--ablation");
const practiceData = arg("--practice-data");
const practiceCache = arg("--practice-cache");
const labelsPath = arg("--labels");
const byName: Record<string, Investigator> = {
  baseline: baselineV0Investigator,
  v1: answerKeyV1Proven,
  "v1-strong": answerKeyV1Strong,
  pipeline: detectPipelineProven,
};
const chosen = byName[arg("--investigator") ?? "baseline"];
if (!chosen) throw new Error(`--investigator must be one of ${Object.keys(byName).join(", ")}`);

const investigators: Investigator[] = ablationMode
  ? [
      createSwitchableInvestigator("baseline-v0 (all off)", ALL_COMPONENTS_OFF),
      createSwitchableInvestigator("+cross-doc invariants", { ...ALL_COMPONENTS_OFF, crossDocInvariants: true }),
      createSwitchableInvestigator("+deterministic v1 + invariants", {
        ...ALL_COMPONENTS_OFF,
        deterministicV1: true,
        crossDocInvariants: true,
      }),
      createSwitchableInvestigator("+peer anomaly + v1 + invariants", {
        ...ALL_COMPONENTS_OFF,
        deterministicV1: true,
        peerAnomaly: true,
        crossDocInvariants: true,
      }),
      createSwitchableInvestigator("all-5-components ON", ALL_COMPONENTS_ON),
    ]
  : [chosen];

const syntheticReports: SyntheticEvalReport[] = [];
for (const inv of investigators) {
  for (const profile of DEFAULT_PROFILES) {
    const world = generateSyntheticCompany(profile);
    try {
      const res = await inv.run(world.freeRecords, world.oracle, budget);
      syntheticReports.push(evaluateSynthetic(profile, world.answerKey, res, world.oracle));
    } finally {
      world.oracle.cleanup();
    }
  }
}

const practiceReports: PracticeReplayReport[] = [];
if (practiceData && practiceCache) {
  const free = loadFreeRecordsFromDir(practiceData);
  const labels = labelsPath ? loadVerifiedLabels(labelsPath) : null;
  for (const inv of investigators) {
    const oracle = new PracticeCacheOracle(practiceCache);
    const res = await inv.run(free, oracle, budget);
    practiceReports.push(evaluatePracticeReplay(res, oracle, labels));
  }
}

console.log(
  JSON.stringify(
    {
      synthetic: syntheticReports,
      practice: ablationMode ? practiceReports : (practiceReports[0] ?? null),
    },
    null,
    2,
  ),
);
