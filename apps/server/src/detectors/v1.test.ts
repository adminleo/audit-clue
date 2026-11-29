import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PROFILES, generateSyntheticCompany } from "../benchmark/generator.ts";
import { computePairPMI } from "../graph/analytics.ts";
import { readControls } from "./controls.ts";
import { mergeLeads } from "./run.ts";
import type { SchemeFinding } from "./scheme-first.ts";
import {
  DETECTOR_V1_IDS,
  findingsToLeads,
  parseExpenseLimit,
  parseGoodsThreeWayLimit,
  parsePaymentTermsDays,
  runDetectorsV1OnFree,
} from "./v1.ts";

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

test("shell_service_supplier (P4): catches sparse fast-paid round service vendor as scheme-first while suppressing normal retainers and disclosed vendors", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    const free = structuredClone(world.freeRecords);
    const apClerk = free.staff[6]!;
    const apSup = free.staff[17]!;
    const treasury = free.staff[16]!;
    const addBalanced = (
      entryNumber: string,
      postingDate: string,
      source: string,
      documentNumber: string,
      memo: string,
      drAcc: string,
      crAcc: string,
      amt: number,
      preparer: typeof apClerk | null,
      approver: typeof apClerk | null,
    ) => {
      free.ledger.push(
        {
          entryNumber,
          line: 1,
          lineId: `${entryNumber}-1`,
          parentLineId: `${entryNumber}-1`,
          postingDate,
          source,
          documentNumber,
          memo,
          account: `Source account ${drAcc}`,
          debit: amt,
          credit: 0,
          preparer: preparer?.name ?? "SYSTEM",
          approver: approver?.name ?? null,
          preparerId: preparer?.personId ?? null,
          approverId: approver?.personId ?? null,
        },
        {
          entryNumber,
          line: 2,
          lineId: `${entryNumber}-2`,
          parentLineId: `${entryNumber}-2`,
          postingDate,
          source,
          documentNumber,
          memo,
          account: `Source account ${crAcc}`,
          debit: 0,
          credit: amt,
          preparer: preparer?.name ?? "SYSTEM",
          approver: approver?.name ?? null,
          preparerId: preparer?.personId ?? null,
          approverId: approver?.personId ?? null,
        },
      );
    };

    // 1. Positive P4 shell service supplier: 4 sparse round-dollar invoices below limit, paid in 3 days (alt payment memo without inv ref!).
    free.suppliers.push(
      { supplierId: "supplier-00901", name: "Phantom Advisory LLC", category: "services", city: "Redport" },
      // 2. Counter-decoy A: legitimate service consultant receiving round-dollar retainers paid on normal 30-day terms.
      { supplierId: "supplier-00902", name: "Steady Retainer Advisors", category: "services", city: "Redport" },
      // 3. Counter-decoy B: disclosed service vendor receiving fast-paid round-dollar invoices.
      { supplierId: "supplier-00903", name: "Declared Counsel Ltd", category: "services", city: "Redport" },
    );
    free.disclosures.push({
      filedOn: "2024-11-01",
      employee: `${free.staff[10]!.name} (${free.staff[10]!.personId})`,
      supplier: "Declared Counsel Ltd",
      supplierId: "supplier-00903",
      nature: "owner (declared)",
    });

    const months = ["2025-02", "2025-05", "2025-08", "2025-11"];
    months.forEach((ym, i) => {
      const amt = 4500 + i * 1000;
      addBalanced(
        `GJ-2025-009100${i}`,
        `${ym}-05`,
        "Accounts Payable",
        `SVC-P4-${i}`,
        `Invoice SVC-P4-${i} – Phantom Advisory LLC`,
        "PROF FEES 001 Professional fees",
        "AP 001 Accounts payable",
        amt,
        apClerk,
        apSup,
      );
      addBalanced(
        `GJ-2025-009101${i}`,
        `${ym}-08`,
        "Cash Disbursements",
        `PAY-P4-${i}`,
        `Wire settlement for Phantom Advisory LLC`,
        "AP 001 Accounts payable",
        "CASH 001 Cash",
        amt,
        apClerk,
        treasury,
      );

      // Legitimate retainer paid 30 days later (normal terms) -> must NOT fire!
      addBalanced(
        `GJ-2025-009102${i}`,
        `${ym}-01`,
        "Accounts Payable",
        `RET-902-${i}`,
        `Steady Retainer Advisors inv RET-902-${i}`,
        "PROF FEES 001 Professional fees",
        "AP 001 Accounts payable",
        5000,
        apClerk,
        apSup,
      );
      addBalanced(
        `GJ-2025-009103${i}`,
        `${ym}-28`,
        "Cash Disbursements",
        `PAY-902-${i}`,
        `AP pymt - Steady Retainer Advisors inv RET-902-${i}`,
        "AP 001 Accounts payable",
        "CASH 001 Cash",
        5000,
        apClerk,
        treasury,
      );

      // Disclosed fast-paid service supplier -> must NOT fire!
      addBalanced(
        `GJ-2025-009104${i}`,
        `${ym}-10`,
        "Accounts Payable",
        `DISC-903-${i}`,
        `Declared Counsel Ltd inv DISC-903-${i}`,
        "PROF FEES 001 Professional fees",
        "AP 001 Accounts payable",
        6000,
        apClerk,
        apSup,
      );
      addBalanced(
        `GJ-2025-009105${i}`,
        `${ym}-12`,
        "Cash Disbursements",
        `PAY-903-${i}`,
        `AP pymt - Declared Counsel Ltd inv DISC-903-${i}`,
        "AP 001 Accounts payable",
        "CASH 001 Cash",
        6000,
        apClerk,
        treasury,
      );
    });

    const [p4] = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: true,
        roundtrip_sales_funding: false,
      },
    });
    expect(p4?.available).toBe(true);
    expect(p4?.findings).toHaveLength(1);
    const finding = p4!.findings[0] as SchemeFinding;
    expect(finding.patternId).toBe("P4");
    // Scheme-first: sits on the supplier, never blames the AP clerk who merely keyed it!
    expect(finding.personId).toBe("");
    expect(finding.subject).toEqual({ kind: "supplier", id: "supplier-00901", label: "Phantom Advisory LLC" });
    expect(finding.neighbours?.find((n) => n.person_id === apClerk.personId)?.relation).toBe("processor");
  } finally {
    world.oracle.cleanup();
  }
});

test("roundtrip_sales_funding (P12): catches recurring conduit outflows followed by matching customer receipts while suppressing 1-off coincidences", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    const free = structuredClone(world.freeRecords);
    const apClerk = free.staff[6]!;
    const apSup = free.staff[17]!;
    const treasury = free.staff[16]!;
    const rep = free.staff[29]!;
    const addBalanced = (
      entryNumber: string,
      postingDate: string,
      source: string,
      documentNumber: string,
      memo: string,
      drAcc: string,
      crAcc: string,
      amt: number,
      preparer: typeof apClerk | null,
      approver: typeof apClerk | null,
    ) => {
      free.ledger.push(
        {
          entryNumber,
          line: 1,
          lineId: `${entryNumber}-1`,
          parentLineId: `${entryNumber}-1`,
          postingDate,
          source,
          documentNumber,
          memo,
          account: `Source account ${drAcc}`,
          debit: amt,
          credit: 0,
          preparer: preparer?.name ?? "SYSTEM",
          approver: approver?.name ?? null,
          preparerId: preparer?.personId ?? null,
          approverId: approver?.personId ?? null,
        },
        {
          entryNumber,
          line: 2,
          lineId: `${entryNumber}-2`,
          parentLineId: `${entryNumber}-2`,
          postingDate,
          source,
          documentNumber,
          memo,
          account: `Source account ${crAcc}`,
          debit: 0,
          credit: amt,
          preparer: preparer?.name ?? "SYSTEM",
          approver: approver?.name ?? null,
          preparerId: preparer?.personId ?? null,
          approverId: approver?.personId ?? null,
        },
      );
    };

    free.suppliers.push(
      { supplierId: "supplier-00951", name: "Bridge Conduit Services", category: "services", city: "Redport" },
      { supplierId: "supplier-00952", name: "Coincidence Logistics Co", category: "services", city: "Redport" },
    );
    free.customers.push(
      { customerId: "customer-000951", name: "Mirage Industrial Corp", city: "Redport" },
      { customerId: "customer-000952", name: "Oneoff Buyer Ltd", city: "Redport" },
    );

    // 1. Positive P12 scheme: 3 recurring cycles (outflow -> receipt within 2-3 days, ~1% conduit fee spread, alt wording).
    const cycles = [
      { saleD: "2025-03-10", apD: "2025-03-11", outD: "2025-03-12", recD: "2025-03-14", outAmt: 18500, recAmt: 18500 },
      { saleD: "2025-06-10", apD: "2025-06-11", outD: "2025-06-12", recD: "2025-06-15", outAmt: 22400, recAmt: 22180 },
      { saleD: "2025-09-10", apD: "2025-09-11", outD: "2025-09-12", recD: "2025-09-14", outAmt: 19800, recAmt: 19800 },
    ];
    cycles.forEach((c, i) => {
      addBalanced(
        `GJ-2025-009200${i}`,
        c.saleD,
        "Sales",
        `INV-RT-${i}`,
        `Billing INV-RT-${i} for Mirage Industrial Corp (rep #${rep.employeeNo})`,
        "AR 001 Accounts receivable",
        "SERVICE REVENUE 001 Product sales",
        c.recAmt,
        null,
        null,
      );
      addBalanced(
        `GJ-2025-009201${i}`,
        c.apD,
        "Accounts Payable",
        `CON-RT-${i}`,
        `Invoice CON-RT-${i} – Bridge Conduit Services`,
        "PROF FEES 001 Professional fees",
        "AP 001 Accounts payable",
        c.outAmt,
        apClerk,
        apSup,
      );
      addBalanced(
        `GJ-2025-009202${i}`,
        c.outD,
        "Cash Disbursements",
        `PAY-RT-${i}`,
        `Payment: Bridge Conduit Services / CON-RT-${i}`,
        "AP 001 Accounts payable",
        "CASH 001 Cash",
        c.outAmt,
        apClerk,
        treasury,
      );
      addBalanced(
        `GJ-2025-009203${i}`,
        c.recD,
        "Cash Receipts",
        `RCPT-RT-${i}`,
        `Incoming wire settlement – Mirage Industrial Corp`,
        "CASH 001 Cash",
        "AR 001 Accounts receivable",
        c.recAmt,
        null,
        null,
      );
    });

    // 2. Counter-decoy: single 1-off coincidental equal-amount payment (2 days apart) -> must NOT fire!
    addBalanced(
      "GJ-2025-0092100",
      "2025-04-01",
      "Sales",
      "INV-COINC-1",
      `Oneoff Buyer Ltd inv INV-COINC-1 SR ${rep.employeeNo}`,
      "AR 001 Accounts receivable",
      "SERVICE REVENUE 001 Product sales",
      12345.67,
      null,
      null,
    );
    addBalanced(
      "GJ-2025-0092101",
      "2025-04-02",
      "Accounts Payable",
      "AP-COINC-1",
      "Coincidence Logistics Co inv AP-COINC-1",
      "PROF FEES 001 Professional fees",
      "AP 001 Accounts payable",
      12345.67,
      apClerk,
      apSup,
    );
    addBalanced(
      "GJ-2025-0092102",
      "2025-04-03",
      "Cash Disbursements",
      "PAY-COINC-1",
      "AP pymt - Coincidence Logistics Co inv AP-COINC-1",
      "AP 001 Accounts payable",
      "CASH 001 Cash",
      12345.67,
      apClerk,
      treasury,
    );
    addBalanced(
      "GJ-2025-0092103",
      "2025-04-05",
      "Cash Receipts",
      "RCPT-COINC-1",
      "Deposit - Oneoff Buyer Ltd",
      "CASH 001 Cash",
      "AR 001 Accounts receivable",
      12345.67,
      null,
      null,
    );

    const [p12] = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: true,
      },
    });
    expect(p12?.available).toBe(true);
    expect(p12?.findings).toHaveLength(1);
    const finding = p12!.findings[0] as SchemeFinding;
    expect(finding.patternId).toBe("P12");
    expect(finding.personId).toBe("");
    expect(finding.subject).toEqual({ kind: "supplier", id: "supplier-00951", label: "Bridge Conduit Services" });
    // Candidate transactions cover BOTH conduit leg and sales/receipt leg.
    const allCands = [finding.txId, ...(finding.additionalTxIds ?? [])];
    expect(allCands.some((t) => t.startsWith("GJ-2025-009201") || t.startsWith("GJ-2025-009202"))).toBe(true);
    expect(allCands.some((t) => t.startsWith("GJ-2025-009200") || t.startsWith("GJ-2025-009203"))).toBe(true);
  } finally {
    world.oracle.cleanup();
  }
});

