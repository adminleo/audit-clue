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
