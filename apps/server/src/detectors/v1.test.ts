import { expect, test } from "bun:test";
import { DEFAULT_PROFILES, generateSyntheticCompany } from "../benchmark/generator.ts";
import type { SchemeFinding } from "./scheme-first.ts";
import { DETECTOR_V1_IDS, findingsToLeads, runDetectorsV1OnFree } from "./v1.ts";

test("v1 detectors cover planted synthetic schemes, return person/entry/reason/settling doc, and toggle independently", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    const all = runDetectorsV1OnFree(world.freeRecords);
    expect(all.map((r) => r.detectorId)).toEqual([...DETECTOR_V1_IDS]);

    const byId = new Map(all.map((r) => [r.detectorId, r]));
    // Core detectors available and firing on the planted schemes.
    expect(byId.get("ghost_payroll")?.available).toBe(true);
    expect(byId.get("ghost_payroll")?.findings.length).toBeGreaterThanOrEqual(1);
    expect(byId.get("duplicate_ap_altered")?.available).toBe(true);
    expect(byId.get("duplicate_ap_altered")?.findings.length).toBeGreaterThanOrEqual(1);
    expect(byId.get("manual_wires")?.available).toBe(true);
    expect(byId.get("manual_wires")?.findings.length).toBeGreaterThanOrEqual(1);
    expect(byId.get("goods_3way_bypass_fast_pay")?.available).toBe(true);
    expect(byId.get("goods_3way_bypass_fast_pay")?.findings.length).toBeGreaterThanOrEqual(1);
    expect(byId.get("revenue_cutoff_cn")?.available).toBe(true);
    expect(byId.get("revenue_cutoff_cn")?.findings.length).toBeGreaterThanOrEqual(1);

    // Every finding returns person, entry, reason, and settling document, and converts to valid Leads.
    for (const r of all) {
      for (const f of r.findings) {
        // Scheme-first findings sit on a supplier or employee record until a document names who acted.
        if (f.personId === "") expect((f as SchemeFinding).subject?.id).toBeTruthy();
        else expect(f.personId).toMatch(/^p-\d{5}$/);
        expect(f.txId).toMatch(/^GJ-\d{4}-\d{7}$/);
        expect(f.reason.length).toBeGreaterThan(10);
        expect(f.settlingDocument.length).toBeGreaterThan(3);
      }
    }
    const leads = findingsToLeads("practice", all);
    expect(leads.length).toBeGreaterThanOrEqual(5);

    // Detectors without required fields mark themselves unavailable with a clear reason.
    expect(byId.get("price_drift")?.available).toBe(false);
    expect(byId.get("price_drift")?.unavailableReason).toContain("unit prices");
    expect(byId.get("capitalized_opex")?.available).toBe(false);
    expect(byId.get("stock_count_outliers")?.available).toBe(false);

    // Independent switching: disabling ghost_payroll omits it while keeping the rest.
    const toggled = runDetectorsV1OnFree(world.freeRecords, {
      switches: { ghost_payroll: false, manual_wires: false },
    });
    expect(toggled.some((r) => r.detectorId === "ghost_payroll")).toBe(false);
    expect(toggled.some((r) => r.detectorId === "manual_wires")).toBe(false);
    expect(toggled.some((r) => r.detectorId === "duplicate_ap_altered")).toBe(true);
  } finally {
    world.oracle.cleanup();
  }
});

test("v1 detectors fire on capitalized opex, stock-count outliers, price drift, and non-reversal parent-line splits when present", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[1]!);
  try {
    const free = structuredClone(world.freeRecords);
    // Inject 1 capitalized opex, 4 stock count entries (1 big outlier), 1 unit-price drift, and 1 non-reversal parent split.
    free.ledger.push(
      {
        entryNumber: "GJ-2025-0090001",
        line: 1,
        lineId: "GJ-2025-0090001-1",
        parentLineId: "GJ-2025-0090001-1",
        postingDate: "2025-05-10",
        source: "Accounts Payable",
        documentNumber: "INV-CAP-1",
        memo: "Annual office cleaning and maintenance retainer",
        account: "Source account FIXED ASSET 001 Property and equipment",
        debit: 14500,
        credit: 0,
        preparer: free.staff[5]!.name,
        approver: free.staff[2]!.name,
        preparerId: free.staff[5]!.personId,
        approverId: free.staff[2]!.personId,
      },
      {
        entryNumber: "GJ-2025-0090002",
        line: 1,
        lineId: "GJ-2025-0090002-1",
        parentLineId: "GJ-2025-0090002-1",
        postingDate: "2025-05-11",
        source: "Accounts Payable",
        documentNumber: "INV-DRIFT-1",
        memo: `${free.suppliers[0]!.name} inv INV-DRIFT-1 item ${free.itemMaster[0]!.item} @ ${(free.itemMaster[0]!.standardCost * 1.6).toFixed(2)}`,
        account: "Source account INVENTORY 001 Inventory",
        debit: 8000,
        credit: 0,
        preparer: free.staff[6]!.name,
        approver: free.staff[17]!.name,
        preparerId: free.staff[6]!.personId,
        approverId: free.staff[17]!.personId,
      },
      ...[1200, 1350, 1180, 29500].map((amt, i) => ({
        entryNumber: `GJ-2025-009001${i}`,
        line: 1,
        lineId: `GJ-2025-009001${i}-1`,
        parentLineId: `GJ-2025-009001${i}-1`,
        postingDate: `2025-05-1${i}`,
        source: "Inventory",
        documentNumber: `SC-${i}`,
        memo: `Quarterly stock count SITE-0${i}`,
        account: "Source account INVENTORY ADJ 001 Stock count variance",
        debit: amt,
        credit: 0,
        preparer: free.staff[18]!.name,
        approver: free.staff[13]!.name,
        preparerId: free.staff[18]!.personId,
        approverId: free.staff[13]!.personId,
      })),
      {
        entryNumber: "GJ-2025-0090020",
        line: 1,
        lineId: "GJ-2025-0090020-1",
        parentLineId: "GJ-2025-0000010-1",
        postingDate: "2025-05-20",
        source: "General",
        documentNumber: "SPLIT-1",
        memo: "Manual allocation split across departments",
        account: "Source account PROF FEES 001 Professional fees",
        debit: 9200,
        credit: 0,
        preparer: free.staff[5]!.name,
        approver: free.staff[2]!.name,
        preparerId: free.staff[5]!.personId,
        approverId: free.staff[2]!.personId,
      },
    );

    const res = runDetectorsV1OnFree(free, {
      switches: {
        capitalized_opex: true,
        stock_count_outliers: true,
        price_drift: true,
        parent_line_splits: true,
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        split_po: false,
      },
    });
    const byId = new Map(res.map((r) => [r.detectorId, r]));
    expect(byId.get("capitalized_opex")?.findings).toHaveLength(1);
    expect(byId.get("price_drift")?.findings).toHaveLength(1);
    expect(byId.get("stock_count_outliers")?.findings[0]?.txId).toBe("GJ-2025-0090013");
    expect(byId.get("parent_line_splits")?.findings.some((f) => f.txId === "GJ-2025-0090020")).toBe(true);
  } finally {
    world.oracle.cleanup();
  }
});