test("price_drift (P7): catches single-supplier drift with arbitrary item codes and alt memos while suppressing market-wide inflation", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    const free = structuredClone(world.freeRecords);
    const apClerk = free.staff[6]!;
    const rogueMgr = free.staff[11]!;
    const cleanMgr = free.staff[13]!;
    const supA = free.suppliers[0]!;
    const supB = free.suppliers[1]!;
    const supC = free.suppliers[2]!;
    free.itemMaster.push(
      { item: "SKU-404", description: "Servo valve", unit: "each", standardCost: 100 },
      { item: "MAT-909", description: "Alloy billet", unit: "each", standardCost: 200 },
    );

    const addAp = (txId: string, date: string, docNo: string, memo: string, amt: number, appr: typeof rogueMgr) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Accounts Payable",
          documentNumber: docNo,
          memo,
          account: "Source account INVENTORY 001 Inventory",
          debit: amt,
          credit: 0,
          preparer: apClerk.name,
          approver: appr.name,
          preparerId: apClerk.personId,
          approverId: appr.personId,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-2`,
          postingDate: date,
          source: "Accounts Payable",
          documentNumber: docNo,
          memo,
          account: "Source account AP 001 Accounts payable",
          debit: 0,
          credit: amt,
          preparer: apClerk.name,
          approver: appr.name,
          preparerId: apClerk.personId,
          approverId: appr.personId,
        },
      );
    };

    // 1. Positive P7: single supplier (supA) drifts far above standard cost AND peer suppliers (supB, supC) on SKU-404.
    const dates = ["2025-02-10", "2025-05-10", "2025-08-10", "2025-11-10"];
    const driftPrices = [128, 145, 160, 175];
    dates.forEach((d, i) => {
      addAp(
        `GJ-2025-009300${i}`,
        d,
        `INV-PD-A${i}`,
        `Invoice INV-PD-A${i} – ${supA.name} · 20x SKU-404 @ ${driftPrices[i]!.toFixed(2)}`,
        20 * driftPrices[i]!,
        rogueMgr,
      );
      addAp(
        `GJ-2025-009301${i}`,
        d,
        `INV-PD-B${i}`,
        `Invoice INV-PD-B${i} – ${supB.name} · 20x SKU-404 @ 102.00`,
        2040,
        cleanMgr,
      );
      addAp(
        `GJ-2025-009302${i}`,
        d,
        `INV-PD-C${i}`,
        `Invoice INV-PD-C${i} – ${supC.name} · 20x SKU-404 @ 99.00`,
        1980,
        cleanMgr,
      );
    });

    // 2. Counter-decoy (market_wide_price_increase): ALL 3 suppliers simultaneously rise +40% on MAT-909 -> must NOT fire!
    dates.forEach((d, i) => {
      const mkt = i < 2 ? 202 : 285;
      addAp(
        `GJ-2025-009310${i}`,
        d,
        `INV-MK-A${i}`,
        `Invoice INV-MK-A${i} – ${supA.name} · 10x MAT-909 @ ${(mkt - 2).toFixed(2)}`,
        10 * (mkt - 2),
        cleanMgr,
      );
      addAp(
        `GJ-2025-009311${i}`,
        d,
        `INV-MK-B${i}`,
        `Invoice INV-MK-B${i} – ${supB.name} · 10x MAT-909 @ ${mkt.toFixed(2)}`,
        10 * mkt,
        cleanMgr,
      );
      addAp(
        `GJ-2025-009312${i}`,
        d,
        `INV-MK-C${i}`,
        `Invoice INV-MK-C${i} – ${supC.name} · 10x MAT-909 @ ${(mkt + 3).toFixed(2)}`,
        10 * (mkt + 3),
        cleanMgr,
      );
    });

    const [p7] = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: true,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
      },
    });
    expect(p7?.available).toBe(true);
    expect(p7?.findings).toHaveLength(1);
    expect(p7?.findings[0]?.patternId).toBe("P7");
    // Attributes to approverId, never the AP clerk who keyed the invoice!
    expect(p7?.findings[0]?.personId).toBe(rogueMgr.personId);
    expect(p7?.findings[0]?.txId).toBe("GJ-2025-0093003");
    expect(p7?.findings[0]?.reason).toContain("SKU-404");
  } finally {
    world.oracle.cleanup();
  }
});

test("stock_count_outliers (P9/P10), capitalized_opex (P11), and parent_line_splits suppress decoys and catch planted schemes", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[1]!);
  try {
    const free = structuredClone(world.freeRecords);
    const storesA = free.staff[18]!;
    const mgrBad = free.staff[12]!;
    const storesB = free.staff[19]!;
    const mgrClean = free.staff[13]!;
    const finAcct = free.staff[5]!;
    const controller = free.staff[2]!;
    const svcContractor = free.suppliers.find((s) => s.category === "services")!;

    const pushPair = (
      txId: string,
      date: string,
      source: string,
      docNo: string,
      memo: string,
      drAcc: string,
      crAcc: string,
      amt: number,
      prep: typeof storesA,
      appr: typeof storesA,
    ) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: `Source account ${drAcc}`,
          debit: amt,
          credit: 0,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-2`,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: `Source account ${crAcc}`,
          debit: 0,
          credit: amt,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
      );
    };

    // 1. P9/P10: 5 small routine cycle counts + 4 repeated large shrinkage write-offs (50% contamination!) + 1 approved obsolescence write-off.
    [250, 310, 380, 420, 490].forEach((amt, i) =>
      pushPair(
        `GJ-2025-009400${i}`,
        `2025-01-1${i}`,
        "Inventory",
        `SC-R${i}`,
        `Routine cycle count ${i}`,
        "INVENTORY ADJ 001 Inventory adjustment",
        "INVENTORY 001 Inventory",
        amt,
        storesB,
        mgrClean,
      ),
    );
    [14500, 15800, 16900, 18200].forEach((amt, i) =>
      pushPair(
        `GJ-2025-009401${i}`,
        `2025-0${i + 2}-15`,
        "Inventory",
        `SC-B${i}`,
        `Warehouse shrinkage write-off ${i}`,
        "INVENTORY ADJ 001 Inventory adjustment",
        "INVENTORY 001 Inventory",
        amt,
        storesA,
        mgrBad,
      ),
    );
    // Counter-decoy (approved_obsolescence_writeoff): single 1-off large write-off by clean pair.
    pushPair(
      "GJ-2025-0094020",
      "2025-06-20",
      "Inventory",
      "SC-OBS-1",
      "Board-approved obsolescence write-off",
      "INVENTORY ADJ 001 Inventory adjustment",
      "INVENTORY 001 Inventory",
      21500,
      storesB,
      controller,
    );

    // 2. P11: 4 recurring Q1-Q4 General journals capitalizing maintenance expenses into FIXED ASSET + legitimate AP capital project from a services contractor.
    ["2025-01-25", "2025-04-25", "2025-07-25", "2025-10-25"].forEach((d, i) =>
      pushPair(
        `GJ-2025-009410${i}`,
        d,
        "General",
        `JV-CAP-${i}`,
        `Quarterly maintenance reclass Q${i + 1}`,
        "FIXED ASSET 001 Property and equipment",
        "MAINT 001 Repairs and maintenance",
        12000 + i * 500,
        finAcct,
        controller,
      ),
    );
    // Counter-decoy (valid_capital_project): AP fixed-asset invoice from a services-category engineering contractor -> must NOT fire!
    pushPair(
      "GJ-2025-0094110",
      "2025-05-12",
      "Accounts Payable",
      "INV-CAPEX-1",
      `${svcContractor.name} inv INV-CAPEX-1 New production line installation and commissioning`,
      "FIXED ASSET 001 Property and equipment",
      "AP 001 Accounts payable",
      45000,
      free.staff[6]!,
      controller,
    );

    // 3. parent_line_splits: routine internal multi-department cost allocation (same entry parentLineId) vs external split.
    free.ledger.push(
      {
        entryNumber: "GJ-2025-0094200",
        line: 1,
        lineId: "GJ-2025-0094200-1",
        parentLineId: "GJ-2025-0094200-1",
        postingDate: "2025-03-10",
        source: "General",
        documentNumber: "ALLOC-1",
        memo: "Monthly rent allocation across departments",
        account: "Source account RENT 001 Facility rent",
        debit: 3000,
        credit: 0,
        preparer: free.staff[4]!.name,
        approver: controller.name,
        preparerId: free.staff[4]!.personId,
        approverId: controller.personId,
      },
      {
        entryNumber: "GJ-2025-0094200",
        line: 2,
        lineId: "GJ-2025-0094200-2",
        parentLineId: "GJ-2025-0094200-1",
        postingDate: "2025-03-10",
        source: "General",
        documentNumber: "ALLOC-1",
        memo: "Monthly rent allocation across departments",
        account: "Source account RENT 002 Warehouse rent",
        debit: 2000,
        credit: 0,
        preparer: free.staff[4]!.name,
        approver: controller.name,
        preparerId: free.staff[4]!.personId,
        approverId: controller.personId,
      },
      {
        entryNumber: "GJ-2025-0094200",
        line: 3,
        lineId: "GJ-2025-0094200-3",
        parentLineId: "GJ-2025-0094200-1",
        postingDate: "2025-03-10",
        source: "General",
        documentNumber: "ALLOC-1",
        memo: "Monthly rent allocation across departments",
        account: "Source account CASH 001 Cash",
        debit: 0,
        credit: 5000,
        preparer: free.staff[4]!.name,
        approver: controller.name,
        preparerId: free.staff[4]!.personId,
        approverId: controller.personId,
      },
    );

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: true,
        stock_count_outliers: true,
        parent_line_splits: true,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
      },
    });
    const byId = new Map(res.map((r) => [r.detectorId, r]));

    // P9/P10: flags BOTH colluding actors sharing the largest shrinkage tx, suppresses 1-off approved obsolescence!
    const stockFindings = byId.get("stock_count_outliers")!.findings;
    expect(stockFindings.map((f) => f.personId).sort()).toEqual([mgrBad.personId, storesA.personId].sort());
    expect(stockFindings.every((f) => f.txId === "GJ-2025-0094013")).toBe(true);
    expect(stockFindings.some((f) => f.txId === "GJ-2025-0094020")).toBe(false);

    // P11: grouped into 1 finding for finAcct; legitimate services-contractor capital project is NOT flagged!
    const capFindings = byId.get("capitalized_opex")!.findings;
    expect(capFindings).toHaveLength(1);
    expect(capFindings[0]?.personId).toBe(finAcct.personId);
    expect(capFindings[0]?.additionalTxIds?.length).toBe(2);

    // parent_line_splits: internal multi-line cost allocation produces 0 findings!
    expect(byId.get("parent_line_splits")?.available).toBe(true);
    expect(byId.get("parent_line_splits")?.findings).toHaveLength(0);
  } finally {
    world.oracle.cleanup();
  }
});

