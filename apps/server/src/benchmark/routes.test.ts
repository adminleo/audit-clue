import { expect, test } from "bun:test";
import { SyntheticDataset, SyntheticEvaluation } from "@audit-clue/contracts";
import { DEFAULT_PROFILES, generateSyntheticCompany } from "./generator.ts";
import { scoreCompany, syntheticBenchmarkRoutes } from "./routes.ts";
import type { InvestigatorResult } from "./types.ts";

const getReport = (id: string) =>
  syntheticBenchmarkRoutes["/api/benchmarks/synthetic/:id"].GET(
    Object.assign(new Request("http://localhost/"), { params: { id } }),
  );

test("catalog and report use canonical seeds and include the entire synthetic staff directory", async () => {
  const list = SyntheticDataset.array().parse(await syntheticBenchmarkRoutes["/api/benchmarks/synthetic"].GET().json());
  expect(list.map((d) => d.id)).toEqual(["hr10", "ba20", "mt30", "cd40", "fs50", "ac60"]);
  expect((await getReport("unlisted")).status).toBe(404);
  const report = SyntheticEvaluation.parse(await (await getReport("hr10")).json());
  expect(report.dataset).toEqual(list[0]!);
  expect(report.people.length).toBe(report.staff_count);
  const planted = report.people.filter((p) => p.planted);
  const found = report.people.filter((p) => p.proven);
  expect(report.metrics.planted).toBe(planted.length);
  expect(report.metrics.proven).toBe(found.length);
  expect(report.metrics.detected).toBe(report.people.filter((p) => p.detected).length);
  expect(report.metrics.detected_planted).toBe(planted.filter((p) => p.detected).length);
  expect(report.metrics.missed).toBe(planted.length - found.length);
  expect(found.length).toBeGreaterThan(0);
  expect(found.every((p) => p.detected && p.document_ids.length && p.cited_entries.length && p.tags.length)).toBe(true);
  expect(report.metrics.simulated_units).toBeLessThanOrEqual(report.budget);
});

test("a lead or a proposal citing an unrelated entry does not count as proven", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    const culprit = world.answerKey.schemes[0]!.culpritIds[0]!;
    const innocent = world.freeRecords.staff.find((p) =>
      world.answerKey.schemes.every((s) => !s.culpritIds.includes(p.personId)),
    )!.personId;
    const result: InvestigatorResult = {
      investigatorName: "test",
      proposedTxIds: [],
      personLeads: [{ personId: culprit, reason: "A lead without a matching citation" }],
      accusations: [],
      evidence: [],
      edges: [],
      traces: [],
    };
    expect(scoreCompany(world, result).metrics.precision).toBeNull();
    result.accusations = [culprit, innocent].map((personId) => ({
      personId,
      reason: "Test",
      txIds: ["unrelated-entry"],
      documentIds: [],
    }));
    const report = scoreCompany(world, result);
    expect(report.metrics.false_positives).toBe(2);
    expect(report.metrics.detected_planted).toBe(1);
    expect(report.metrics.proven).toBe(0);
    expect(report.metrics.precision).toBe(0);
    expect(report.people.find((p) => p.person_id === culprit)).toMatchObject({
      planted: true,
      detected: true,
      proven: false,
      false_positive: true,
    });
  } finally {
    world.oracle.cleanup();
  }
});
