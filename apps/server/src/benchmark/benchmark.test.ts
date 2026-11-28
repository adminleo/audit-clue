import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildEvidence } from "../evidence/build.ts";
import { readBundle } from "../evidence/index.ts";
import { ALL_COMPONENTS_OFF, ALL_COMPONENTS_ON, createSwitchableInvestigator } from "./ablation.ts";
import { DEFAULT_PROFILES, generateSyntheticCompany, HARDENED_PROFILES } from "./generator.ts";
import { evaluatePracticeReplay, evaluateSynthetic, PracticeCacheOracle } from "./oracle.ts";
import { baselineV0Investigator, parsePolicyExpenseLimit } from "./runner.ts";
import type { InvestigatorResult, VerifiedLabels } from "./types.ts";

test("synthetic generator is deterministic and varies thresholds and fiscal year-ends across companies", () => {
  const a1 = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  const a2 = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  const b = generateSyntheticCompany(DEFAULT_PROFILES[1]!);
  const c = generateSyntheticCompany(DEFAULT_PROFILES[2]!);
  try {
    // Bit-for-bit identical ledger & ground truth for the same seed.
    expect(a1.freeRecords.ledger).toEqual(a2.freeRecords.ledger);
    expect(a1.answerKey).toEqual(a2.answerKey);

    // Distinct fiscal year-ends & dynamic POL-EXP thresholds propagated into policies.
    expect(a1.freeRecords.fiscalYearEnd).toBe("2025-12-31");
    expect(b.freeRecords.fiscalYearEnd).toBe("2025-06-30");
    expect(c.freeRecords.fiscalYearEnd).toBe("2026-03-31");
    expect(parsePolicyExpenseLimit(a1.freeRecords.policies)).toBe(500);
    expect(parsePolicyExpenseLimit(b.freeRecords.policies)).toBe(750);
    expect(parsePolicyExpenseLimit(c.freeRecords.policies)).toBe(350);

    // Every synthetic company plants solo schemes, colluding pairs, and all 4 required decoy types.
    for (const w of [a1, b, c]) {
      const solo = w.answerKey.schemes.filter((s) => s.kind === "solo");
      const collusion = w.answerKey.schemes.filter((s) => s.kind === "collusion");
      expect(solo.length).toBeGreaterThanOrEqual(5);
      expect(collusion.length).toBeGreaterThanOrEqual(2);
      expect(collusion.every((s) => s.culpritIds.length === 2)).toBe(true);

      const decoyKinds = new Set(w.answerKey.decoys.map((d) => d.kind));
      expect(decoyKinds.has("corrected_duplicate")).toBe(true);
      expect(decoyKinds.has("split_delivery")).toBe(true);
      expect(decoyKinds.has("shared_household")).toBe(true);
      expect(decoyKinds.has("valid_delegation")).toBe(true);
    }
  } finally {
    a1.oracle.cleanup();
    a2.oracle.cleanup();
    b.oracle.cleanup();
    c.oracle.cleanup();
  }
});

test("HiddenOracle seals supporting documents until requested and charges 1 simulated unit per entry", async () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    // Free records contain no hidden paths, no vault, and no answer key.
    expect("oracle" in world.freeRecords).toBe(false);
    expect("answerKey" in world.freeRecords).toBe(false);
    expect(world.oracle.unitsUsed()).toBe(0);
    expect(world.oracle.requestedTxIds()).toHaveLength(0);

    const sampleTx = world.answerKey.schemes[0]!.guiltyTxIds[0]!;
    const first = world.oracle.request(sampleTx, "inspect vendor setup");
    expect(first.cached).toBe(true);
    expect(first.unitCharged).toBe(true);
    expect(first.docs.length).toBeGreaterThan(3);
    expect(world.oracle.unitsUsed()).toBe(1);

    // Re-requesting the same entry is idempotent (0 extra units).
    const repeat = world.oracle.request(sampleTx, "repeat check");
    expect(repeat.cached).toBe(true);
    expect(repeat.unitCharged).toBe(false);
    expect(world.oracle.unitsUsed()).toBe(1);

    // Unknown entry consumes 0 units and reveals nothing.
    const miss = world.oracle.request("GJ-2099-9999999", "non-existent");
    expect(miss.cached).toBe(false);
    expect(miss.unitCharged).toBe(false);
    expect(miss.docs).toHaveLength(0);
    expect(world.oracle.unitsUsed()).toBe(1);

    // Revealed documents parse cleanly through the real evidence pipeline with 0 skipped files.
    const { docs, skipped } = await readBundle(first.docs, { doclingUrl: null, roots: [world.oracle.documentRoot] });
    expect(skipped).toHaveLength(0);
    const built = buildEvidence(docs, {
      dataset: "practice",
      directory: {
        persons: world.freeRecords.staff.map((p) => ({ person_id: p.personId, name: p.name, title: p.title })),
        suppliers: world.freeRecords.suppliers.map((s) => ({ supplier_id: s.supplierId, name: s.name })),
      },
    });
    expect(built.evidence.some((e) => e.stance === "supports")).toBe(true);
  } finally {
    world.oracle.cleanup();
  }
});