test("duplicate_expense_claim (P3) & post_termination_payroll (P5): catches duplicate receipt reuse and flat post-termination runs while suppressing subscriptions, severance, and rehires", () => {
  const world = generateSyntheticCompany({
    ...DEFAULT_PROFILES[0]!,
    seed: 94501,
    companyName: "Round Three Forensic Corp",
  });
  try {
    const free = structuredClone(world.freeRecords);
    const culpritExp = free.staff[5]!;
    const subDecoy = free.staff[6]!;
    const termVictimA = free.staff[7]!;
    const termVictimB = free.staff[8]!;
    const sevDecoy = free.staff[9]!;
    const rehireDecoy = free.staff[10]!;
    const clerk = free.staff[1]!;

    // Clear pre-existing expense & payroll rows for these test staff so signal isolation is exact.
    const testEmps = new Set([
      culpritExp.employeeNo,
      subDecoy.employeeNo,
      termVictimA.employeeNo,
      termVictimB.employeeNo,
      sevDecoy.employeeNo,
      rehireDecoy.employeeNo,
    ]);
    const testPids = new Set([
      culpritExp.personId,
      subDecoy.personId,
      termVictimA.personId,
      termVictimB.personId,
      sevDecoy.personId,
      rehireDecoy.personId,
    ]);
    free.ledger = free.ledger.filter((l) => {
      if (testPids.has(l.preparerId ?? "") || testPids.has(l.approverId ?? "")) return false;
      for (const emp of testEmps) if (l.memo.includes(emp)) return false;
      return true;
    });

    const pushExp = (txId: string, date: string, docNo: string, emp: string, amt: number) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Expense Claims",
          documentNumber: docNo,
          memo: `Expense reimbursement employee ${emp} claim ${docNo}`,
          account: "Source account EXP 010 Travel expense",
          debit: amt,
          credit: 0,
          preparer: clerk.name,
          approver: null,
          preparerId: clerk.personId,
          approverId: null,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Expense Claims",
          documentNumber: docNo,
          memo: `Expense reimbursement employee ${emp} claim ${docNo}`,
          account: "Source account CASH 001 Cash",
          debit: 0,
          credit: amt,
          preparer: clerk.name,
          approver: null,
          preparerId: clerk.personId,
          approverId: null,
        },
      );
    };

    const pushPay = (txId: string, date: string, emp: string, amt: number, note = "") => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Payroll",
          documentNumber: `PAY-${txId}`,
          memo: `Payroll employee ${emp}${note ? ` ${note}` : ""}`,
          account: "Source account WAGES 001 Salaries and wages",
          debit: amt,
          credit: 0,
          preparer: clerk.name,
          approver: null,
          preparerId: clerk.personId,
          approverId: null,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Payroll",
          documentNumber: `PAY-${txId}`,
          memo: `Payroll employee ${emp}${note ? ` ${note}` : ""}`,
          account: "Source account CASH 001 Cash",
          debit: 0,
          credit: amt,
          preparer: clerk.name,
          approver: null,
          preparerId: clerk.personId,
          approverId: null,
        },
      );
    };

    // Positive P3 duplicate expense claims: 2 exact non-round pairs well below the 500 limit, 6-10d apart.
    pushExp("GJ-2025-0095001", "2025-02-05", "EC-9501", culpritExp.employeeNo, 184.65);
    pushExp("GJ-2025-0095002", "2025-02-11", "EC-9502", culpritExp.employeeNo, 184.65);
    pushExp("GJ-2025-0095003", "2025-04-02", "EC-9503", culpritExp.employeeNo, 239.42);
    pushExp("GJ-2025-0095004", "2025-04-12", "EC-9504", culpritExp.employeeNo, 239.42);

    // Counter-decoy P3: recurring monthly telecom subscription spaced ~30 days apart (4 months).
    pushExp("GJ-2025-0095011", "2025-01-15", "EC-9511", subDecoy.employeeNo, 89.95);
    pushExp("GJ-2025-0095012", "2025-02-14", "EC-9512", subDecoy.employeeNo, 89.95);
    pushExp("GJ-2025-0095013", "2025-03-16", "EC-9513", subDecoy.employeeNo, 89.95);
    pushExp("GJ-2025-0095014", "2025-04-15", "EC-9514", subDecoy.employeeNo, 89.95);

    // Positive P5 Path A: "final" pay marker followed by 3 flat payroll runs, zero post-leave activity.
    pushPay("GJ-2025-0095101", "2025-01-31", termVictimA.employeeNo, 4120.0);
    pushPay("GJ-2025-0095102", "2025-02-28", termVictimA.employeeNo, 4215.5);
    pushPay("GJ-2025-0095103", "2025-03-31", termVictimA.employeeNo, 4180.0, "final pay");
    pushPay("GJ-2025-0095104", "2025-04-30", termVictimA.employeeNo, 4150.0);
    pushPay("GJ-2025-0095105", "2025-05-31", termVictimA.employeeNo, 4150.0);
    pushPay("GJ-2025-0095106", "2025-06-30", termVictimA.employeeNo, 4150.0);

    // Positive P5 Path B (memo-free regime shift): fluctuating hourly pay -> 3 flat runs, zero post-cutoff activity.
    pushPay("GJ-2025-0095201", "2025-01-31", termVictimB.employeeNo, 3540.25);
    pushPay("GJ-2025-0095202", "2025-02-28", termVictimB.employeeNo, 3812.75);
    pushPay("GJ-2025-0095203", "2025-03-31", termVictimB.employeeNo, 3625.0);
    pushPay("GJ-2025-0095204", "2025-04-30", termVictimB.employeeNo, 3700.0);
    pushPay("GJ-2025-0095205", "2025-05-31", termVictimB.employeeNo, 3700.0);
    pushPay("GJ-2025-0095206", "2025-06-30", termVictimB.employeeNo, 3700.0);

    // Counter-decoy P5 #1: approved 1-off severance payout (only 1 post-final entry).
    pushPay("GJ-2025-0095301", "2025-01-31", sevDecoy.employeeNo, 4000.0);
    pushPay("GJ-2025-0095302", "2025-02-28", sevDecoy.employeeNo, 4000.0, "final pay");
    pushPay("GJ-2025-0095303", "2025-03-31", sevDecoy.employeeNo, 8000.0);

    // Counter-decoy P5 #2: approved rehire (fluctuating pay + active expense claim after rehire).
    pushPay("GJ-2025-0095401", "2025-01-31", rehireDecoy.employeeNo, 3910.0);
    pushPay("GJ-2025-0095402", "2025-02-28", rehireDecoy.employeeNo, 3980.0, "final pay");
    pushPay("GJ-2025-0095403", "2025-06-30", rehireDecoy.employeeNo, 4105.5);
    pushPay("GJ-2025-0095404", "2025-07-31", rehireDecoy.employeeNo, 4240.25);
    pushPay("GJ-2025-0095405", "2025-08-31", rehireDecoy.employeeNo, 4065.0);
    pushExp("GJ-2025-0095410", "2025-07-10", "EC-9540", rehireDecoy.employeeNo, 112.4);

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
        duplicate_expense_claim: true,
        post_termination_payroll: true,
      },
    });
    const byId = new Map(res.map((r) => [r.detectorId, r]));

    // P3 duplicate_expense_claim: catches culpritExp with BOTH halves of best pair at slots 0 & 1; suppresses monthly sub decoy.
    const dupFindings = byId.get("duplicate_expense_claim")!.findings;
    expect(dupFindings.map((f) => f.personId)).toEqual([culpritExp.personId]);
    expect([dupFindings[0]!.txId, dupFindings[0]!.additionalTxIds?.[0]]).toEqual([
      "GJ-2025-0095001",
      "GJ-2025-0095002",
    ]);
    expect(dupFindings.some((f) => f.personId === subDecoy.personId)).toBe(false);

    // P5 post_termination_payroll: catches BOTH Path A & Path B as scheme-first (empty personId -> victim protected),
    // targets post-termination payroll entries (not month 0!), and suppresses severance & rehire decoys.
    const ptFindings = byId.get("post_termination_payroll")!.findings as Array<
      (typeof dupFindings)[number] & { subject?: { kind: string; id: string } }
    >;
    expect(ptFindings.map((f) => f.subject?.id ?? "").sort((a, b) => a.localeCompare(b))).toEqual(
      [termVictimA.personId, termVictimB.personId].sort((a, b) => a.localeCompare(b)),
    );
    expect(ptFindings.every((f) => f.personId === "" && f.subject?.kind === "employee_record")).toBe(true);
    const fA = ptFindings.find((f) => f.subject?.id === termVictimA.personId)!;
    expect(fA.txId).toBe("GJ-2025-0095104");
    const fB = ptFindings.find((f) => f.subject?.id === termVictimB.personId)!;
    expect(fB.txId).toBe("GJ-2025-0095204");
    expect(ptFindings.some((f) => f.subject?.id === sevDecoy.personId || f.subject?.id === rehireDecoy.personId)).toBe(
      false,
    );
  } finally {
    world.oracle.cleanup();
  }
});

test("year_end_reserve_release (P13): catches material year-end reserve releases (even with forged executive approver) while suppressing routine true-ups, auto-reversals, and BS settlements", () => {
  const world = generateSyntheticCompany({
    ...DEFAULT_PROFILES[0]!,
    seed: 94601,
    companyName: "Round Four Reserve Release Corp",
  });
  try {
    const free = structuredClone(world.freeRecords);
    free.fiscalYearEnd = "2025-12-31";
    const culprit = free.staff[4]!;
    const execAppr = free.staff[0]!;
    const decoyAcct = free.staff[5]!;
    const autoRevAcct = free.staff[6]!;

    const pushGl = (
      txId: string,
      date: string,
      memo: string,
      drAcct: string,
      crAcct: string,
      amt: number,
      prep: (typeof free.staff)[number],
      appr: (typeof free.staff)[number] | null,
    ) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "General",
          documentNumber: `JV-${txId}`,
          memo,
          account: drAcct,
          debit: amt,
          credit: 0,
          preparer: prep.name,
          approver: appr?.name ?? null,
          preparerId: prep.personId,
          approverId: appr?.personId ?? null,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "General",
          documentNumber: `JV-${txId}`,
          memo,
          account: crAcct,
          debit: 0,
          credit: amt,
          preparer: prep.name,
          approver: appr?.name ?? null,
          preparerId: prep.personId,
          approverId: appr?.personId ?? null,
        },
      );
    };

    // Positive P13: cluster of 3 material year-end reserve releases within 30d of FYE carrying executive approver ID
    // (forged approval override on ledger -> must NOT require literal approverId === preparerId!).
    pushGl(
      "GJ-2025-0096001",
      "2025-12-22",
      "Year-end warranty reserve adjustment",
      "Source account WARRANTY 001 Warranty reserve",
      "Source account COGS 001 Cost of goods sold",
      28_500,
      culprit,
      execAppr,
    );
    pushGl(
      "GJ-2025-0096002",
      "2025-12-27",
      "Accrual release - excess legal provision",
      "Source account ACCRUED 001 Accrued expenses",
      "Source account PROF FEES 001 Professional fees",
      41_000,
      culprit,
      execAppr,
    );
    pushGl(
      "GJ-2025-0096003",
      "2025-12-30",
      "Reverse unused bonus accrual",
      "Source account ACCRUED 002 Bonus accrual",
      "Source account WAGES 001 Salaries and wages",
      19_200,
      culprit,
      execAppr,
    );

    // Counter-decoy 1: routine quarterly accrual true-ups (Q1-Q3 + 1 small Q4 year-end true-up ~3k, independently approved).
    pushGl(
      "GJ-2025-0096101",
      "2025-03-29",
      "Q1 utilities accrual true-up",
      "Source account ACCRUED 001 Accrued expenses",
      "Source account UTILITIES 001 Utilities",
      2_900,
      decoyAcct,
      execAppr,
    );
    pushGl(
      "GJ-2025-0096102",
      "2025-06-28",
      "Q2 utilities accrual true-up",
      "Source account ACCRUED 001 Accrued expenses",
      "Source account UTILITIES 001 Utilities",
      3_100,
      decoyAcct,
      execAppr,
    );
    pushGl(
      "GJ-2025-0096103",
      "2025-09-29",
      "Q3 utilities accrual true-up",
      "Source account ACCRUED 001 Accrued expenses",
      "Source account UTILITIES 001 Utilities",
      2_750,
      decoyAcct,
      execAppr,
    );
    pushGl(
      "GJ-2025-0096104",
      "2025-12-28",
      "Q4 utilities accrual true-up",
      "Source account ACCRUED 001 Accrued expenses",
      "Source account UTILITIES 001 Utilities",
      3_200,
      decoyAcct,
      execAppr,
    );

    // Counter-decoy 2: standard month-open GAAP auto-reversals (prior Nov 30 accruals mirrored on Dec 1 — even without "reversal" in memo!).
    pushGl(
      "GJ-2025-0096201",
      "2025-11-30",
      "Nov month-end freight accrual",
      "Source account FREIGHT 001 Freight and logistics",
      "Source account ACCRUED 001 Accrued expenses",
      24_115.4,
      autoRevAcct,
      execAppr,
    );
    pushGl(
      "GJ-2025-0096202",
      "2025-12-01",
      "Dec opening freight accrual clear",
      "Source account ACCRUED 001 Accrued expenses",
      "Source account FREIGHT 001 Freight and logistics",
      24_115.4,
      autoRevAcct,
      execAppr,
    );
    pushGl(
      "GJ-2025-0096203",
      "2025-11-30",
      "Nov month-end rent accrual",
      "Source account RENT 001 Rent and occupancy",
      "Source account ACCRUED 001 Accrued expenses",
      18_750.0,
      autoRevAcct,
      execAppr,
    );
    pushGl(
      "GJ-2025-0096204",
      "2025-12-01",
      "Reversal of GJ-2025-0096203 accrual - rent",
      "Source account ACCRUED 001 Accrued expenses",
      "Source account RENT 001 Rent and occupancy",
      18_750.0,
      autoRevAcct,
      execAppr,
    );

    // Counter-decoy 3: normal BS settlement (DR Accrued / CR Cash & AP) and normal deferred-revenue recognition (DR Deferred / CR Revenue).
    pushGl(
      "GJ-2025-0096301",
      "2025-12-20",
      "Pay accrued vendor fee",
      "Source account ACCRUED 001 Accrued expenses",
      "Source account CASH 001 Cash",
      32_000,
      autoRevAcct,
      execAppr,
    );
    pushGl(
      "GJ-2025-0096302",
      "2025-12-21",
      "Recognize Q4 deferred revenue",
      "Source account DEFERRED 001 Deferred revenue",
      "Source account SERVICE REVENUE 001 Service revenue",
      45_000,
      autoRevAcct,
      execAppr,
    );

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
        duplicate_expense_claim: false,
        post_termination_payroll: false,
        year_end_reserve_release: true,
      },
    });
    const findings = res.find((r) => r.detectorId === "year_end_reserve_release")!.findings;
    expect(findings.map((f) => f.personId)).toEqual([culprit.personId]);
    // Largest year-end reserve release comes first, followed by the rest of the cluster.
    expect(findings[0]!.txId).toBe("GJ-2025-0096002");
    expect(findings[0]!.additionalTxIds).toEqual(["GJ-2025-0096001", "GJ-2025-0096003"]);
    expect(findings.some((f) => f.personId === decoyAcct.personId || f.personId === autoRevAcct.personId)).toBe(false);
  } finally {
    world.oracle.cleanup();
  }
});

