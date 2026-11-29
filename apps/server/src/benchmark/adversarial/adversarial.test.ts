import { expect, test } from "bun:test";
import { join } from "node:path";
import { prAuc, rocAuc, runScenarioFile } from "./cli.ts";

const DIR = import.meta.dir;

test("adversarial harness metrics: rocAuc and prAuc return 1.0 on perfect separation", () => {
  expect(rocAuc([1, 1, 0, 0], [0.9, 0.8, 0.2, 0.1])).toBe(1);
  expect(prAuc([1, 1, 0, 0], [0.9, 0.8, 0.2, 0.1])).toBe(1);
});

test("adversarial challenge & blind meta-holdout smoke (P4/P12, unavailable[], ERP/delegation/collusion)", async () => {
  const cases: Array<["challenges" | "meta-holdout", string]> = [
    ["challenges", "round-01-p4-p12.ts"],
    ["meta-holdout", "mh-03-unavailable-p3dup-p5term.ts"],
    ["meta-holdout", "mh-11-delegation-collusion-erp.ts"],
  ];
  for (const [suite, file] of cases) {
    const { row } = await runScenarioFile(join(DIR, suite, file), suite, { blind: suite === "meta-holdout" });
    expect(row.fp).toBe(0);
    expect(row.decoys).toBe(0);
    expect(row.found).toBe(row.culprits);
    expect(row.postROC).toBe(1);
    expect(row.postPR).toBe(1);
  }
});