test("evaluator scores solo vs. collusion recall, decoy false positives, and baseline-v0 runs across profiles", async () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[1]!);
  try {
    // 1. Run baseline-v0 end-to-end strictly through (freeRecords, oracle).
    const baseRes = await baselineV0Investigator.run(world.freeRecords, world.oracle, 15);
    const baseReport = evaluateSynthetic(world.profile, world.answerKey, baseRes, world.oracle);
    expect(baseReport.totalCulprits).toBe(9);
    expect(baseReport.soloCulpritsTotal).toBe(5);
    expect(baseReport.collusionCulpritsTotal).toBe(4);
    expect(baseReport.unitsUsed).toBeLessThanOrEqual(15);
    expect(baseReport.decoyAccusations).toBe(0);

    // 2. Verify evaluator precision/recall & decoy accounting on a controlled submission.
    const soloScheme = world.answerKey.schemes.find((s) => s.kind === "solo")!;
    const collusionScheme = world.answerKey.schemes.find((s) => s.kind === "collusion")!;
    const decoyDeleg = world.answerKey.decoys.find((d) => d.kind === "valid_delegation")!;
    const mockRes: InvestigatorResult = {
      investigatorName: "controlled",
      proposedTxIds: [...soloScheme.guiltyTxIds.slice(0, 1), ...collusionScheme.guiltyTxIds.slice(0, 1)],
      accusations: [
        { personId: soloScheme.culpritIds[0]!, txIds: [soloScheme.guiltyTxIds[0]!], documentIds: [], reason: "solo" },
        {
          personId: collusionScheme.culpritIds[0]!,
          txIds: [collusionScheme.guiltyTxIds[0]!],
          documentIds: [],
          reason: "colluder A",
        },
        {
          personId: decoyDeleg.personIds[0]!,
          txIds: [decoyDeleg.txIds[0]!],
          documentIds: [],
          reason: "false decoy accusation",
        },
      ],
      evidence: [],
      edges: [],
      traces: [],
    };
    const evalMock = evaluateSynthetic(world.profile, world.answerKey, mockRes, world.oracle);
    expect(evalMock.culpritsFound).toBe(2);
    expect(evalMock.soloCulpritsFound).toBe(1);
    expect(evalMock.collusionCulpritsFound).toBe(1);
    expect(evalMock.falseAccusations).toBe(1);
    expect(evalMock.decoyAccusations).toBe(1);
    expect(evalMock.decoyAccusationsByKind.valid_delegation).toBe(1);
    expect(evalMock.culpritPrecision).toBeCloseTo(2 / 3, 2);
  } finally {
    world.oracle.cleanup();
  }
});