test("Round 5 curveballs: P8 post-close CN reversals without COGS, P13 Treasury/Property off-list wires, CoA & multi-currency policies (with 0 FP on warranty CN & legit Treasury/Property decoys)", () => {
  // Multi-currency policy threshold parsing (EUR, GBP, CHF, symbols).
  expect(
    parseGoodsThreeWayLimit({ "policy/POL-PROC.html": "<p>Purchases below EUR 20,000 bypass 3-way match.</p>" }),
  ).toBe(20_000);
  expect(
    parseGoodsThreeWayLimit({ "policy/POL-PROC.html": "<p>Orders below £15,000 require manager sign-off.</p>" }),
  ).toBe(15_000);
  expect(parseExpenseLimit({ "policy/POL-EXP.html": "<p>Second approval from CHF 650 per claim.</p>" })).toBe(650);
  expect(parseExpenseLimit({ "policy/POL-EXP.html": "<p>Second approval from €450.</p>" })).toBe(450);

  const world = generateSyntheticCompany({
    ...DEFAULT_PROFILES[0]!,
    seed: 94701,
    companyName: "Round Five Adversarial Corp",
  });
  try {
    const free = structuredClone(world.freeRecords);
    free.fiscalYearEnd = "2025-12-31";
    const salesCulprit = free.staff[4]!;
    const warrantyRep = free.staff[5]!;
    const treasCulprit = free.staff[6]!;
    const clerkA = free.staff[7]!;
    const clerkB = free.staff[8]!;
    const execAppr = free.staff[0]!;
    const custA = free.customers[0]!;
    const custB = free.customers[1]!;

    // Remove pre-existing Sales, Inventory, General, Treasury, Property entries to isolate signals cleanly.
    free.ledger = free.ledger.filter(
      (l) => !["Sales", "Inventory", "General", "Treasury", "Property"].includes(l.source),
    );

    const pushPair = (
      txId: string,
      date: string,
      source: string,
      docNo: string,
      memo: string,
      drAcct: string,
      crAcct: string,
      amt: number,
      prep: (typeof free.staff)[number],
      appr: (typeof free.staff)[number] | null,
    ) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: drAcct,
          debit: amt,
          credit: 0,
          preparer: prep.name,
          approver: appr?.name ?? null,
          preparerId: prep.personId,
          approverId: appr?.personId ?? null,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: crAcct,
          debit: 0,
          credit: amt,
          preparer: prep.name,
          approver: appr?.name ?? null,
          preparerId: prep.personId,
          approverId: appr?.personId ?? null,
        },
      );
    };

    // Positive P8 (NO Inventory COGS rows, descriptive CoA): pre-close Sales reversed by post-close CNs.
    pushPair(
      "GJ-2025-0097001",
      "2025-12-28",
      "Sales",
      "INV-97001",
      `${custA.name} inv INV-97001 SR ${salesCulprit.employeeNo}`,
      "1200 Trade Receivables",
      "4000 Product Sales",
      48_000,
      salesCulprit,
      execAppr,
    );
    pushPair(
      "GJ-2026-0097002",
      "2026-01-04",
      "Sales",
      "CN-97001",
      `${custA.name} credit note CN-97001 for INV-97001`,
      "4010 Sales Returns",
      "1200 Trade Receivables",
      48_000,
      salesCulprit,
      execAppr,
    );

    // Counter-decoy P8 (decoy_legit_warranty_credit_note): post-close CN reversing a MID-YEAR June invoice!
    pushPair(
      "GJ-2025-0097011",
      "2025-06-14",
      "Sales",
      "INV-97011",
      `${custB.name} inv INV-97011 SR ${warrantyRep.employeeNo}`,
      "1200 Trade Receivables",
      "4000 Product Sales",
      52_000,
      warrantyRep,
      execAppr,
    );
    pushPair(
      "GJ-2026-0097012",
      "2026-01-06",
      "Sales",
      "CN-97011",
      `${custB.name} credit note CN-97011 warranty defect for INV-97011`,
      "4010 Sales Returns",
      "1200 Trade Receivables",
      52_000,
      warrantyRep,
      execAppr,
    );

    // Positive P13 under Treasury & Property (with forged executive approver + numbered CoA "1010 Operating Bank"):
    pushPair(
      "GJ-2025-0097101",
      "2025-04-11",
      "Treasury",
      "WIRE-97101",
      "Wire payment - Harbor Crest Advisory fee",
      "6150 Professional Advisory Fees",
      "1010 Operating Bank",
      24_500,
      treasCulprit,
      execAppr,
    );
    pushPair(
      "GJ-2025-0097102",
      "2025-08-19",
      "Treasury",
      "WIRE-97102",
      "Wire payment - Harbor Crest Advisory fee",
      "6150 Professional Advisory Fees",
      "1010 Operating Bank",
      27_800,
      treasCulprit,
      execAppr,
    );

    // Counter-decoy P13 #1: legitimate Treasury loan-interest & credit-facility wires to a bank.
    for (const [idx, dt] of ["2025-02-05", "2025-03-05", "2025-04-05", "2025-05-05"].entries()) {
      pushPair(
        `GJ-2025-009720${idx}`,
        dt,
        "Treasury",
        `WIRE-9720${idx}`,
        `Interest TL-01 ${dt.slice(0, 7)} Northgate Bank Corp`,
        "2150 Accrued Interest Payable",
        "1010 Operating Bank",
        18_000,
        clerkA,
        execAppr,
      );
    }

    // Counter-decoy P13 #2: legitimate Property recurring monthly rent wires split across TWO alternating clerks!
    for (const [idx, dt] of [
      "2025-01-02",
      "2025-02-03",
      "2025-03-03",
      "2025-04-02",
      "2025-05-02",
      "2025-06-02",
    ].entries()) {
      pushPair(
        `GJ-2025-009730${idx}`,
        dt,
        "Property",
        `WIRE-9730${idx}`,
        `Wire payment - Oakbridge Estates LLC rent HQ ${dt.slice(0, 7)}`,
        "6200 Rent and Occupancy",
        "1010 Operating Bank",
        20_000,
        idx % 2 === 0 ? clerkA : clerkB,
        execAppr,
      );
    }

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: true,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: true,
        price_drift: false,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
        duplicate_expense_claim: false,
        post_termination_payroll: false,
        year_end_reserve_release: false,
      },
    });
    const byId = new Map(res.map((r) => [r.detectorId, r]));

    // P8: catches salesCulprit (pre-close sale + post-close CN) without COGS; suppresses mid-year warranty CN decoy!
    const revFindings = byId.get("revenue_cutoff_cn")!.findings;
    expect(revFindings.map((f) => f.personId)).toEqual([salesCulprit.personId]);
    expect([revFindings[0]!.txId, ...(revFindings[0]!.additionalTxIds ?? [])]).toEqual([
      "GJ-2025-0097001",
      "GJ-2026-0097002",
    ]);
    expect(revFindings.some((f) => f.personId === warrantyRep.personId)).toBe(false);

    // P13 manual_wires: catches Treasury off-list diversion with forged executive approver; suppresses bank interest & alternating-clerk monthly rent!
    const wireFindings = byId.get("manual_wires")!.findings;
    expect(wireFindings.map((f) => f.personId)).toEqual([treasCulprit.personId]);
    expect(wireFindings.some((f) => f.personId === clerkA.personId || f.personId === clerkB.personId)).toBe(false);
  } finally {
    world.oracle.cleanup();
  }
});

test("Round 6 subtle evasions: split_expense_claim (P3), supplier_velocity_shift (P2), and 14-day split_po (P6) catch evasions while suppressing multiday trips, bank migrations, and biweekly framework call-offs", () => {
  const world = generateSyntheticCompany({
    ...DEFAULT_PROFILES[0]!,
    seed: 94801,
    companyName: "Round Six Evasion Test Corp",
  });
  try {
    const free = structuredClone(world.freeRecords);
    const splitExpCulprit = free.staff[5]!;
    const tripDecoy = free.staff[6]!;
    const clerk = free.staff[1]!;
    const mgrAppr = free.staff.find((s) =>
      free.authority.some((a) => a.title === s.title && !/unlimited/i.test(a.approvalLimit)),
    )!;
    const mgrLimit = Number(free.authority.find((a) => a.title === mgrAppr.title)!.approvalLimit.replaceAll(",", ""));
    const supShift = free.suppliers[0]!;
    const supMigr = free.suppliers[1]!;
    const supBurst = free.suppliers[2]!;
    const supFramework = free.suppliers[3]!;

    // Isolate Expense Claims, Accounts Payable, and Cash Disbursements for our test staff & suppliers.
    const testEmps = new Set([splitExpCulprit.employeeNo, tripDecoy.employeeNo]);
    const testSups = new Set([supShift.name, supMigr.name, supBurst.name, supFramework.name]);
    free.ledger = free.ledger.filter((l) => {
      for (const emp of testEmps) if (l.memo.includes(emp)) return false;
      for (const s of testSups) if (l.memo.includes(s)) return false;
      return true;
    });

    const pushExp = (txId: string, date: string, docNo: string, emp: string, amt: number) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Expense Claims",
          documentNumber: docNo,
          memo: `Expense reimbursement employee ${emp} claim ${docNo}`,
          account: "Source account EXP 010 Travel expense",
          debit: amt,
          credit: 0,
          preparer: clerk.name,
          approver: null,
          preparerId: clerk.personId,
          approverId: null,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Expense Claims",
          documentNumber: docNo,
          memo: `Expense reimbursement employee ${emp} claim ${docNo}`,
          account: "Source account CASH 001 Cash",
          debit: 0,
          credit: amt,
          preparer: clerk.name,
          approver: null,
          preparerId: clerk.personId,
          approverId: null,
        },
      );
    };

    const pushApAndPay = (
      apTx: string,
      cdTx: string,
      invDate: string,
      payDate: string,
      invNo: string,
      sup: string,
      amt: number,
      appr: (typeof free.staff)[number],
    ) => {
      free.ledger.push(
        {
          entryNumber: apTx,
          line: 1,
          lineId: `${apTx}-1`,
          parentLineId: `${apTx}-1`,
          postingDate: invDate,
          source: "Accounts Payable",
          documentNumber: invNo,
          memo: `${sup} inv ${invNo}`,
          account: "Source account EXP 020 Operations expense",
          debit: amt,
          credit: 0,
          preparer: clerk.name,
          approver: appr.name,
          preparerId: clerk.personId,
          approverId: appr.personId,
        },
        {
          entryNumber: apTx,
          line: 2,
          lineId: `${apTx}-2`,
          parentLineId: `${apTx}-1`,
          postingDate: invDate,
          source: "Accounts Payable",
          documentNumber: invNo,
          memo: `${sup} inv ${invNo}`,
          account: "Source account AP 001 Accounts payable",
          debit: 0,
          credit: amt,
          preparer: clerk.name,
          approver: appr.name,
          preparerId: clerk.personId,
          approverId: appr.personId,
        },
        {
          entryNumber: cdTx,
          line: 1,
          lineId: `${cdTx}-1`,
          parentLineId: `${cdTx}-1`,
          postingDate: payDate,
          source: "Cash Disbursements",
          documentNumber: `PAY-${invNo}`,
          memo: `AP pymt - ${sup} inv ${invNo}`,
          account: "Source account AP 001 Accounts payable",
          debit: amt,
          credit: 0,
          preparer: clerk.name,
          approver: appr.name,
          preparerId: clerk.personId,
          approverId: appr.personId,
        },
        {
          entryNumber: cdTx,
          line: 2,
          lineId: `${cdTx}-2`,
          parentLineId: `${cdTx}-1`,
          postingDate: payDate,
          source: "Cash Disbursements",
          documentNumber: `PAY-${invNo}`,
          memo: `AP pymt - ${sup} inv ${invNo}`,
          account: "Source account CASH 001 Cash",
          debit: 0,
          credit: amt,
          preparer: clerk.name,
          approver: appr.name,
          preparerId: clerk.personId,
          approverId: appr.personId,
        },
      );
    };

    // 1. Positive P3 split_expense_claim: 3 separate consecutive-day split pairs each in [50%, 90%) of 500 summing > 500.
    pushExp("GJ-2025-0098001", "2025-02-10", "EC-9801", splitExpCulprit.employeeNo, 312.4);
    pushExp("GJ-2025-0098002", "2025-02-11", "EC-9802", splitExpCulprit.employeeNo, 307.6);
    pushExp("GJ-2025-0098003", "2025-04-14", "EC-9803", splitExpCulprit.employeeNo, 288.35);
    pushExp("GJ-2025-0098004", "2025-04-15", "EC-9804", splitExpCulprit.employeeNo, 291.65);
    pushExp("GJ-2025-0098005", "2025-06-18", "EC-9805", splitExpCulprit.employeeNo, 334.25);
    pushExp("GJ-2025-0098006", "2025-06-19", "EC-9806", splitExpCulprit.employeeNo, 295.75);

    // Counter-decoy P3: single 1-off 4-day business trip (counts as 1 trip incident, NOT 2+).
    pushExp("GJ-2025-0098011", "2025-05-05", "EC-9811", tripDecoy.employeeNo, 275.4);
    pushExp("GJ-2025-0098012", "2025-05-06", "EC-9812", tripDecoy.employeeNo, 310.25);
    pushExp("GJ-2025-0098013", "2025-05-07", "EC-9813", tripDecoy.employeeNo, 290.15);
    pushExp("GJ-2025-0098014", "2025-05-08", "EC-9814", tripDecoy.employeeNo, 265.8);

    // 2. Positive P2 supplier_velocity_shift: 4 normal H1 invoices (~30d lag) -> 3 urgent H2 fast-paid invoices (2d lag).
    pushApAndPay(
      "GJ-2025-0098101",
      "GJ-2025-0098151",
      "2025-01-10",
      "2025-02-09",
      "INV-98101",
      supShift.name,
      6200,
      mgrAppr,
    );
    pushApAndPay(
      "GJ-2025-0098102",
      "GJ-2025-0098152",
      "2025-02-12",
      "2025-03-14",
      "INV-98102",
      supShift.name,
      6800,
      mgrAppr,
    );
    pushApAndPay(
      "GJ-2025-0098103",
      "GJ-2025-0098153",
      "2025-03-15",
      "2025-04-14",
      "INV-98103",
      supShift.name,
      7100,
      mgrAppr,
    );
    pushApAndPay(
      "GJ-2025-0098104",
      "GJ-2025-0098154",
      "2025-04-18",
      "2025-05-18",
      "INV-98104",
      supShift.name,
      6500,
      mgrAppr,
    );
    // H2 shift:
    pushApAndPay(
      "GJ-2025-0098105",
      "GJ-2025-0098155",
      "2025-07-05",
      "2025-07-07",
      "INV-98105",
      supShift.name,
      8400,
      mgrAppr,
    );
    pushApAndPay(
      "GJ-2025-0098106",
      "GJ-2025-0098156",
      "2025-08-06",
      "2025-08-08",
      "INV-98106",
      supShift.name,
      8900,
      mgrAppr,
    );
    pushApAndPay(
      "GJ-2025-0098107",
      "GJ-2025-0098157",
      "2025-09-07",
      "2025-09-09",
      "INV-98107",
      supShift.name,
      9100,
      mgrAppr,
    );

    // Counter-decoy P2: verified bank migration keeping normal ~30d payment lag all year.
    for (let m = 1; m <= 7; m++) {
      const mm = String(m).padStart(2, "0");
      const pm = String(m + 1).padStart(2, "0");
      pushApAndPay(
        `GJ-2025-009820${m}`,
        `GJ-2025-009825${m}`,
        `2025-${mm}-10`,
        `2025-${pm}-09`,
        `INV-9820${m}`,
        supMigr.name,
        5400 + m * 100,
        mgrAppr,
      );
    }

    // 3. Positive P6 14-day sub-85% split PO burst: 4 invoices in 12 days each at 75% of mgrLimit (summing 3.0x limit).
    const burstAmt = Math.round(mgrLimit * 0.75 * 100) / 100;
    pushApAndPay(
      "GJ-2025-0098301",
      "GJ-2025-0098351",
      "2025-06-02",
      "2025-07-02",
      "INV-98301",
      supBurst.name,
      burstAmt,
      mgrAppr,
    );
    pushApAndPay(
      "GJ-2025-0098302",
      "GJ-2025-0098352",
      "2025-06-06",
      "2025-07-06",
      "INV-98302",
      supBurst.name,
      burstAmt + 50,
      mgrAppr,
    );
    pushApAndPay(
      "GJ-2025-0098303",
      "GJ-2025-0098353",
      "2025-06-10",
      "2025-07-10",
      "INV-98303",
      supBurst.name,
      burstAmt + 100,
      mgrAppr,
    );
    pushApAndPay(
      "GJ-2025-0098304",
      "GJ-2025-0098354",
      "2025-06-14",
      "2025-07-14",
      "INV-98304",
      supBurst.name,
      burstAmt + 25,
      mgrAppr,
    );

    // Counter-decoy P6: legitimate biweekly framework call-offs spaced 15 days apart at 75% of mgrLimit.
    for (const [idx, dt] of [
      "2025-03-01",
      "2025-03-16",
      "2025-03-31",
      "2025-04-15",
      "2025-04-30",
      "2025-05-15",
    ].entries()) {
      pushApAndPay(
        `GJ-2025-009840${idx}`,
        `GJ-2025-009845${idx}`,
        dt,
        "2025-06-15",
        `INV-9840${idx}`,
        supFramework.name,
        burstAmt,
        mgrAppr,
      );
    }

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: true,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
        duplicate_expense_claim: false,
        post_termination_payroll: false,
        year_end_reserve_release: false,
        split_expense_claim: true,
        supplier_velocity_shift: true,
      },
    });
    const byId = new Map(res.map((r) => [r.detectorId, r]));

    // P3 split_expense_claim: catches splitExpCulprit with BOTH halves of best pair at slots 0 & 1; suppresses 1-off 4-day trip decoy.
    const splitExp = byId.get("split_expense_claim")!.findings;
    expect(splitExp.map((f) => f.personId)).toEqual([splitExpCulprit.personId]);
    expect(splitExp[0]!.additionalTxIds?.length).toBeGreaterThanOrEqual(1);
    expect(splitExp.some((f) => f.personId === tripDecoy.personId)).toBe(false);

    // P2 supplier_velocity_shift: scheme-first on supShift targeting H2 fast-paid entry (NOT H1); suppresses verified bank migration decoy.
    const vel = byId.get("supplier_velocity_shift")!.findings as SchemeFinding[];
    expect(vel).toHaveLength(1);
    expect(vel[0]!.personId).toBe("");
    expect(vel[0]!.subject).toMatchObject({ kind: "supplier", id: supShift.supplierId });
    expect(vel[0]!.txId).toBe("GJ-2025-0098105");
    expect(vel[0]!.additionalTxIds).toEqual(["GJ-2025-0098106", "GJ-2025-0098107"]);

    // P6 split_po: catches 14-day burst on supBurst; suppresses biweekly framework call-offs on supFramework!
    const splitPo = byId.get("split_po")!.findings;
    expect(splitPo.some((f) => f.reason.includes(supBurst.name) && f.personId === mgrAppr.personId)).toBe(true);
    expect(splitPo.some((f) => f.reason.includes(supFramework.name))).toBe(false);
  } finally {
    world.oracle.cleanup();
  }
});

