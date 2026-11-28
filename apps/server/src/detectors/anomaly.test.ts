import { expect, test } from "bun:test";
import { DEFAULT_PROFILES, generateSyntheticCompany } from "../benchmark/generator.ts";
import { ANOMALY_FEATURE_NAMES, benjaminiHochberg, conformalPValue, runPeerAnomalyDetection } from "./anomaly.ts";

test("peer-conditioned anomaly detection extracts ~30 features per person/supplier/customer, calibrates on held-out peers, and gates off-hours on timestamps", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    expect(ANOMALY_FEATURE_NAMES.length).toBeGreaterThanOrEqual(30);

    // Date-only ledger: weekend analysis enabled, off-hours disabled.
    const dateOnly = runPeerAnomalyDetection(world.freeRecords, { seed: 7 });
    expect(dateOnly.hasTimestamps).toBe(false);
    expect(dateOnly.weekendAnalysisEnabled).toBe(true);
    expect(dateOnly.offHoursAnalysisEnabled).toBe(false);
    expect(dateOnly.activeFeatureCount).toBe(ANOMALY_FEATURE_NAMES.length - 1);

    // Covers all 3 entity types (person, supplier, customer) with held-out calibrationSize > 0.
    const types = new Set(dateOnly.rows.map((r) => r.entityType));
    expect(types).toEqual(new Set(["person", "supplier", "customer"]));
    for (const r of dateOnly.rows) {
      expect(r.calibrationSize).toBeGreaterThanOrEqual(2);
      expect(r.iforestP).toBeGreaterThan(0);
      expect(r.iforestP).toBeLessThanOrEqual(1);
      expect(r.mahalanobisP).toBeGreaterThan(0);
      expect(r.mahalanobisP).toBeLessThanOrEqual(1);
      expect(r.ensembleP).toBeGreaterThan(0);
      expect(r.ensembleP).toBeLessThanOrEqual(1);
      expect(r.ensembleBhQ).toBeGreaterThanOrEqual(r.ensembleP - 1e-4);
      expect(r.ensembleBhQ).toBeLessThanOrEqual(1);
      expect(r.topDrivers.length).toBe(3);
    }

    // Timestamped ledger enables off-hours analysis automatically.
    const withTs = structuredClone(world.freeRecords);
    withTs.ledger[0]!.postingDate = `${withTs.ledger[0]!.postingDate} 23:15`;
    const tsReport = runPeerAnomalyDetection(withTs, { seed: 7 });
    expect(tsReport.hasTimestamps).toBe(true);
    expect(tsReport.offHoursAnalysisEnabled).toBe(true);
    expect(tsReport.activeFeatureCount).toBe(ANOMALY_FEATURE_NAMES.length);
  } finally {
    world.oracle.cleanup();
  }
});

test("conformal p-value and Benjamini-Hochberg adjustment are mathematically monotone and exact", () => {
  expect(conformalPValue(10, [1, 2, 3, 4])).toBeCloseTo(1 / 5, 6);
  expect(conformalPValue(0, [1, 2, 3, 4])).toBeCloseTo(5 / 5, 6);
  const bh = benjaminiHochberg([0.005, 0.02, 0.4, 0.8]);
  expect(bh[0]).toBeCloseTo(0.02, 6);
  expect(bh[1]).toBeCloseTo(0.04, 6);
  expect(bh[2]).toBeCloseTo(0.5333, 3);
  expect(bh[3]).toBeCloseTo(0.8, 6);
});