test("PracticeCacheOracle measures cache coverage & evidence/request and withholds precision/recall without verified labels", async () => {
  const dir = mkdtempSync(join(tmpdir(), "practice-cache-test-"));
  try {
    mkdirSync(join(dir, "tx"), { recursive: true });
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(
      join(dir, "tx", "GJ-2025-0000101.json"),
      JSON.stringify({
        documents: [
          {
            document_id: "doc-1",
            filename: "goods_receipt-101.html",
            content_type: "text/html",
          },
        ],
      }),
    );
    writeFileSync(
      join(dir, "docs", "doc-1__goods_receipt-101.html"),
      `<!doctype html><html><head><title>Goods receipt PO-100</title></head><body>
        <table><tr><th>Purchase order</th><td>PO-100</td></tr><tr><th>Supplier</th><td>Alpha Parts</td></tr>
        <tr><th>Accepted by</th><td>Morgan X. Bell (p-00901)</td></tr></table>
        <table><thead><tr><th>Stores log entry</th><th>Logged by</th></tr></thead>
        <tbody><tr><td>None recorded</td><td>-</td></tr></tbody></table></body></html>`,
    );

    const oracle = new PracticeCacheOracle(dir);
    expect(oracle.cachedTxCount()).toBe(1);
    const hit = oracle.request("GJ-2025-0000101", "test cached");
    const miss = oracle.request("GJ-2025-0000999", "test uncached");
    expect(hit.cached).toBe(true);
    expect(hit.unitCharged).toBe(true);
    expect(miss.cached).toBe(false);
    expect(miss.unitCharged).toBe(false);

    const { docs } = await readBundle(hit.docs, { doclingUrl: null, roots: [oracle.documentRoot] });
    const built = buildEvidence(docs, {
      dataset: "practice",
      directory: { persons: [{ person_id: "p-00901", name: "Morgan X. Bell" }], suppliers: [] },
    });

    const result: InvestigatorResult = {
      investigatorName: "test-replay",
      proposedTxIds: ["GJ-2025-0000101", "GJ-2025-0000999"],
      accusations: [
        { personId: "p-00901", txIds: ["GJ-2025-0000101"], documentIds: ["doc-1"], reason: "empty stores" },
      ],
      evidence: built.evidence,
      edges: built.edges,
      traces: [
        {
          txId: "GJ-2025-0000101",
          cached: true,
          unitCharged: true,
          documentsRevealed: hit.docs.length,
          evidenceItems: built.evidence.length,
          supportingItems: built.evidence.filter((e) => e.stance === "supports").length,
          refutingItems: built.evidence.filter((e) => e.stance === "refutes").length,
          graphEdges: built.edges.length,
        },
        {
          txId: "GJ-2025-0000999",
          cached: false,
          unitCharged: false,
          documentsRevealed: 0,
          evidenceItems: 0,
          supportingItems: 0,
          refutingItems: 0,
          graphEdges: 0,
        },
      ],
    };

    // Without verified labels: cache coverage & evidence/request are reported; precision/recall MUST be null.
    const unverified = evaluatePracticeReplay(result, oracle, null);
    expect(unverified.proposedEntries).toBe(2);
    expect(unverified.cachedHits).toBe(1);
    expect(unverified.cacheCoverage).toBe(0.5);
    expect(unverified.evidencePerRequest).toBeGreaterThan(0);
    expect(unverified.verifiedLabelsProvided).toBe(false);
    expect(unverified.culpritPrecision).toBeNull();
    expect(unverified.culpritRecall).toBeNull();

    // With verified labels: precision & recall are computed accurately.
    const labels: VerifiedLabels = {
      source: "unit-test",
      culprits: [
        { personId: "p-00901", guiltyTxIds: ["GJ-2025-0000101"] },
        { personId: "p-00902", guiltyTxIds: ["GJ-2025-0000202"] },
      ],
    };
    const verified = evaluatePracticeReplay(result, oracle, labels);
    expect(verified.verifiedLabelsProvided).toBe(true);
    expect(verified.culpritPrecision).toBe(1);
    expect(verified.culpritRecall).toBe(0.5);
    expect(verified.entryPrecision).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PracticeCacheOracle keeps documents inside the cache document directory", () => {
  const root = mkdtempSync(join(tmpdir(), "practice-cache-boundary-"));
  try {
    const cache = join(root, "cache");
    const docs = join(cache, "docs");
    const other = join(root, "other-company");
    const tx = "GJ-2025-0000101";
    mkdirSync(join(cache, "tx"), { recursive: true });
    mkdirSync(docs);
    mkdirSync(other);
    writeFileSync(join(other, "receipt.csv"), "foreign company");
    symlinkSync(other, join(docs, "wrong-company"), process.platform === "win32" ? "junction" : "dir");
    writeFileSync(join(docs, "cached__receipt.csv"), "own company");
    writeFileSync(
      join(cache, "tx", tx + ".json"),
      JSON.stringify({
        documents: [
          { document_id: "wrong-company", filename: "receipt.csv" },
          { document_id: "cached", filename: "receipt.csv" },
        ],
      }),
    );
    const result = new PracticeCacheOracle(cache).request(tx, "verify document scope");
    expect(result.docs.map((doc) => doc.document_id)).toEqual(["cached"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("switchable 5-component stack improves synthetic culprit recall dramatically over all-off baseline with zero decoy false positives", async () => {
  const wOff = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  const wOn = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    const offRes = await createSwitchableInvestigator("off", ALL_COMPONENTS_OFF).run(wOff.freeRecords, wOff.oracle, 20);
    const offEval = evaluateSynthetic(wOff.profile, wOff.answerKey, offRes, wOff.oracle);

    const onRes = await createSwitchableInvestigator("on", ALL_COMPONENTS_ON).run(wOn.freeRecords, wOn.oracle, 20);
    const onEval = evaluateSynthetic(wOn.profile, wOn.answerKey, onRes, wOn.oracle);

    expect(onEval.culpritsFound).toBeGreaterThan(offEval.culpritsFound);
    expect(onEval.culpritsFound).toBe(9);
    expect(onEval.collusionCulpritsFound).toBe(4);
    expect(onEval.falseAccusations).toBe(0);
    expect(onEval.decoyAccusations).toBe(0);
  } finally {
    wOff.oracle.cleanup();
    wOn.oracle.cleanup();
  }
}, 15_000);

test("switchable 5-component stack stays 100% accurate on hardened reworded-memo companies (11/11, 0 false accusations)", async () => {
  const world = generateSyntheticCompany(HARDENED_PROFILES[0]!);
  try {
    const res = await createSwitchableInvestigator("all-5-hardened", ALL_COMPONENTS_ON).run(
      world.freeRecords,
      world.oracle,
      25,
    );
    const ev = evaluateSynthetic(world.profile, world.answerKey, res, world.oracle);
    expect(ev.culpritsFound).toBe(11);
    expect(ev.falseAccusations).toBe(0);
    expect(ev.decoyAccusations).toBe(0);
    expect(ev.culpritPrecision).toBe(1);
    expect(ev.entryPrecision).toBe(1);
  } finally {
    world.oracle.cleanup();
  }
}, 15_000);