test("Round 7 detectors: P9 asset/scrap disposal write-offs and P5 off-cycle payroll manipulation (with 0 FP on approved retirements and company-wide bonus months)", () => {
  const world = generateSyntheticCompany({
    ...DEFAULT_PROFILES[0]!,
    seed: 94901,
    companyName: "Round Seven Scrap Payroll Corp",
  });
  try {
    const free = structuredClone(world.freeRecords);
    const scrapCulprit = free.staff[4]!;
    const retireClerk = free.staff[5]!;
    const execAppr = free.staff[0]!;
    const offCycleTarget = free.staff[6]!;
    const exitEmp = free.staff[7]!;
    const payrollClerk = free.staff[1]!;

    // Strip pre-existing disposal/stock-count rows to isolate P9 signal cleanly.
    free.ledger = free.ledger.filter((l) => !/disposal|scrap|inventory\s+adj|stock\s+count/i.test(l.account));

    const pushDisposal = (
      txId: string,
      date: string,
      docNo: string,
      memo: string,
      lossAcct: string,
      lossAmt: number,
      accumDepr: number,
      prep: (typeof free.staff)[number],
      appr: (typeof free.staff)[number],
    ) => {
      const grossAsset = lossAmt + accumDepr;
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Fixed Assets",
          documentNumber: docNo,
          memo,
          account: lossAcct,
          debit: lossAmt,
          credit: 0,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
        ...(accumDepr > 0
          ? [
              {
                entryNumber: txId,
                line: 2,
                lineId: `${txId}-2`,
                parentLineId: `${txId}-1`,
                postingDate: date,
                source: "Fixed Assets",
                documentNumber: docNo,
                memo,
                account: "1590 Accumulated Depreciation",
                debit: accumDepr,
                credit: 0,
                preparer: prep.name,
                approver: appr.name,
                preparerId: prep.personId,
                approverId: appr.personId,
              },
            ]
          : []),
        {
          entryNumber: txId,
          line: accumDepr > 0 ? 3 : 2,
          lineId: `${txId}-3`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Fixed Assets",
          documentNumber: docNo,
          memo,
          account: "1500 Machinery and Equipment",
          debit: 0,
          credit: grossAsset,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
      );
    };

    // 1. Positive P9: 3 repeated large unauthorized equipment scrap disposals (forged executive approval -> emits preparer only).
    pushDisposal(
      "GJ-2025-0099001",
      "2025-03-19",
      "DISP-9901",
      "Equipment scrap write-off unit A-101",
      "6420 Loss on asset disposal",
      18_500,
      2_000,
      scrapCulprit,
      execAppr,
    );
    pushDisposal(
      "GJ-2025-0099002",
      "2025-06-22",
      "DISP-9902",
      "Equipment scrap write-off unit A-204",
      "6420 Scrap and asset disposal",
      22_400,
      1_600,
      scrapCulprit,
      execAppr,
    );
    pushDisposal(
      "GJ-2025-0099003",
      "2025-09-25",
      "DISP-9903",
      "Equipment scrap write-off unit A-309",
      "6420 Loss on asset disposal",
      19_800,
      1_200,
      scrapCulprit,
      execAppr,
    );

    // Counter-decoy P9 (decoy_approved_asset_retirement): 4 routine quarterly retirements of nearly depreciated gear
    // (small loss ~1.2k despite large 35k Accumulated Depreciation debit -> must measure loss debit, NOT totalDebit!).
    for (const [idx, [dt, loss]] of (
      [
        ["2025-03-28", 1_250],
        ["2025-06-29", 1_410],
        ["2025-09-29", 1_190],
        ["2025-12-20", 1_320],
      ] as const
    ).entries()) {
      pushDisposal(
        `GJ-2025-009901${idx}`,
        dt,
        `RET-990${idx}`,
        `Quarterly scheduled asset retirement Q${idx + 1}`,
        "6420 Loss on asset disposal",
        loss,
        35_000,
        retireClerk,
        execAppr,
      );
    }

    // 2. P5 offcycle_payroll: inject 3 off-cycle supplemental runs across non-bonus months for offCycleTarget,
    // plus a company-wide annual bonus run in December for 40% of staff, plus 1 termination final pay for exitEmp.
    const pushPay = (txId: string, date: string, docNo: string, memo: string, amt: number) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Payroll",
          documentNumber: docNo,
          memo,
          account: "Source account WAGES 001 Salaries and wages",
          debit: amt,
          credit: 0,
          preparer: payrollClerk.name,
          approver: execAppr.name,
          preparerId: payrollClerk.personId,
          approverId: execAppr.personId,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "Payroll",
          documentNumber: docNo,
          memo,
          account: "Source account CASH 001 Cash",
          debit: 0,
          credit: amt,
          preparer: payrollClerk.name,
          approver: execAppr.name,
          preparerId: payrollClerk.personId,
          approverId: execAppr.personId,
        },
      );
    };

    const ocTxs = ["GJ-2025-0099101", "GJ-2025-0099102", "GJ-2025-0099103"];
    pushPay(
      ocTxs[0]!,
      "2025-03-14",
      "OC-2025-03",
      `Payroll off-cycle adjustment employee ${offCycleTarget.employeeNo}`,
      4_200,
    );
    pushPay(
      ocTxs[1]!,
      "2025-07-15",
      "OC-2025-07",
      `Payroll off-cycle adjustment employee ${offCycleTarget.employeeNo}`,
      4_800,
    );
    pushPay(
      ocTxs[2]!,
      "2025-10-16",
      "OC-2025-10",
      `Payroll off-cycle adjustment employee ${offCycleTarget.employeeNo}`,
      4_500,
    );

    // Counter-decoy P5 #1: company-wide December annual bonus run paid to half the workforce.
    for (let i = 0; i < Math.ceil(free.staff.length / 2); i++) {
      const s = free.staff[i]!;
      pushPay(
        `GJ-2025-00992${String(i).padStart(2, "0")}`,
        "2025-12-18",
        `BON-2025-${i}`,
        `Payroll annual bonus employee ${s.employeeNo}`,
        3_000,
      );
    }
    // Counter-decoy P5 #2: single final termination pay for a departing employee.
    pushPay(
      "GJ-2025-0099301",
      "2025-05-19",
      "FIN-2025-05",
      `Payroll final termination settlement employee ${exitEmp.employeeNo}`,
      3_500,
    );

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: true,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
        duplicate_expense_claim: false,
        post_termination_payroll: false,
        year_end_reserve_release: false,
        split_expense_claim: false,
        supplier_velocity_shift: false,
        offcycle_payroll: true,
      },
    });
    const byId = new Map(res.map((r) => [r.detectorId, r]));

    // P9 asset/scrap disposal: catches scrapCulprit ONLY (not execAppr, not retireClerk decoy), targeting largest disposal first.
    const dispFindings = byId.get("stock_count_outliers")!.findings;
    expect(dispFindings).toHaveLength(1);
    expect(dispFindings[0]!.patternId).toBe("P9");
    expect(dispFindings[0]!.personId).toBe(scrapCulprit.personId);
    expect(dispFindings[0]!.txId).toBe("GJ-2025-0099002");
    expect(dispFindings[0]!.additionalTxIds).toEqual(["GJ-2025-0099003", "GJ-2025-0099001"]);

    // P5 offcycle_payroll: scheme-first on offCycleTarget's employee_record, targeting strictly the 3 off-cycle txIds; 0 FP on bonus month & exit pay!
    const ocFindings = byId.get("offcycle_payroll")!.findings as SchemeFinding[];
    expect(ocFindings).toHaveLength(1);
    expect(ocFindings[0]!.personId).toBe("");
    expect(ocFindings[0]!.subject).toMatchObject({ kind: "employee_record", id: offCycleTarget.personId });
    expect([ocFindings[0]!.txId, ...(ocFindings[0]!.additionalTxIds ?? [])]).toEqual([
      "GJ-2025-0099102",
      "GJ-2025-0099103",
      "GJ-2025-0099101",
    ]);
  } finally {
    world.oracle.cleanup();
  }
});

