import { expect, spyOn, test } from "bun:test";
import { SyntheticDataset, SyntheticEvaluation } from "@audit-clue/contracts";
import { workbenchRoutes } from "../workbench/routes.ts";
import { DEFAULT_PROFILES, generateSyntheticCompany } from "./generator.ts";
import { rehearsalRuns } from "../eval/rehearsal.ts";
import { createSyntheticRuns, scoreCompany, syntheticBenchmarkRoutes, syntheticRuns } from "./routes.ts";
import type { InvestigatorResult } from "./types.ts";

const getReport = (id: string, method: "GET" | "POST" = "GET") =>
  syntheticBenchmarkRoutes["/api/benchmarks/synthetic/:id"][method](
    Object.assign(new Request("http://localhost/", { method }), { params: { id } }),
  );

test("catalog and report use canonical seeds and include the entire synthetic staff directory", async () => {
  const list = SyntheticDataset.array().parse(await syntheticBenchmarkRoutes["/api/benchmarks/synthetic"].GET().json());
  expect(list.map((d) => d.id)).toEqual(["hr10", "ba20", "mt30", "cd40", "fs50", "ac60"]);
  expect((await getReport("unlisted")).status).toBe(404);
  expect((await getReport("unlisted", "POST")).status).toBe(404);
  // Holdouts are scored for Admin → Evaluation only, never opened as a company.
  expect((await getReport("kp71")).status).toBe(404);
  const report = SyntheticEvaluation.parse(await (await getReport("hr10")).json());
  expect(report.evaluated_at).toBeDefined();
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
  const rescored = SyntheticEvaluation.parse(await (await getReport("hr10", "POST")).json());
  expect(Date.parse(rescored.evaluated_at!)).toBeGreaterThan(Date.parse(report.evaluated_at!));
  expect(rescored.dataset).toEqual(report.dataset);
  expect(rescored.metrics).toEqual(report.metrics);
  const cached = SyntheticEvaluation.parse(await (await getReport("hr10")).json());
  expect(cached.evaluated_at).toBe(rescored.evaluated_at);
});

test("overlapping company and bulk reruns share work, and cached reads retain a successful report after failure", async () => {
  const template = SyntheticEvaluation.parse(await (await getReport("hr10")).json());
  const first = DEFAULT_PROFILES[0]!;
  let attempts = 0;
  let active = 0;
  let peak = 0;
  let fail = false;
  const runs = createSyntheticRuns(async (profile) => {
    attempts++;
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    if (fail && profile === first) throw new Error("test evaluator failed");
    return {
      ...template,
      dataset: { ...template.dataset, id: profile.companyCode.toLowerCase() },
      evaluated_at: new Date(attempts * 1000).toISOString(),
    };
  });
  expect(runs.summaries()).toEqual([]);
  const selected = runs.report(first, true);
  const batch = runs.rescoreAll();
  expect(runs.rescoreAll()).toBe(batch);
  expect(runs.report(first, true)).toBe(selected);
  const summaries = await batch;
  // The six published companies, then the three never-tuned holdouts.
  expect(summaries.map((item) => item.dataset.id)).toEqual([
    "hr10",
    "ba20",
    "mt30",
    "cd40",
    "fs50",
    "ac60",
    "kp71",
    "lv72",
    "og73",
  ]);
  expect(Object.keys(summaries[0]!).sort()).toEqual(["dataset", "evaluated_at", "metrics"]);
  expect(attempts).toBe(9);
  expect(peak).toBe(1);

  fail = true;
  const error = await runs.rescoreAll().catch((err: Error) => err.message);
  expect(error).toBe("test evaluator failed");
  expect(attempts).toBe(18);
  expect(await runs.report(first)).toBe(await selected);
  fail = false;
  const retry = await runs.report(first, true);
  expect(retry.evaluated_at).not.toBe((await selected).evaluated_at);
  expect(attempts).toBe(19);
});

test("only an authorized Admin rescan starts the suite, even when the Practice source is unavailable", async () => {
  let isAdmin = true;
  const routes = workbenchRoutes(
    () => Promise.reject(new Error("Practice unavailable")),
    (_request, role) => {
      expect(role).toBe("admin");
      if (!isAdmin) throw new Error("Admin required");
      return { user_id: "u-test", name: "Test Administrator" };
    },
  );
  const access = (query: string) =>
    routes["/api/admin/evaluation"](
      Object.assign(new Request(`http://localhost/api/admin/evaluation${query}`), { params: {} }),
    ).catch((error: Error) => error.message);
  const rescore = spyOn(syntheticRuns, "rescoreAll").mockResolvedValue([]);
  const rehearse = spyOn(rehearsalRuns, "rerun").mockResolvedValue(null as never);
  try {
    expect(await access("?fresh=1")).toBe("Practice unavailable");
    expect(rescore).toHaveBeenCalledTimes(0);
    expect(rehearse).toHaveBeenCalledTimes(0);
    isAdmin = false;
    expect(await access("?fresh=1&rescan=1")).toBe("Admin required");
    expect(rescore).toHaveBeenCalledTimes(0);
    expect(rehearse).toHaveBeenCalledTimes(0);
    isAdmin = true;
    expect(await access("?fresh=1&rescan=1")).toBe("Practice unavailable");
    expect(rescore).toHaveBeenCalledTimes(1);
    expect(rehearse).toHaveBeenCalledTimes(1);
  } finally {
    rescore.mockRestore();
    rehearse.mockRestore();
  }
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
