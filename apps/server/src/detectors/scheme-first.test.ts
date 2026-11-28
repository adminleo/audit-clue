/** Scheme-first leads: off-ledger schemes sit on the supplier / employee record, processors are never suspects. */
import { expect, test } from "bun:test";
import { generateSyntheticCompany, HARDENED_PROFILES } from "../benchmark/generator.ts";
import { detectPipelineProven, pipelineFamilies } from "../benchmark/investigator-v1.ts";
import { evaluateSynthetic } from "../benchmark/oracle.ts";
import { mergeLeads } from "./run.ts";
import { SCHEME_FIRST_DETECTORS, type SchemeFinding } from "./scheme-first.ts";
import { findingsToLeads, runDetectorsV1OnFree } from "./v1.ts";

const trapped = HARDENED_PROFILES.filter((p) => p.processorTrap);

test("supplier and payroll schemes become leads on the object; ledger actors are processors or could-have-acted", () => {
  for (const profile of trapped) {
    const world = generateSyntheticCompany(profile);
    try {
      const results = runDetectorsV1OnFree(world.freeRecords);
      const scheme = results.filter((r) => SCHEME_FIRST_DETECTORS.includes(r.detectorId));
      const findings = scheme.flatMap((r) => r.findings) as SchemeFinding[];
      expect(findings.length).toBeGreaterThan(0);
      for (const f of findings) {
        expect(f.personId).toBe("");
        expect(["supplier", "employee_record"]).toContain(f.subject!.kind);
        for (const n of f.neighbours ?? []) expect(["processor", "could have acted"]).toContain(n.relation);
      }
      // The ghost hire is found on the employee record, whatever order the staff directory is in.
      const ghost = world.answerKey.schemes.find((s) => s.schemeId === "solo_p5_ghost")!;
      const onGhost = findings.filter((f) => ghost.guiltyTxIds.includes(f.txId));
      expect(onGhost.length).toBeGreaterThan(0);
      expect(onGhost.every((f) => f.subject?.kind === "employee_record")).toBe(true);

      const leads = mergeLeads(findingsToLeads("practice", scheme));
      expect(leads.every((l) => l.person_id === "" && l.subject !== null)).toBe(true);
    } finally {
      world.oracle.cleanup();
    }
  }
});

test("on the processor-trap companies no pipeline lead names an innocent on a scheme's entries", async () => {
  for (const profile of trapped) {
    const world = generateSyntheticCompany(profile);
    try {
      const culprits = new Set(world.answerKey.schemes.flatMap((s) => s.culpritIds));
      const guilty = new Set(world.answerKey.schemes.flatMap((s) => s.guiltyTxIds));
      const innocent = pipelineFamilies(world.freeRecords)
        .families.flat()
        .filter((l) => l.personId && !culprits.has(l.personId) && l.candidateTxIds.some((t) => guilty.has(t)));
      expect(innocent).toEqual([]);
      // The culprits still come from the documents: no innocent and no look-alike is accused.
      const r = evaluateSynthetic(
        profile,
        world.answerKey,
        await detectPipelineProven.run(world.freeRecords, world.oracle, 25),
        world.oracle,
      );
      expect(r.falseAccusations).toBe(0);
      expect(r.decoyAccusations).toBe(0);
      expect(r.culpritsFound).toBeGreaterThanOrEqual(9);
    } finally {
      world.oracle.cleanup();
    }
  }
}, 120_000);