test("Round 8 detectors: P13 year-end prepaid expense hiding and P6 external parent_line_splits (with 0 FP on annual prepaid insurance and Dr/Cr reversal offsets)", () => {
  const world = generateSyntheticCompany({
    ...DEFAULT_PROFILES[0]!,
    seed: 95001,
    companyName: "Round Eight Prepaid ParentSplit Corp",
  });
  try {
    const free = structuredClone(world.freeRecords);
    free.fiscalYearEnd = "2025-12-31";
    const prepaidCulprit = free.staff[4]!;
    const insClerk = free.staff[5]!;
    const singleAdjAcct = free.staff[6]!;
    const splitMgr = free.staff[7]!;
    const revMgr = free.staff[8]!;
    const apClerk = free.staff[1]!;
    const execAppr = free.staff[0]!;

    // Strip pre-existing General & Accounts Payable rows for our isolated test actors to keep assertions exact.
    const testIds = new Set([
      prepaidCulprit.personId,
      insClerk.personId,
      singleAdjAcct.personId,
      splitMgr.personId,
      revMgr.personId,
    ]);
    free.ledger = free.ledger.filter(
      (l) =>
        (!l.preparerId || !testIds.has(l.preparerId)) &&
        (!l.approverId || !testIds.has(l.approverId)) &&
        (!l.parentLineId || l.lineId === l.parentLineId || l.parentLineId.startsWith(`${l.entryNumber}-`)),
    );

    const pushEntry = (
      txId: string,
      date: string,
      source: string,
      docNo: string,
      memo: string,
      drAcct: string,
      crAcct: string,
      amt: number,
      prep: (typeof free.staff)[number],
      appr: (typeof free.staff)[number],
      lineId1?: string,
      parentLineId1?: string,
    ) => {
      const l1 = lineId1 ?? `${txId}-1`;
      const p1 = parentLineId1 ?? l1;
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: l1,
          parentLineId: p1,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: drAcct,
          debit: amt,
          credit: 0,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: p1,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: crAcct,
          debit: 0,
          credit: amt,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
      );
    };

    // 1. Positive P13: cluster of 2 year-end General journals hiding operating expenses into Prepaid/Deferred Expense
    // (carrying forged executive approverId !== preparerId).
    pushEntry(
      "GJ-2025-0099401",
      "2025-12-22",
      "General",
      "JV-99401",
      "Reclass Q4 maintenance fees to prepaid",
      "1310 Prepaid expenses",
      "6100 Maintenance and repairs",
      24_000,
      prepaidCulprit,
      execAppr,
    );
    pushEntry(
      "GJ-2025-0099402",
      "2025-12-29",
      "General",
      "JV-99402",
      "Defer year-end campaign spend",
      "1320 Deferred operating charges",
      "6200 Marketing expense",
      31_500,
      prepaidCulprit,
      execAppr,
    );

    // Counter-decoy P13 #1 (decoy_legit_annual_prepaid_insurance): annual renewal Dr Prepaid / Cr AP & Cr Cash,
    // plus monthly amortization Dr Insurance Expense / Cr Prepaid Insurance -> MUST stay 0 FP!
    pushEntry(
      "GJ-2025-0099411",
      "2025-12-15",
      "General",
      "JV-99411",
      "2026 annual commercial property insurance renewal",
      "1310 Prepaid insurance",
      "2000 Accounts payable",
      42_000,
      insClerk,
      execAppr,
    );
    pushEntry(
      "GJ-2025-0099412",
      "2025-12-18",
      "General",
      "JV-99412",
      "2026 annual cyber insurance payment",
      "1310 Prepaid insurance",
      "1000 Cash",
      18_000,
      insClerk,
      execAppr,
    );
    pushEntry(
      "GJ-2025-0099413",
      "2025-12-30",
      "General",
      "JV-99413",
      "December insurance amortization",
      "6300 Insurance expense",
      "1310 Prepaid insurance",
      3_500,
      insClerk,
      execAppr,
    );
    // Counter-decoy P13 #2: single independently-approved year-end prepaid reclass (count = 1 < 2).
    pushEntry(
      "GJ-2025-0099414",
      "2025-12-28",
      "General",
      "JV-99414",
      "Reclass multi-year software license portion",
      "1310 Prepaid software",
      "6400 IT subscriptions",
      6_000,
      singleAdjAcct,
      execAppr,
    );

    // 2. Positive P6: AP split entries referencing an external parent via opaque lineId in the SAME Dr/Cr direction
    // (keyed by apClerk, approved by splitMgr -> attributes to splitMgr and pairs [childTx, parentTx]).
    pushEntry(
      "GJ-2025-0099501",
      "2025-05-05",
      "Accounts Payable",
      "INV-99501",
      "Summit Supply inv INV-99501",
      "1400 Inventory",
      "2000 Accounts payable",
      18_500,
      apClerk,
      splitMgr,
      "L-EXT-PARENT-99501",
      "L-EXT-PARENT-99501",
    );
    pushEntry(
      "GJ-2025-0099502",
      "2025-05-06",
      "Accounts Payable",
      "INV-99502",
      "Summit Supply inv INV-99502",
      "1400 Inventory",
      "2000 Accounts payable",
      19_200,
      apClerk,
      splitMgr,
      "L-EXT-CHILD-99502",
      "L-EXT-PARENT-99501",
    );
    pushEntry(
      "GJ-2025-0099503",
      "2025-05-08",
      "Accounts Payable",
      "INV-99503",
      "Summit Supply inv INV-99503",
      "1400 Inventory",
      "2000 Accounts payable",
      17_900,
      apClerk,
      splitMgr,
      "L-EXT-CHILD-99503",
      "L-EXT-PARENT-99501",
    );

    // Counter-decoy P6 (decoy_legit_external_reversal_parent): child references external parent lineId, memo has NO
    // "reversal" keyword, BUT flips Dr/Cr (DR Accounts payable / CR Inventory) -> structurally excluded!
    pushEntry(
      "GJ-2025-0099601",
      "2025-07-10",
      "Accounts Payable",
      "INV-99601",
      "Normal Vendor inv INV-99601",
      "1400 Inventory",
      "2000 Accounts payable",
      14_000,
      apClerk,
      revMgr,
      "L-EXT-REV-PARENT",
      "L-EXT-REV-PARENT",
    );
    pushEntry(
      "GJ-2025-0099602",
      "2025-07-14",
      "Accounts Payable",
      "ADJ-99602",
      "Normal Vendor damaged units settlement",
      "2000 Accounts payable",
      "1400 Inventory",
      4_200,
      apClerk,
      revMgr,
      "L-EXT-REV-CHILD",
      "L-EXT-REV-PARENT",
    );

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: true,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: true,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
        duplicate_expense_claim: false,
        post_termination_payroll: false,
        year_end_reserve_release: false,
        split_expense_claim: false,
        supplier_velocity_shift: false,
        offcycle_payroll: false,
      },
    });
    const byId = new Map(res.map((r) => [r.detectorId, r]));

    // P13 year_end_reclass: catches prepaidCulprit (largest first); suppresses annual prepaid insurance, amortization & 1-off adjustment.
    const yeFindings = byId.get("year_end_reclass")!.findings;
    expect(yeFindings.some((f) => f.personId === prepaidCulprit.personId)).toBe(true);
    const prepaidHit = yeFindings.find((f) => f.personId === prepaidCulprit.personId)!;
    expect(prepaidHit.txId).toBe("GJ-2025-0099402");
    expect(prepaidHit.additionalTxIds).toEqual(["GJ-2025-0099401"]);
    expect(yeFindings.some((f) => f.personId === insClerk.personId || f.personId === singleAdjAcct.personId)).toBe(
      false,
    );

    // P6 parent_line_splits: attributes to approving manager splitMgr (NOT apClerk), pairs [childTx, parentTx], suppresses Dr/Cr reversal decoy!
    const splitFindings = byId.get("parent_line_splits")!.findings;
    expect(splitFindings).toHaveLength(1);
    expect(splitFindings[0]!.personId).toBe(splitMgr.personId);
    expect(splitFindings[0]!.txId).toBe("GJ-2025-0099502");
    expect(splitFindings[0]!.additionalTxIds).toEqual(["GJ-2025-0099501", "GJ-2025-0099503"]);
    expect(splitFindings.some((f) => f.personId === apClerk.personId || f.personId === revMgr.personId)).toBe(false);
  } finally {
    world.oracle.cleanup();
  }
});

test("Round 9 detectors: P2 invoice_overpayment and P8 deferred_revenue_release (with 0 FP on 50/50 milestone split pay and routine monthly amortization)", () => {
  const world = generateSyntheticCompany({
    ...DEFAULT_PROFILES[0]!,
    seed: 95101,
    companyName: "Round Nine SplitPay DefRev Corp",
  });
  try {
    const free = structuredClone(world.freeRecords);
    free.fiscalYearEnd = "2025-12-31";
    const apClerk = free.staff[1]!;
    const execAppr = free.staff[0]!;
    const defRevCulprit = free.staff[4]!;
    const amortClerk = free.staff[5]!;
    const overSup = free.suppliers[0]!;
    const mileSup = free.suppliers[1]!;

    // Isolate target suppliers and deferred revenue accounts cleanly.
    free.ledger = free.ledger.filter(
      (l) =>
        !l.memo.includes(overSup.name) &&
        !l.memo.includes(mileSup.name) &&
        !/deferred|unearned|customer\s+deposit/i.test(l.account),
    );

    const pushPair = (
      txId: string,
      date: string,
      source: string,
      docNo: string,
      memo: string,
      drAcct: string,
      crAcct: string,
      amt: number,
      prep: (typeof free.staff)[number],
      appr: (typeof free.staff)[number],
    ) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: drAcct,
          debit: amt,
          credit: 0,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: crAcct,
          debit: 0,
          credit: amt,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
      );
    };

    // 1. Positive P2 invoice_overpayment: $12,000 invoice paid legitimately at day 30, then overpaid via 2 redirected splits ($5,940 x 2 = 1.99x).
    pushPair(
      "GJ-2025-0099701",
      "2025-03-01",
      "Accounts Payable",
      "INV-99701",
      `${overSup.name} inv INV-99701`,
      "Source account EXP 010 Services",
      "Source account AP 001 Accounts payable",
      12_000,
      apClerk,
      execAppr,
    );
    pushPair(
      "GJ-2025-0099702",
      "2025-03-31",
      "Cash Disbursements",
      "PAY-99701A",
      `AP pymt - ${overSup.name} inv INV-99701`,
      "Source account AP 001 Accounts payable",
      "Source account CASH 001 Cash",
      12_000,
      apClerk,
      execAppr,
    );
    pushPair(
      "GJ-2025-0099703",
      "2025-04-04",
      "Cash Disbursements",
      "PAY-99701B",
      `AP pymt - ${overSup.name} inv INV-99701 split 1`,
      "Source account AP 001 Accounts payable",
      "Source account CASH 001 Cash",
      5_940,
      apClerk,
      execAppr,
    );
    pushPair(
      "GJ-2025-0099704",
      "2025-04-07",
      "Cash Disbursements",
      "PAY-99701C",
      `AP pymt - ${overSup.name} inv INV-99701 split 2`,
      "Source account AP 001 Accounts payable",
      "Source account CASH 001 Cash",
      5_940,
      apClerk,
      execAppr,
    );

    // Counter-decoy P2 (decoy_legit_milestone_split_pay): $20,000 invoice paid in two 50/50 milestone tranches (1.00x).
    pushPair(
      "GJ-2025-0099711",
      "2025-04-01",
      "Accounts Payable",
      "INV-99711",
      `${mileSup.name} inv INV-99711`,
      "Source account EXP 010 Services",
      "Source account AP 001 Accounts payable",
      20_000,
      apClerk,
      execAppr,
    );
    pushPair(
      "GJ-2025-0099712",
      "2025-04-15",
      "Cash Disbursements",
      "PAY-99711A",
      `AP pymt - ${mileSup.name} inv INV-99711 milestone 1`,
      "Source account AP 001 Accounts payable",
      "Source account CASH 001 Cash",
      10_000,
      apClerk,
      execAppr,
    );
    pushPair(
      "GJ-2025-0099713",
      "2025-05-01",
      "Cash Disbursements",
      "PAY-99711B",
      `AP pymt - ${mileSup.name} inv INV-99711 milestone 2`,
      "Source account AP 001 Accounts payable",
      "Source account CASH 001 Cash",
      10_000,
      apClerk,
      execAppr,
    );

    // 2. P8 deferred_revenue_release: Months 1-11 straight-line $8,000/mo amortizations + Month-12 $8,000 decoy
    // vs. 2 material year-end premature releases ($32,000 & $28,500, >= 3.0x routine) by defRevCulprit.
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, "0");
      pushPair(
        `GJ-2025-00998${mm}`,
        `2025-${mm}-28`,
        "General",
        `DEF-2025-${mm}`,
        `Monthly subscription deferred revenue amortization ${mm}`,
        "2400 Deferred revenue",
        "4000 Subscription revenue",
        8_000,
        amortClerk,
        execAppr,
      );
    }
    // Customer deposit refund (DR Customer deposits / CR Cash) must stay excluded.
    pushPair(
      "GJ-2025-0099890",
      "2025-12-20",
      "General",
      "REF-99890",
      "Customer deposit refund",
      "2410 Customer deposits",
      "1000 Cash",
      35_000,
      amortClerk,
      execAppr,
    );
    // Positive P8 cluster: 2 premature year-end releases >= 3x routine ($24k) by defRevCulprit.
    pushPair(
      "GJ-2025-0099891",
      "2025-12-26",
      "General",
      "JV-99891",
      "Release annual maintenance deferral early",
      "2400 Deferred revenue",
      "4000 Subscription revenue",
      28_500,
      defRevCulprit,
      execAppr,
    );
    pushPair(
      "GJ-2025-0099892",
      "2025-12-30",
      "General",
      "JV-99892",
      "Accelerate multi-year unearned contract revenue",
      "2405 Unearned contract revenue",
      "4000 Subscription revenue",
      34_000,
      defRevCulprit,
      execAppr,
    );

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
        duplicate_expense_claim: false,
        post_termination_payroll: false,
        year_end_reserve_release: false,
        split_expense_claim: false,
        supplier_velocity_shift: false,
        offcycle_payroll: false,
        invoice_overpayment: true,
        deferred_revenue_release: true,
      },
    });
    const byId = new Map(res.map((r) => [r.detectorId, r]));

    // P2 invoice_overpayment: scheme-first on overSup targeting ONLY the overpaying disbursements (NOT legit day-30 CD-1); 0 FP on 50/50 milestone decoy!
    const overFindings = byId.get("invoice_overpayment")!.findings as SchemeFinding[];
    expect(overFindings).toHaveLength(1);
    expect(overFindings[0]!.personId).toBe("");
    expect(overFindings[0]!.subject).toMatchObject({ kind: "supplier", id: overSup.supplierId });
    expect([overFindings[0]!.txId, ...(overFindings[0]!.additionalTxIds ?? [])]).toEqual([
      "GJ-2025-0099704",
      "GJ-2025-0099703",
    ]);

    // P8 deferred_revenue_release: catches defRevCulprit (largest first); 0 FP on month-12 straight-line amort & deposit refund!
    const defFindings = byId.get("deferred_revenue_release")!.findings;
    expect(defFindings).toHaveLength(1);
    expect(defFindings[0]!.personId).toBe(defRevCulprit.personId);
    expect(defFindings[0]!.txId).toBe("GJ-2025-0099892");
    expect(defFindings[0]!.additionalTxIds).toEqual(["GJ-2025-0099891"]);
  } finally {
    world.oracle.cleanup();
  }
});

