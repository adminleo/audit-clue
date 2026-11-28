/** Regression guard for answer-key-v1 on the seeded synthetic companies (no network, no live units). */
import { expect, test } from "bun:test";
import { DEFAULT_PROFILES, generateSyntheticCompany } from "./generator.ts";
import { answerKeyV1Proven, planRequests } from "./investigator-v1.ts";
import { evaluateSynthetic } from "./oracle.ts";

test("answer-key-v1 with the proof gate: most culprits, no innocent and no look-alike accused", async () => {
  for (const profile of DEFAULT_PROFILES) {
    const world = generateSyntheticCompany(profile);
    try {
      const res = await answerKeyV1Proven.run(world.freeRecords, world.oracle, 25);
      const r = evaluateSynthetic(profile, world.answerKey, res, world.oracle);
      expect(r.unitsUsed).toBeLessThanOrEqual(25);
      expect(r.falseAccusations).toBe(0);
      expect(r.decoyAccusations).toBe(0);
      expect(r.culpritsFound).toBeGreaterThanOrEqual(7);
      expect(r.soloCulpritsFound).toBe(r.soloCulpritsTotal);
      expect(r.entryPrecision).toBeGreaterThanOrEqual(0.9);
    } finally {
      world.oracle.cleanup();
    }
  }
}, 60_000);

test("the planner takes one entry per lead from each family before any second entry", () => {
  const lead = (id: string, score: number, txs: string[]) => ({
    leadId: id,
    personId: "p-1",
    patternId: "P3" as const,
    score,
    reason: id,
    candidateTxIds: txs,
  });
  const plan = planRequests([[lead("a", 0.9, ["A1", "A2"]), lead("b", 0.5, ["B1"])], [lead("c", 0.7, ["C1", "C2"])]]);
  expect(plan.map((p) => p.txId)).toEqual(["A1", "C1", "B1"]);
});