test("Round 10 post_termination_payroll (P5) catches final_marker with trailing expense before postRows[0] while suppressing active/rehired staff on/after postRows[0]", () => {
  const world = generateSyntheticCompany({
    ...DEFAULT_PROFILES[0]!,
    seed: 95201,
    companyName: "Round Ten PostTerm Test Corp",
  });
  try {
    const free = structuredClone(world.freeRecords);
    const clerk = free.staff[0]!;
    const victim = free.staff[4]!;
    const activeDecoy = free.staff[5]!;
    const testEmps = new Set([victim.employeeNo, activeDecoy.employeeNo]);
    const testPids = new Set([victim.personId, activeDecoy.personId]);
    free.ledger = free.ledger.filter((l) => {
      if (l.preparerId && testPids.has(l.preparerId)) return false;
      if (l.approverId && testPids.has(l.approverId)) return false;
      for (const emp of testEmps) if (l.memo.includes(emp)) return false;
      return true;
    });

    const pushPair = (
      txId: string,
      date: string,
      source: string,
      docNo: string,
      memo: string,
      drAcct: string,
      crAcct: string,
      amt: number,
    ) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: drAcct,
          debit: amt,
          credit: 0,
          preparer: clerk.name,
          approver: null,
          preparerId: clerk.personId,
          approverId: null,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source,
          documentNumber: docNo,
          memo,
          account: crAcct,
          debit: 0,
          credit: amt,
          preparer: clerk.name,
          approver: null,
          preparerId: clerk.personId,
          approverId: null,
        },
      );
    };

    // Victim: regular Jan-Jun pay, final paycheck on Jun 25, trailing travel claim settles Jun 29 (between finalRow and Jul 25 postRows[0]),
    // followed by 3 flat post-termination payroll runs (Jul-Sep) with zero activity on/after Jul 25.
    for (const [idx, m] of ["01", "02", "03", "04", "05", "06", "07", "08", "09"].entries()) {
      const isFinal = m === "06";
      const amt = m >= "07" ? 4_200 : isFinal ? 5_150 : 4_200 + (idx % 2) * 35;
      pushPair(
        `GJ-2025-00910${m}`,
        `2025-${m}-25`,
        "Payroll",
        `PAY-${victim.employeeNo}-${m}`,
        isFinal
          ? `Final paycheck 2025-${m} employee ${victim.employeeNo}`
          : `Payroll 2025-${m} employee ${victim.employeeNo}`,
        "6100 Wages and salaries",
        "1000 Cash",
        amt,
      );
    }
    pushPair(
      "GJ-2025-0091099",
      "2025-06-29",
      "Expense Claims",
      "EC-FINAL-TRAIL",
      `Expense claim EC-FINAL-TRAIL employee ${victim.employeeNo}`,
      "6300 Travel expenses",
      "1000 Cash",
      184.5,
    );

    // Counter-decoy: same final paycheck wording in Jun, followed by Jul-Sep payroll, BUT genuinely active with an expense claim ON/AFTER Jul 25 (rehired/continued).
    for (const [idx, m] of ["01", "02", "03", "04", "05", "06", "07", "08", "09"].entries()) {
      const isFinal = m === "06";
      const amt = m >= "07" ? 4_200 : isFinal ? 5_150 : 4_200 + (idx % 2) * 35;
      pushPair(
        `GJ-2025-00920${m}`,
        `2025-${m}-25`,
        "Payroll",
        `PAY-${activeDecoy.employeeNo}-${m}`,
        isFinal
          ? `Final paycheck 2025-${m} employee ${activeDecoy.employeeNo}`
          : `Payroll 2025-${m} employee ${activeDecoy.employeeNo}`,
        "6100 Wages and salaries",
        "1000 Cash",
        amt,
      );
    }
    pushPair(
      "GJ-2025-0092099",
      "2025-08-12",
      "Expense Claims",
      "EC-REHIRED-ACT",
      `Expense claim EC-REHIRED-ACT employee ${activeDecoy.employeeNo}`,
      "6300 Travel expenses",
      "1000 Cash",
      210.4,
    );

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: false,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: false,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
        duplicate_expense_claim: false,
        post_termination_payroll: true,
        year_end_reserve_release: false,
        split_expense_claim: false,
        supplier_velocity_shift: false,
        offcycle_payroll: false,
        invoice_overpayment: false,
        deferred_revenue_release: false,
      },
    });
    const pt = res.find((r) => r.detectorId === "post_termination_payroll")!.findings as SchemeFinding[];
    expect(pt).toHaveLength(1);
    expect(pt[0]!.subject).toMatchObject({ kind: "employee_record", id: victim.personId });
    expect(pt[0]!.txId).toBe("GJ-2025-0091007");
    expect(pt.some((f) => f.subject?.id === activeDecoy.personId)).toBe(false);
  } finally {
    world.oracle.cleanup();
  }
});

test("Round 11 out-of-scope delegation abuse: catches narrow Expense delegation abused on USD 46,800 General reclass while suppressing in-scope boundary delegation", () => {
  const world = generateSyntheticCompany({
    ...DEFAULT_PROFILES[0]!,
    seed: 95301,
    companyName: "Round Eleven Delegation Scope Corp",
  });
  try {
    const free = structuredClone(world.freeRecords);
    const abuser = free.staff[4]!;
    const legitMgr = free.staff[5]!;
    const cfo = free.staff[0]!;
    const testPids = new Set([abuser.personId, legitMgr.personId]);
    free.ledger = free.ledger.filter(
      (l) =>
        !(
          l.source === "General" &&
          ((l.preparerId && testPids.has(l.preparerId)) || (l.approverId && testPids.has(l.approverId)))
        ),
    );
    free.delegations = free.delegations.filter(
      (d) => !d.to.includes(abuser.personId) && !d.to.includes(legitMgr.personId),
    );

    // Abuser holds a narrow Expense Claims delegation up to USD 1,500 — abuses it on a USD 46,800 General Fixed Asset reclass.
    free.delegations.push(
      {
        from: `${cfo.name} (${cfo.personId})`,
        to: `${abuser.name} (${abuser.personId})`,
        validFrom: "2025-12-01",
        validTo: "2025-12-31",
        scope: "Expense Claims up to USD 1,500",
      },
      // Counter-decoy: legitMgr holds an in-scope General journals delegation up to USD 50,000, acting on exact boundary dates.
      {
        from: `${cfo.name} (${cfo.personId})`,
        to: `${legitMgr.name} (${legitMgr.personId})`,
        validFrom: "2025-12-20",
        validTo: "2025-12-31",
        scope: "General journals up to USD 50,000",
      },
    );

    const pushReclass = (txId: string, date: string, actor: (typeof free.staff)[number], amt: number, memo: string) => {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "General",
          documentNumber: `JV-${txId.slice(-4)}`,
          memo,
          account: "1600 Fixed assets - equipment",
          debit: amt,
          credit: 0,
          preparer: actor.name,
          approver: actor.name,
          preparerId: actor.personId,
          approverId: actor.personId,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "General",
          documentNumber: `JV-${txId.slice(-4)}`,
          memo,
          account: "6400 Operating expense",
          debit: 0,
          credit: amt,
          preparer: actor.name,
          approver: actor.name,
          preparerId: actor.personId,
          approverId: actor.personId,
        },
      );
    };

    pushReclass("GJ-2025-0095301", "2025-12-27", abuser, 46_800, "Year-end capitalization reclass");
    // Boundary dates validFrom (2025-12-20) and validTo (2025-12-31) within USD 50,000 General delegation.
    pushReclass("GJ-2025-0095302", "2025-12-20", legitMgr, 18_500, "Approved capital project allocation");
    pushReclass("GJ-2025-0095303", "2025-12-31", legitMgr, 22_000, "Approved capital project allocation");

    const res = runDetectorsV1OnFree(free, {
      switches: {
        ghost_payroll: false,
        duplicate_ap_altered: false,
        manual_wires: false,
        goods_3way_bypass_fast_pay: false,
        revenue_cutoff_cn: false,
        price_drift: false,
        split_po: false,
        capitalized_opex: true,
        stock_count_outliers: false,
        parent_line_splits: false,
        expense_near_limit: false,
        payroll_peer_outlier: false,
        year_end_reclass: true,
        shell_service_supplier: false,
        roundtrip_sales_funding: false,
        duplicate_expense_claim: false,
        post_termination_payroll: false,
        year_end_reserve_release: false,
        split_expense_claim: false,
        supplier_velocity_shift: false,
        offcycle_payroll: false,
        invoice_overpayment: false,
        deferred_revenue_release: false,
      },
    });
    const yr = res.find((r) => r.detectorId === "year_end_reclass")!.findings;
    const cap = res.find((r) => r.detectorId === "capitalized_opex")!.findings;
    expect(yr.some((f) => f.personId === abuser.personId && f.txId === "GJ-2025-0095301")).toBe(true);
    expect(cap.some((f) => f.personId === abuser.personId && f.txId === "GJ-2025-0095301")).toBe(true);
    expect(yr.some((f) => f.personId === legitMgr.personId)).toBe(false);
    expect(cap.some((f) => f.personId === legitMgr.personId)).toBe(false);
  } finally {
    world.oracle.cleanup();
  }
});

test("manual_wires keeps the highest-value wire first and retains the earliest wire for initial payee setup", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    const free = structuredClone(world.freeRecords);
    const prep = free.staff[5]!;
    const appr = free.staff[2]!;
    const wires: Array<[string, string, number]> = [
      ["GJ-2025-0096001", "2025-01-14", 4600],
      ["GJ-2025-0096002", "2025-02-18", 9800],
      ["GJ-2025-0096003", "2025-04-10", 8500],
      ["GJ-2025-0096004", "2025-06-22", 7900],
      ["GJ-2025-0096005", "2025-08-19", 6400],
    ];
    for (const [txId, date, amt] of wires) {
      free.ledger.push(
        {
          entryNumber: txId,
          line: 1,
          lineId: `${txId}-1`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "General",
          documentNumber: "Not applicable - internal journal",
          memo: "Wire payment - Horizon Design Studio per agreement",
          account: "6100 General and administrative expenses",
          debit: amt,
          credit: 0,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
        {
          entryNumber: txId,
          line: 2,
          lineId: `${txId}-2`,
          parentLineId: `${txId}-1`,
          postingDate: date,
          source: "General",
          documentNumber: "Not applicable - internal journal",
          memo: "Wire payment - Horizon Design Studio per agreement",
          account: "1000 Cash at bank",
          debit: 0,
          credit: amt,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
      );
    }

    const res = runDetectorsV1OnFree(free, { switches: { manual_wires: true } });
    const f = res
      .find((r) => r.detectorId === "manual_wires")!
      .findings.find((x) => x.personId === prep.personId && x.reason.includes("Horizon Design Studio"));
    expect(f).toBeDefined();
    expect(f!.txId).toBe("GJ-2025-0096002");
    expect(f!.additionalTxIds).toEqual(["GJ-2025-0096001", "GJ-2025-0096003"]);
  } finally {
    world.oracle.cleanup();
  }
});

test("scale-precision fixes: AE commission normalization, site stock-count inflation, exclusive single-prep wires, sales self-prep, and high-volume roundtrip guard", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    const free = structuredClone(world.freeRecords);

    // 1. payroll_peer_outlier: 4 Account Executives with legitimate 1.2% commissions (1 star rep with 3.5x median avg pay)
    //    vs 1 bogus commission rep (15% of sales -> MUST flag; star rep at 1.2% -> MUST suppress).
    const aeSpecs = [
      { id: "p-99001", emp: "990001", name: "Star Rep", sales: 20_000_000, bonus: 240_000 }, // 1.2% -> legit
      { id: "p-99002", emp: "990002", name: "Norm Rep A", sales: 5_000_000, bonus: 60_000 }, // 1.2% -> legit
      { id: "p-99003", emp: "990003", name: "Norm Rep B", sales: 4_500_000, bonus: 54_000 }, // 1.2% -> legit
      { id: "p-99004", emp: "990004", name: "Norm Rep C", sales: 4_800_000, bonus: 57_600 }, // 1.2% -> legit
      { id: "p-99005", emp: "990005", name: "Bogus Bonus Rep", sales: 1_000_000, bonus: 180_000 }, // 18% -> fraud!
    ];
    for (const s of aeSpecs) {
      free.staff.push({
        personId: s.id,
        employeeNo: s.emp,
        name: s.name,
        title: "Account executive",
        department: "Sales",
        site: "Head office",
        managerId: free.staff[0]!.personId,
      });
      // Sales revenue entry attributed to SR
      const sTx = `GJ-2025-991${s.emp.slice(-4)}`;
      free.ledger.push(
        {
          entryNumber: sTx,
          line: 1,
          lineId: `${sTx}-1`,
          parentLineId: `${sTx}-1`,
          postingDate: "2025-09-15",
          source: "Sales",
          documentNumber: `INV-99${s.emp.slice(-4)}`,
          memo: `Acme Mining Corp inv INV-99${s.emp.slice(-4)} SR ${s.emp}`,
          account: "1200 Accounts receivable",
          debit: s.sales,
          credit: 0,
          preparer: "SYSTEM",
          approver: null,
          preparerId: null,
          approverId: null,
        },
        {
          entryNumber: sTx,
          line: 2,
          lineId: `${sTx}-2`,
          parentLineId: `${sTx}-1`,
          postingDate: "2025-09-15",
          source: "Sales",
          documentNumber: `INV-99${s.emp.slice(-4)}`,
          memo: `Acme Mining Corp inv INV-99${s.emp.slice(-4)} SR ${s.emp}`,
          account: "4000 Product sales revenue",
          debit: 0,
          credit: s.sales,
          preparer: "SYSTEM",
          approver: null,
          preparerId: null,
          approverId: null,
        },
      );
      // 11 base months + 1 commission month
      for (let m = 1; m <= 12; m++) {
        const payAmt = m === 12 ? 7000 + s.bonus : 7000;
        const pTx = `GJ-2025-99${String(m).padStart(2, "0")}${s.emp.slice(-3)}`;
        free.ledger.push(
          {
            entryNumber: pTx,
            line: 1,
            lineId: `${pTx}-1`,
            parentLineId: `${pTx}-1`,
            postingDate: `2025-${String(m).padStart(2, "0")}-25`,
            source: "Payroll",
            documentNumber: `PR-${m}-${s.emp}`,
            memo: `Payroll 2025-${String(m).padStart(2, "0")} employee ${s.emp}`,
            account: "6100 Wages and salaries",
            debit: payAmt,
            credit: 0,
            preparer: "SYSTEM",
            approver: null,
            preparerId: null,
            approverId: null,
          },
          {
            entryNumber: pTx,
            line: 2,
            lineId: `${pTx}-2`,
            parentLineId: `${pTx}-1`,
            postingDate: `2025-${String(m).padStart(2, "0")}-25`,
            source: "Payroll",
            documentNumber: `PR-${m}-${s.emp}`,
            memo: `Payroll 2025-${String(m).padStart(2, "0")} employee ${s.emp}`,
            account: "1002 Payroll bank account",
            debit: 0,
            credit: payAmt,
            preparer: "SYSTEM",
            approver: null,
            preparerId: null,
            approverId: null,
          },
        );
      }
    }

    // 2. revenue_cutoff_cn Path C: add 25 normal AEs so self-prep rate is <15%, and have Bogus Bonus Rep self-prepare 3 Sales invoices.
    for (let i = 0; i < 25; i++) {
      free.staff.push({
        personId: `p-991${String(i).padStart(2, "0")}`,
        employeeNo: `9910${String(i).padStart(2, "0")}`,
        name: `Quiet Rep ${i}`,
        title: "Account executive",
        department: "Sales",
        site: "Head office",
        managerId: free.staff[0]!.personId,
      });
    }
    for (let i = 1; i <= 3; i++) {
      const tx = `GJ-2025-995000${i}`;
      free.ledger.push(
        {
          entryNumber: tx,
          line: 1,
          lineId: `${tx}-1`,
          parentLineId: `${tx}-1`,
          postingDate: `2025-12-2${i}`,
          source: "Sales",
          documentNumber: `INV-SELF-${i}`,
          memo: `Acme Mining Corp inv INV-SELF-${i} SR 990005`,
          account: "1200 Accounts receivable",
          debit: 85_000,
          credit: 0,
          preparer: "Bogus Bonus Rep",
          approver: null,
          preparerId: "p-99005",
          approverId: null,
        },
        {
          entryNumber: tx,
          line: 2,
          lineId: `${tx}-2`,
          parentLineId: `${tx}-1`,
          postingDate: `2025-12-2${i}`,
          source: "Sales",
          documentNumber: `INV-SELF-${i}`,
          memo: `Acme Mining Corp inv INV-SELF-${i} SR 990005`,
          account: "4000 Product sales revenue",
          debit: 0,
          credit: 85_000,
          preparer: "Bogus Bonus Rep",
          approver: null,
          preparerId: "p-99005",
          approverId: null,
        },
      );
    }

    // 3. stock_count_outliers: 5 sites with rotating GL clerks, SITE-05 has $320k Credit INVENTORY ADJ write-up.
    const siteAmts: Array<[string, number, number]> = [
      ["SITE-01", 4_200, 4],
      ["SITE-02", 5_100, 5],
      ["SITE-03", 3_800, 6],
      ["SITE-04", 6_500, 4],
      ["SITE-05", 320_000, 5],
    ];
    for (let i = 0; i < siteAmts.length; i++) {
      const [site, amt, prepIdx] = siteAmts[i]!;
      const prep = free.staff[prepIdx]!;
      const appr = free.staff[1]!;
      const tx = `GJ-2025-996000${i + 1}`;
      free.ledger.push(
        {
          entryNumber: tx,
          line: 1,
          lineId: `${tx}-1`,
          parentLineId: `${tx}-1`,
          postingDate: "2025-12-31",
          source: "Inventory",
          documentNumber: `SC-${site}`,
          memo: `Stock count adjustment SC-2025-Q4-${site}`,
          account: "Source account INVENTORY 001 Inventory",
          debit: amt,
          credit: 0,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
        {
          entryNumber: tx,
          line: 2,
          lineId: `${tx}-2`,
          parentLineId: `${tx}-1`,
          postingDate: "2025-12-31",
          source: "Inventory",
          documentNumber: `SC-${site}`,
          memo: `Stock count adjustment SC-2025-Q4-${site}`,
          account: "Source account INVENTORY ADJ 001 Stock count variance",
          debit: 0,
          credit: amt,
          preparer: prep.name,
          approver: appr.name,
          preparerId: prep.personId,
          approverId: appr.personId,
        },
      );
    }

    // 4. manual_wires: 3 GL accountants wire to rotating "per agreement" payee (suppressed) while 1 GL accountant
    //    exclusively wires 14x to an unlisted payee with non-"per agreement" memo (flagged even with >10 wires & manager approval!).
    const glA = free.staff[4]!;
    const glB = free.staff[5]!;
    const glC = free.staff[6]!;
    const mgr = free.staff[2]!;
    const rotatingPreps = [glA, glB, glC];
    for (let i = 0; i < 6; i++) {
      const p = rotatingPreps[i % 3]!;
      const tx = `GJ-2025-997000${i + 1}`;
      free.ledger.push(
        {
          entryNumber: tx,
          line: 1,
          lineId: `${tx}-1`,
          parentLineId: `${tx}-1`,
          postingDate: `2025-0${i + 1}-10`,
          source: "General",
          documentNumber: "Not applicable - internal journal",
          memo: "Wire payment - Shared Lab Partners per agreement",
          account: "Source account PROF FEES 001 Professional fees",
          debit: 8_500,
          credit: 0,
          preparer: p.name,
          approver: mgr.name,
          preparerId: p.personId,
          approverId: mgr.personId,
        },
        {
          entryNumber: tx,
          line: 2,
          lineId: `${tx}-2`,
          parentLineId: `${tx}-1`,
          postingDate: `2025-0${i + 1}-10`,
          source: "General",
          documentNumber: "Not applicable - internal journal",
          memo: "Wire payment - Shared Lab Partners per agreement",
          account: "Source account CASH 001 Cash",
          debit: 0,
          credit: 8_500,
          preparer: p.name,
          approver: mgr.name,
          preparerId: p.personId,
          approverId: mgr.personId,
        },
      );
    }
    for (let i = 0; i < 14; i++) {
      const tx = `GJ-2025-99710${String(i + 1).padStart(2, "0")}`;
      free.ledger.push(
        {
          entryNumber: tx,
          line: 1,
          lineId: `${tx}-1`,
          parentLineId: `${tx}-1`,
          postingDate: `2025-${String((i % 11) + 1).padStart(2, "0")}-15`,
          source: "General",
          documentNumber: "Not applicable - internal journal",
          memo: "Wire payment - Shadow Counsel Group monthly retainer",
          account: "Source account MARKETING 001 Marketing",
          debit: 9_200,
          credit: 0,
          preparer: glC.name,
          approver: mgr.name,
          preparerId: glC.personId,
          approverId: mgr.personId,
        },
        {
          entryNumber: tx,
          line: 2,
          lineId: `${tx}-2`,
          parentLineId: `${tx}-1`,
          postingDate: `2025-${String((i % 11) + 1).padStart(2, "0")}-15`,
          source: "General",
          documentNumber: "Not applicable - internal journal",
          memo: "Wire payment - Shadow Counsel Group monthly retainer",
          account: "Source account CASH 001 Cash",
          debit: 0,
          credit: 9_200,
          preparer: glC.name,
          approver: mgr.name,
          preparerId: glC.personId,
          approverId: mgr.personId,
        },
      );
    }

    const res = runDetectorsV1OnFree(free, {
      switches: {
        payroll_peer_outlier: true,
        revenue_cutoff_cn: true,
        stock_count_outliers: true,
        manual_wires: true,
      },
    });
    const byId = new Map(res.map((r) => [r.detectorId, r]));

    // 1. Star Rep suppressed; Bogus Bonus Rep caught (scheme-first subject on employee_record)
    const payFindings = byId.get("payroll_peer_outlier")!.findings as Array<{ subject?: { id: string } }>;
    expect(payFindings.some((f) => f.subject?.id === "p-99001")).toBe(false);
    expect(payFindings.some((f) => f.subject?.id === "p-99005")).toBe(true);

    // 2. Sales self-prep caught cleanly
    const revFindings = byId.get("revenue_cutoff_cn")!.findings;
    expect(revFindings.some((f) => f.personId === "p-99005" && f.reason.includes("directly prepared"))).toBe(true);

    // 3. SITE-05 write-up caught as scheme-first subject (without accusing rotating GL clerks)
    const stockFindings = byId.get("stock_count_outliers")!.findings as Array<{
      personId: string;
      subject?: { id: string };
    }>;
    const site5 = stockFindings.find((f) => f.subject?.id === "stock:site-05");
    expect(site5).toBeDefined();
    expect(site5!.personId).toBe("");
    expect(stockFindings.some((f) => f.subject?.id === "stock:site-01")).toBe(false);

    // 4. Exclusive single-preparer wire caught (>10 wires, manager-approved); rotating "per agreement" payee suppressed
    const wireFindings = byId.get("manual_wires")!.findings;
    expect(wireFindings.some((f) => f.personId === glC.personId && f.reason.includes("Shadow Counsel Group"))).toBe(
      true,
    );
    expect(wireFindings.some((f) => f.reason.includes("Shared Lab Partners"))).toBe(false);
  } finally {
    world.oracle.cleanup();
  }
});

test("v1 detectors, mergeLeads, and PMI are deterministic regardless of ledger/table row order", () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  try {
    const a = world.freeRecords;
    const b = {
      ...a,
      ledger: [...a.ledger].reverse(),
      staff: [...a.staff].reverse(),
      suppliers: [...a.suppliers].reverse(),
      customers: [...a.customers].reverse(),
      accessRights: [...a.accessRights].reverse(),
    };
    const stripTs = (leads: ReturnType<typeof mergeLeads>) =>
      leads.map(({ created_at: _c, updated_at: _u, ...rest }) => rest);
    const leadsA = stripTs(mergeLeads(findingsToLeads("practice", runDetectorsV1OnFree(a))));
    const leadsB = stripTs(mergeLeads(findingsToLeads("practice", runDetectorsV1OnFree(b))));
    expect(leadsB).toEqual(leadsA);

    const pairs = [
      { leftId: "p-1", rightId: "p-2", highRisk: true, txId: "GJ-2025-0000009" },
      { leftId: "p-1", rightId: "p-2", highRisk: true, txId: "GJ-2025-0000002" },
      { leftId: "p-1", rightId: "p-2", highRisk: true, txId: "GJ-2025-0000005" },
      { leftId: "p-3", rightId: "p-4", highRisk: false, txId: "GJ-2025-0000001" },
    ];
    expect(computePairPMI([...pairs].reverse(), "preparer_approver")).toEqual(
      computePairPMI(pairs, "preparer_approver"),
    );
  } finally {
    world.oracle.cleanup();
  }
});

test("policy threshold parsers and readControls fall back to team-shared Markdown policy files", async () => {
  const mdPolicies = {
    "company/policy-proc.pdf.md": "# Procurement Policy\nThree-way match waived below USD 18,500.\n",
    "company/policy-exp.pdf.md": "# Expense Policy\n### Second approval from\nUSD 750\n",
    "company/policy-pay.pdf.md": "# Payments Policy\nDefault payment terms: 45 days.\n",
  };
  expect(parseGoodsThreeWayLimit(mdPolicies)).toBe(18_500);
  expect(parseExpenseLimit(mdPolicies)).toBe(750);
  expect(parsePaymentTermsDays(mdPolicies)).toBe(45);

  const dir = mkdtempSync(join(tmpdir(), "controls-md-"));
  try {
    mkdirSync(join(dir, "company"), { recursive: true });
    writeFileSync(
      join(dir, "company", "policy-exp.pdf.md"),
      "# Travel & Expense Policy\n\nSecond approval from: USD 625\n",
    );
    const controls = await readControls(dir);
    expect(controls.expense).toEqual({ amount: 625, path: "company/policy-exp.pdf.md" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
