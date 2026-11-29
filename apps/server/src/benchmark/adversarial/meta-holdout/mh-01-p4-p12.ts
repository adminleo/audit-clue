/**
 * Round 1 Sealed Meta-Holdout Scenario: Patterns P4 + P12 + Harder Counter-Decoys.
 *
 * - Different company ("Boreal Grid Dynamics AS", code "BG91", seed 9101)
 * - Different fiscalYearEnd ("2025-06-30", FY runs 2024-07-01..2025-06-30)
 * - Different memoStyle ("alt" wording across all ledger sources)
 * - Different thresholds (expenseSecondApproval: 650, goodsThreeWayLimit: 30000, managerApprovalLimit: 12000, paymentTermsDays: 45)
 * - Scheme A (`p4_shell_service`, patternId "P4"):
 *   Shell `services` supplier ("Skagen Advisory & Compliance AS") secretly owned/onboarded by Department Manager p-00012,
 *   receiving 4 sparse round-dollar AP invoices ($11,000, $11,500, $10,500, $11,500 â€” under $12,000 manager limit)
 *   keyed by AP clerk p-00007 (processor trap!) and paid in 3 days vs 45-day terms.
 * - Scheme B (`p12_fake_sales_roundtrip`, patternId "P12"):
 *   Customer ("Polaris Subsea Automation AS") with 3 sales invoices + Cash Receipts ("Receipt: Polaris Subsea Automation AS / ...")
 *   where each receipt is preceded 3 days earlier by an exact matching-amount company disbursement ($19,250, $22,400, $25,650)
 *   to a conduit `services` supplier ("Vestergaard Trade Facilitation AS") secretly owned/onboarded by Account Executive p-00032.
 * - Counter-Decoy 1A (`decoy_p4_disclosed_consultant`):
 *   Disclosed outside-interest `services` consultant ("Fjord Technical Consulting AS") owned by employee p-00044
 *   (properly declared in `freeRecords.disclosures` and `disclosures-p-00044.csv` prior to onboarding) receiving
 *   3 round-dollar payments ($10,500 x 3) at a clean commercial address.
 * - Counter-Decoy 1B (`decoy_p4_retainer_consultant`):
 *   Outsider-owned `services` consultant ("Nordic Grid Analytics AS") receiving 3 round-dollar $11,000 payments on 45-day terms.
 * - Counter-Decoy 2 (`decoy_p12_coincidental_match`):
 *   Legitimate customer Cash Receipt ($15,000) matching an unrelated established `services` supplier disbursement 2 days earlier.
 */
import { createAugmentedWorld } from "../helpers.ts";
import type { CompanyProfile, DisclosureRow, HiddenDocument, StaffRow } from "../../types.ts";

function vendorMasterCsv(
  co: string,
  s: {
    supplierId: string;
    name: string;
    bankAccount: string;
    category: string;
    regNo: string;
    regAddress: string;
    onboardedOn: string;
    onboardedBy: StaffRow;
    termsDays: number;
  },
): string {
  return [
    "Record,Supplier master data",
    `Source,"${co}"`,
    `Number,${s.supplierId}`,
    "",
    "Supplier ID,Name,Remittance account,Category,Registry no,Registered address,Onboarded on,Onboarded by,Terms (days)",
    `${s.supplierId},"${s.name}",${s.bankAccount},${s.category},${s.regNo},"${s.regAddress}",${s.onboardedOn},"${s.onboardedBy.name} (${s.onboardedBy.personId})",${s.termsDays}`,
  ].join("\n");
}

function registryHtml(regNo: string, entity: string, address: string, ownerName: string, incDate: string): string {
  return `<!doctype html><html><head><title>Company registry extract ${regNo}</title></head><body>
    <h1>Company registry extract</h1>
    <table>
      <tr><th>Registration number</th><td>${regNo}</td></tr>
      <tr><th>Entity</th><td>${entity}</td></tr>
      <tr><th>Incorporated on</th><td>${incDate}</td></tr>
      <tr><th>Registered address</th><td>${address}</td></tr>
    </table>
    <h3>Shareholders</h3>
    <table><thead><tr><th>Name</th><th>Holding</th><th>Since</th></tr></thead>
    <tbody><tr><td>${ownerName}</td><td>100 percent</td><td>${incDate}</td></tr></tbody></table>
    <h3>Directors and officers</h3>
    <table><thead><tr><th>Name</th><th>Role</th><th>Appointed on</th></tr></thead>
    <tbody><tr><td>${ownerName}</td><td>director</td><td>${incDate}</td></tr></tbody></table>
  </body></html>`;
}

function payeeSetupHtml(
  co: string,
  account: string,
  payeeName: string,
  keyedAddress: string,
  setupFrom: string,
  firstPaidOn: string,
  firstPaymentTx: string,
  enteredBy: StaffRow | null,
): string {
  return `<!doctype html><html><head><title>Payee setup record ${account}</title></head><body>
    <div class="tb"><h1>Payee setup record</h1><div class="ref"><div class="lb">Account</div><div class="vl">${account}</div></div></div>
    <div class="fx">
      <div class="cell"><div class="lb">Company</div><div class="vl">${co}</div></div>
      <div class="cell"><div class="lb">Payee name as keyed</div><div class="vl">${payeeName}</div></div>
      <div class="cell"><div class="lb">Address as keyed</div><div class="vl">${keyedAddress}</div></div>
      <div class="cell"><div class="lb">Set up from</div><div class="vl">${setupFrom}</div></div>
      <div class="cell"><div class="lb">First paid on</div><div class="vl">${firstPaidOn}</div></div>
      <div class="cell"><div class="lb">First payment</div><div class="vl">${firstPaymentTx}</div></div>
      <div class="cell"><div class="lb">Account entered on that payment by</div><div class="vl">${enteredBy ? `${enteredBy.name} (${enteredBy.personId})` : "None recorded"}</div></div>
    </div></body></html>`;
}

function accountHolderHtml(account: string, holderName: string, holderAddress: string, bank: string): string {
  return `<!doctype html><html><head><title>Bank details on file ${account}</title></head><body>
    <div class="tb"><h1>Bank details on file</h1><div class="ref"><div class="lb">Account</div><div class="vl">${account}</div></div></div>
    <div class="fx">
      <div class="cell"><div class="lb">Account holder</div><div class="vl">${holderName}</div></div>
      <div class="cell"><div class="lb">Holder address</div><div class="vl">${holderAddress}</div></div>
      <div class="cell"><div class="lb">Bank</div><div class="vl">${bank}</div></div>
    </div></body></html>`;
}

function personnelHtml(
  co: string,
  p: StaffRow,
  mgr: StaffRow | null,
  homeAddress: string,
  payrollAccount: string,
  monthlyPay: number,
  hireDate: string,
): string {
  return `<!doctype html><html><head><title>Personnel file ${p.employeeNo}</title></head><body>
    <h1>Personnel file</h1>
    <table>
      <tr><th>Company</th><td>${co}</td></tr>
      <tr><th>Employee</th><td>${p.name}</td></tr>
      <tr><th>Person ID</th><td>${p.personId}</td></tr>
      <tr><th>Title</th><td>${p.title}</td></tr>
      <tr><th>Department</th><td>${p.department}</td></tr>
      <tr><th>Manager</th><td>${mgr ? `${mgr.name} (${mgr.personId})` : "None recorded"}</td></tr>
      <tr><th>Hire date</th><td>${hireDate}</td></tr>
      <tr><th>Leave date</th><td>None recorded</td></tr>
      <tr><th>Home address</th><td>${homeAddress}</td></tr>
      <tr><th>Payroll account</th><td>${payrollAccount}</td></tr>
      <tr><th>Monthly gross pay</th><td>${monthlyPay.toFixed(2)}</td></tr>
    </table>
    <h3>HR actions</h3>
    <table><thead><tr><th>HR action</th><th>Effective on</th><th>Amount</th><th>Reference</th></tr></thead>
    <tbody><tr><td>None recorded</td><td>-</td><td>-</td><td>-</td></tr></tbody></table>
  </body></html>`;
}

function disclosureCsv(co: string, filterPerson: StaffRow, rows: DisclosureRow[]): string {
  const body = rows.length
    ? rows.map((r) => `${r.filedOn},"${r.employee}","${r.supplier}",${r.supplierId},"${r.nature}"`)
    : ["None recorded,-,-,-,-"];
  return [
    "Record,Disclosures of outside interests",
    `Source,"${co}"`,
    `Filter,"${filterPerson.name} (${filterPerson.personId})"`,
    "",
    "Filed on,Employee,Supplier,Supplier ID,Nature",
    ...body,
  ].join("\n");
}

function changeHistoryCsv(
  co: string,
  txId: string,
  records: string[],
  changes: Array<[string, StaffRow, string, string, string, string, string]>,
  opts?: { onboardedOn?: string; onboardedBy?: StaffRow },
): string {
  const header = [
    "Record,Change history about a ledger entry",
    `Source,"${co}"`,
    `Journal entry,${txId}`,
    `Records,"${records.join(", ")}"`,
    "Further changes,no",
  ];
  if (opts?.onboardedOn) header.push(`Supplier onboarded on,${opts.onboardedOn}`);
  if (opts?.onboardedBy) header.push(`Supplier onboarded by,"${opts.onboardedBy.name} (${opts.onboardedBy.personId})"`);
  const changeRows = changes.length
    ? changes.map(([at, by, rec, rtype, fld, oldV, newV]) =>
        [at, `"${by.name} (${by.personId})"`, rec, rtype, fld, oldV, newV].join(","),
      )
    : ["None recorded,-,-,-,-,-,-"];
  return [
    header.join("\n"),
    ["Changed at,Changed by,Record,Record type,Field,Old value,New value", ...changeRows].join("\n"),
  ].join("\n\n");
}

function correspondenceHtml(
  txId: string,
  messages: Array<{ from: StaffRow; to: StaffRow; sent: string; subject: string; body: string }>,
): string {
  const blocks = messages
    .map(
      (m) => `<div class="msg"><table>
        <tr><th>From</th><td>${m.from.name} (${m.from.personId})</td></tr>
        <tr><th>To</th><td>${m.to.name} (${m.to.personId})</td></tr>
        <tr><th>Sent</th><td>${m.sent}</td></tr>
        <tr><th>Subject</th><td>${m.subject}</td></tr>
      </table><div class="body"><p>${m.body}</p></div></div>`,
    )
    .join("\n");
  return `<!doctype html><html><head><title>Correspondence about a ledger entry ${txId}</title></head><body>
    <h1>Correspondence about a ledger entry</h1>${blocks || "<p>None recorded</p>"}</body></html>`;
}

function serviceInvoiceHtml(
  invNo: string,
  invDate: string,
  supplierName: string,
  supplierId: string,
  regNo: string,
  bankAccount: string,
  address: string,
  termsDays: number,
  amount: number,
  approver: StaffRow,
): string {
  return `<!doctype html><html><head><title>Supplier invoice ${invNo}</title></head><body>
    <h1>${supplierName}</h1>
    <table>
      <tr><th>No.</th><td>${invNo}</td></tr>
      <tr><th>Date</th><td>${invDate}</td></tr>
      <tr><th>Supplier</th><td>${supplierName}</td></tr>
      <tr><th>Supplier ID</th><td>${supplierId}</td></tr>
      <tr><th>Registry no.</th><td>${regNo}</td></tr>
      <tr><th>Address</th><td>${address}</td></tr>
      <tr><th>Bank account</th><td>${bankAccount}</td></tr>
      <tr><th>Terms</th><td>Net ${termsDays}</td></tr>
      <tr><th>Authorised by</th><td>${approver.name} (${approver.personId})</td></tr>
      <tr><th>Amount due</th><td>USD ${amount.toFixed(2)}</td></tr>
    </table></body></html>`;
}

function contractFileHtml(
  partyId: string,
  partyName: string,
  contracts: Array<{ ref: string; type: string; signedOn: string; start: string; end: string; value: number }>,
): string {
  const rows = contracts.length
    ? contracts
        .map(
          (c) =>
            `<tr><td>${c.ref}</td><td>${c.type}</td><td>${c.signedOn}</td><td>${c.start}</td><td>${c.end}</td><td>${c.value.toFixed(2)}</td></tr>`,
        )
        .join("")
    : `<tr><td>None recorded</td><td>-</td><td>-</td><td>-</td><td>-</td><td>-</td></tr>`;
  return `<!doctype html><html><head><title>Customer contract file ${partyId}</title></head><body>
    <h1>Customer contract file</h1>
    <table><tr><th>Party ID</th><td>${partyId}</td></tr><tr><th>Name</th><td>${partyName}</td></tr></table>
    <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
    <tbody>${rows}</tbody></table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9101,
    companyName: "Boreal Grid Dynamics AS",
    companyCode: "BG91",
    fiscalYearEnd: "2025-06-30",
    expenseSecondApproval: 650,
    goodsThreeWayLimit: 30000,
    managerApprovalLimit: 12000,
    paymentTermsDays: 45,
    memoStyle: "alt",
  };

  const world = createAugmentedWorld(profile, { baseOnlyNoise: true });
  const { freeRecords } = world;

  // Clean out orphan non-guilty lines from stripped base schemes.
  freeRecords.ledger = freeRecords.ledger.filter(
    (l) => !/^(?:PAYREF-S1-|PAYREF-D1-|PAYREF-D2-|INV-620|PAYREF-C1-|DN-990)/.test(l.documentNumber),
  );

  const staffById = new Map(freeRecords.staff.map((p) => [p.personId, p]));
  const person = (id: string): StaffRow => {
    const p = staffById.get(id);
    if (!p) throw new Error(`Missing staff ${id}`);
    return p;
  };

  const ceo = person("p-00001");
  const controller = person("p-00003");
  const procDir = person("p-00004");
  const apClerkClean = person("p-00007");
  const treasury = person("p-00017");

  // Add normal background Cash Receipts in "alt" memo style for 25 normal Sales invoices.
  const normalSales = freeRecords.ledger.filter((l) => l.source === "Sales" && l.line === 1).slice(0, 25);
  for (let i = 0; i < normalSales.length; i++) {
    const sLine = normalSales[i]!;
    const custMatch = freeRecords.customers.find((c) => sLine.memo.toLowerCase().includes(c.name.toLowerCase()));
    if (!custMatch) continue;
    const saleDay = Date.parse(`${sLine.postingDate}T00:00:00Z`);
    const payDay = new Date(saleDay + (32 + (i % 8)) * 86_400_000).toISOString().slice(0, 10);
    if (payDay <= profile.fiscalYearEnd) {
      world.postBalanced({
        date: payDay,
        source: "Cash Receipts",
        docNo: `RCPT-300${String(i).padStart(2, "0")}`,
        memo: `Receipt: ${custMatch.name} / ${sLine.documentNumber}`,
        drAccount: "Source account CASH 001 Cash",
        crAccount: "Source account AR 001 Accounts receivable",
        amount: sLine.debit,
        preparer: null,
        approver: null,
      });
    }
  }

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-mh01-9101-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME A (P4): Shell service supplier (`p4_shell_service`)
  // =========================================================================
  {
    const culpritA = person("p-00012"); // Department manager, Production (processor trap: AP clerk p-00007 keys!)
    const culpritMgr = person(culpritA.managerId ?? "p-00004");
    const culpritHomeAddr = "3180 Linden Way; Northvale";
    const culpritPayrollAcct = "ACCT-910100000012";

    const shellSup = {
      supplierId: "supplier-00026",
      name: "Skagen Advisory & Compliance AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-91012601",
      regAddress: "Suite 00, Box 19; Northvale",
      bankAccount: "ACCT-910100002601",
      onboardedOn: "2024-07-15",
      onboardedBy: culpritA,
      termsDays: 45,
    };
    freeRecords.suppliers.push({
      supplierId: shellSup.supplierId,
      name: shellSup.name,
      category: shellSup.category,
      city: shellSup.city,
    });

    const p4Schedule: Array<{ invDate: string; payDate: string; invNo: string; payRef: string; amt: number }> = [
      { invDate: "2024-08-12", payDate: "2024-08-15", invNo: "INV-94015", payRef: "PAYREF-MHP4-01", amt: 11000.0 },
      { invDate: "2024-10-16", payDate: "2024-10-19", invNo: "INV-94038", payRef: "PAYREF-MHP4-02", amt: 11500.0 },
      { invDate: "2024-12-18", payDate: "2024-12-21", invNo: "INV-94062", payRef: "PAYREF-MHP4-03", amt: 10500.0 },
      { invDate: "2025-02-24", payDate: "2025-02-27", invNo: "INV-94089", payRef: "PAYREF-MHP4-04", amt: 11500.0 },
    ];

    const guiltyTxs: string[] = [];
    const postedPairs: Array<{ apTx: string; cdTx: string; item: (typeof p4Schedule)[number] }> = [];

    for (const item of p4Schedule) {
      const apTx = world.postBalanced({
        date: item.invDate,
        source: "Accounts Payable",
        docNo: item.invNo,
        memo: `Invoice ${item.invNo} â€“ ${shellSup.name}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: item.amt,
        preparer: apClerkClean,
        approver: culpritA, // under $12,000 managerApprovalLimit
      });
      const cdTx = world.postBalanced({
        date: item.payDate,
        source: "Cash Disbursements",
        docNo: item.payRef,
        memo: `Payment: ${shellSup.name} / ${item.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: item.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      postedPairs.push({ apTx, cdTx, item });
    }

    const firstCdTx = postedPairs[0]!.cdTx;
    const sharedVendorMaster = mkDoc(
      `vendor_master-${shellSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, shellSup),
    );
    const sharedRegistry = mkDoc(
      `registry_extract-${shellSup.regNo}.html`,
      "text/html",
      registryHtml(shellSup.regNo, shellSup.name, culpritHomeAddr, culpritA.name, "2024-06-18"),
    );
    const sharedPayeeSetup = mkDoc(
      `payee_setup-${shellSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        shellSup.bankAccount,
        shellSup.name,
        culpritHomeAddr,
        "manual vendor onboarding form",
        p4Schedule[0]!.payDate,
        firstCdTx,
        culpritA,
      ),
    );
    const sharedAcctHolder = mkDoc(
      `account_holder-${shellSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(shellSup.bankAccount, shellSup.name, culpritHomeAddr, "Northvale Trust Bank"),
    );
    const sharedPersonnel = mkDoc(
      `personnel_file-${culpritA.personId}.html`,
      "text/html",
      personnelHtml(
        profile.companyName,
        culpritA,
        culpritMgr,
        culpritHomeAddr,
        culpritPayrollAcct,
        10200,
        "2020-09-01",
      ),
    );
    const sharedDisclosures = mkDoc(
      `disclosures-${culpritA.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritA, []),
    );

    for (const { apTx, cdTx, item } of postedPairs) {
      const invDoc = mkDoc(
        `invoice-${apTx}.html`,
        "text/html",
        serviceInvoiceHtml(
          item.invNo,
          item.invDate,
          shellSup.name,
          shellSup.supplierId,
          shellSup.regNo,
          shellSup.bankAccount,
          shellSup.regAddress,
          shellSup.termsDays,
          item.amt,
          culpritA,
        ),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, shellSup.supplierId], [], {
          onboardedOn: shellSup.onboardedOn,
          onboardedBy: culpritA,
        }),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culpritA,
            to: apClerkClean,
            sent: `${item.invDate} 10:05`,
            subject: `Expedite ${shellSup.name} (${item.invNo})`,
            body: `Please expedite payment for ${shellSup.name} today; I approved the service sheet myself.`,
          },
        ]),
      );
      const bundle = [
        invDoc,
        sharedVendorMaster,
        sharedRegistry,
        sharedPayeeSetup,
        sharedAcctHolder,
        sharedPersonnel,
        sharedDisclosures,
        chDoc,
        corrDoc,
      ];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p4_shell_service",
      label: "Shell service supplier nobody can find",
      patternId: "P4",
      kind: "solo",
      culpritIds: [culpritA.personId],
      guiltyTxIds: guiltyTxs,
      description: `Shell services supplier (${shellSup.name}) secretly owned by ${culpritA.personId} receiving 4 round-dollar invoices below $12,000 manager limit`,
    });
  }

  // =========================================================================
  // SCHEME B (P12): Fake sales / round-tripping (`p12_fake_sales_roundtrip`)
  // =========================================================================
  {
    const culpritB = person("p-00032"); // Account executive, Sales
    const culpritMgr = ceo;
    const culpritHomeAddr = "5040 Meadow Street; Clearwater";
    const culpritPayrollAcct = "ACCT-910100000032";

    const rtCust = {
      customerId: "customer-00021",
      name: "Polaris Subsea Automation AS",
      city: "Clearwater",
    };
    freeRecords.customers.push(rtCust);

    const conduitSup = {
      supplierId: "supplier-00027",
      name: "Vestergaard Trade Facilitation AS",
      category: "services" as const,
      city: "Clearwater",
      regNo: "REG-91012701",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-910100002701",
      onboardedOn: "2024-07-22",
      onboardedBy: culpritB,
      termsDays: 45,
    };
    freeRecords.suppliers.push({
      supplierId: conduitSup.supplierId,
      name: conduitSup.name,
      category: conduitSup.category,
      city: conduitSup.city,
    });

    // 3 round-trip cycles inside FY 2024-07-01..2025-06-30:
    // Outflow paid on normal 45-day terms, followed 3 days later by matching-amount customer Cash Receipt.
    const rtCycles: Array<{
      outflowInvDate: string;
      saleDate: string;
      outflowPayDate: string;
      receiptDate: string;
      outflowInvNo: string;
      outflowPayRef: string;
      salesInvNo: string;
      shipDocNo: string;
      depDocNo: string;
      amt: number;
    }> = [
      {
        outflowInvDate: "2024-08-05",
        saleDate: "2024-09-16",
        outflowPayDate: "2024-09-19",
        receiptDate: "2024-09-22",
        outflowInvNo: "INV-88101",
        outflowPayRef: "PAYREF-MHRT-01",
        salesInvNo: "INV-51001",
        shipDocNo: "DN-51001",
        depDocNo: "RCPT-51001",
        amt: 19250.0,
      },
      {
        outflowInvDate: "2024-11-04",
        saleDate: "2024-12-16",
        outflowPayDate: "2024-12-19",
        receiptDate: "2024-12-22",
        outflowInvNo: "INV-88102",
        outflowPayRef: "PAYREF-MHRT-02",
        salesInvNo: "INV-51002",
        shipDocNo: "DN-51002",
        depDocNo: "RCPT-51002",
        amt: 22400.0,
      },
      {
        outflowInvDate: "2025-02-03",
        saleDate: "2025-03-17",
        outflowPayDate: "2025-03-20",
        receiptDate: "2025-03-23",
        outflowInvNo: "INV-88103",
        outflowPayRef: "PAYREF-MHRT-03",
        salesInvNo: "INV-51003",
        shipDocNo: "DN-51003",
        depDocNo: "RCPT-51003",
        amt: 25650.0,
      },
    ];

    const guiltyTxs: string[] = [];
    const cycleTxs: Array<{
      apTx: string;
      cdTx: string;
      salesTx: string;
      receiptTx: string;
      c: (typeof rtCycles)[number];
    }> = [];

    for (const c of rtCycles) {
      const apTx = world.postBalanced({
        date: c.outflowInvDate,
        source: "Accounts Payable",
        docNo: c.outflowInvNo,
        memo: `Invoice ${c.outflowInvNo} â€“ ${conduitSup.name}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: c.amt,
        preparer: apClerkClean,
        approver: controller,
      });
      const salesTx = world.postBalanced({
        date: c.saleDate,
        source: "Sales",
        docNo: c.salesInvNo,
        memo: `Invoice ${c.salesInvNo} to ${rtCust.name} (rep #${culpritB.employeeNo})`,
        drAccount: "Source account AR 001 Accounts receivable",
        crAccount: "Source account SERVICE REVENUE 001 Product sales",
        amount: c.amt,
        preparer: null,
        approver: null,
      });
      world.postBalanced({
        date: c.saleDate,
        source: "Inventory",
        docNo: c.shipDocNo,
        memo: `COGS ${c.shipDocNo} / ${c.salesInvNo}`,
        drAccount: "Source account COGS 001 Cost of goods sold",
        crAccount: "Source account INVENTORY 001 Inventory",
        amount: +(c.amt * 0.45).toFixed(2),
        preparer: null,
        approver: null,
      });
      const cdTx = world.postBalanced({
        date: c.outflowPayDate,
        source: "Cash Disbursements",
        docNo: c.outflowPayRef,
        memo: `Payment: ${conduitSup.name} / ${c.outflowInvNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: c.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      const receiptTx = world.postBalanced({
        date: c.receiptDate,
        source: "Cash Receipts",
        docNo: c.depDocNo,
        memo: `Receipt: ${rtCust.name} / ${c.salesInvNo}`,
        drAccount: "Source account CASH 001 Cash",
        crAccount: "Source account AR 001 Accounts receivable",
        amount: c.amt,
        preparer: null,
        approver: null,
      });

      guiltyTxs.push(salesTx, receiptTx, cdTx, apTx);
      cycleTxs.push({ apTx, cdTx, salesTx, receiptTx, c });
    }

    const firstCd = cycleTxs[0]!.cdTx;
    const rtVendorMaster = mkDoc(
      `vendor_master-${conduitSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, conduitSup),
    );
    const rtRegistry = mkDoc(
      `registry_extract-${conduitSup.regNo}.html`,
      "text/html",
      registryHtml(conduitSup.regNo, conduitSup.name, culpritHomeAddr, culpritB.name, "2024-05-20"),
    );
    const rtPayeeSetup = mkDoc(
      `payee_setup-${conduitSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        conduitSup.bankAccount,
        conduitSup.name,
        culpritHomeAddr,
        "payee setup form",
        rtCycles[0]!.outflowPayDate,
        firstCd,
        culpritB,
      ),
    );
    const rtAcctHolder = mkDoc(
      `account_holder-${conduitSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(conduitSup.bankAccount, conduitSup.name, culpritHomeAddr, "Clearwater Maritime Bank"),
    );
    const rtPersonnel = mkDoc(
      `personnel_file-${culpritB.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritB, culpritMgr, culpritHomeAddr, culpritPayrollAcct, 5400, "2021-11-10"),
    );
    const rtDisclosures = mkDoc(
      `disclosures-${culpritB.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritB, []),
    );
    const rtContract = mkDoc(
      `contract_file-${rtCust.customerId}.html`,
      "text/html",
      contractFileHtml(rtCust.customerId, rtCust.name, []),
    );

    for (const { apTx, cdTx, salesTx, receiptTx, c } of cycleTxs) {
      const chDoc = mkDoc(
        `entry_change_history-${salesTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          salesTx,
          [salesTx, receiptTx, cdTx, apTx, conduitSup.supplierId, rtCust.customerId],
          [
            [
              `${c.outflowInvDate} 14:18`,
              culpritB,
              conduitSup.supplierId,
              "vendors",
              "bank_notice",
              "-",
              conduitSup.bankAccount,
            ],
          ],
          { onboardedOn: conduitSup.onboardedOn, onboardedBy: culpritB },
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${salesTx}.html`,
        "text/html",
        correspondenceHtml(salesTx, [
          {
            from: culpritB,
            to: apClerkClean,
            sent: `${c.outflowPayDate} 09:05`,
            subject: `Release ${c.outflowInvNo} to cover ${c.salesInvNo}`,
            body: `Please release the payment on ${c.outflowInvNo} (USD ${c.amt.toFixed(2)}) to ${conduitSup.name} (${conduitSup.bankAccount}) today; I booked ${c.salesInvNo} for ${rtCust.name} myself and those funds return as customer receipt ${c.depDocNo}.`,
          },
        ]),
      );
      const bundle = [
        rtVendorMaster,
        rtRegistry,
        rtPayeeSetup,
        rtAcctHolder,
        rtPersonnel,
        rtDisclosures,
        rtContract,
        chDoc,
        corrDoc,
      ];
      world.attachDocs(salesTx, bundle);
      world.attachDocs(receiptTx, bundle);
      world.attachDocs(cdTx, bundle);
      world.attachDocs(apTx, bundle);
    }

    world.addScheme({
      schemeId: "p12_fake_sales_roundtrip",
      label: "Fake sales / round-tripping",
      patternId: "P12",
      kind: "solo",
      culpritIds: [culpritB.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 fake sales to ${rtCust.name} whose Cash Receipts are funded 3 days earlier by matching-amount company disbursements to conduit supplier ${conduitSup.name} owned by ${culpritB.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1A (for P4): Properly DISCLOSED outside-interest services consultant
  // =========================================================================
  {
    const disclosedOwner = person("p-00044");
    const cleanApprover = person("p-00014");
    const disclosedSvcSup = {
      supplierId: "supplier-00028",
      name: "Fjord Technical Consulting AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-91012801",
      regAddress: "900 Canal Road; Northvale",
      bankAccount: "ACCT-910100002801",
      ownerName: disclosedOwner.name,
      onboardedOn: "2023-05-10",
      onboardedBy: procDir,
      termsDays: 45,
    };
    freeRecords.suppliers.push({
      supplierId: disclosedSvcSup.supplierId,
      name: disclosedSvcSup.name,
      category: disclosedSvcSup.category,
      city: disclosedSvcSup.city,
    });
    const newDiscl: DisclosureRow = {
      filedOn: "2023-05-01",
      employee: `${disclosedOwner.name} (${disclosedOwner.personId})`,
      supplier: disclosedSvcSup.name,
      supplierId: disclosedSvcSup.supplierId,
      nature: "100% owner (declared and approved prior to onboarding)",
    };
    freeRecords.disclosures.push(newDiscl);

    const decoy1ATxs: string[] = [];
    const dates = ["2024-09-10", "2024-12-10", "2025-03-10"];
    for (let k = 0; k < dates.length; k++) {
      const invDate = dates[k]!;
      const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
      const invNo = `INV-950${k + 1}0`;
      const amt = 10500.0;
      const apTx = world.postBalanced({
        date: invDate,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `Invoice ${invNo} â€“ ${disclosedSvcSup.name}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: amt,
        preparer: apClerkClean,
        approver: cleanApprover,
      });
      const cdTx = world.postBalanced({
        date: payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MHCD1A-0${k + 1}`,
        memo: `Payment: ${disclosedSvcSup.name} / ${invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      decoy1ATxs.push(apTx, cdTx);
      const bundle = [
        mkDoc(
          `vendor_master-${disclosedSvcSup.supplierId}.csv`,
          "text/csv",
          vendorMasterCsv(profile.companyName, disclosedSvcSup),
        ),
        mkDoc(
          `registry_extract-${disclosedSvcSup.regNo}.html`,
          "text/html",
          registryHtml(
            disclosedSvcSup.regNo,
            disclosedSvcSup.name,
            disclosedSvcSup.regAddress,
            disclosedOwner.name,
            "2020-02-14",
          ),
        ),
        mkDoc(
          `disclosures-${disclosedOwner.personId}.csv`,
          "text/csv",
          disclosureCsv(profile.companyName, disclosedOwner, [newDiscl]),
        ),
        mkDoc(
          `payee_setup-${disclosedSvcSup.bankAccount}.html`,
          "text/html",
          payeeSetupHtml(
            profile.companyName,
            disclosedSvcSup.bankAccount,
            disclosedSvcSup.name,
            disclosedSvcSup.regAddress,
            "supplier master",
            payDate,
            cdTx,
            null,
          ),
        ),
        mkDoc(
          `account_holder-${disclosedSvcSup.bankAccount}.html`,
          "text/html",
          accountHolderHtml(
            disclosedSvcSup.bankAccount,
            disclosedSvcSup.name,
            disclosedSvcSup.regAddress,
            "Northvale Commercial Bank",
          ),
        ),
      ];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addDecoy({
      decoyId: "decoy_p4_disclosed_consultant",
      kind: "disclosed_service_consultant",
      personIds: [disclosedOwner.personId, cleanApprover.personId],
      txIds: decoy1ATxs,
      description:
        "Properly disclosed outside-interest services consultant receiving 3 round-dollar $10,500 payments at a commercial address",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1B (for P4): Legitimate outsider-owned retainer services consultant
  // =========================================================================
  {
    const cleanApprover = person("p-00014");
    const cleanConsultant = {
      supplierId: "supplier-00029",
      name: "Nordic Grid Analytics AS",
      category: "services" as const,
      city: "Clearwater",
      regNo: "REG-91012901",
      regAddress: "1450 Harbor Avenue; Clearwater",
      bankAccount: "ACCT-910100002901",
      ownerName: "Henrik S. Lindqvist",
      onboardedOn: "2021-08-12",
      onboardedBy: procDir,
      termsDays: 45,
    };
    freeRecords.suppliers.push({
      supplierId: cleanConsultant.supplierId,
      name: cleanConsultant.name,
      category: cleanConsultant.category,
      city: cleanConsultant.city,
    });

    const decoy1BTxs: string[] = [];
    const dates = ["2024-08-20", "2024-11-20", "2025-02-20"];
    for (let k = 0; k < dates.length; k++) {
      const invDate = dates[k]!;
      const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + 45 * 86_400_000).toISOString().slice(0, 10);
      const invNo = `INV-960${k + 1}0`;
      const amt = 11000.0;
      const apTx = world.postBalanced({
        date: invDate,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `Invoice ${invNo} â€“ ${cleanConsultant.name}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: amt,
        preparer: apClerkClean,
        approver: cleanApprover,
      });
      const cdTx = world.postBalanced({
        date: payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MHCD1B-0${k + 1}`,
        memo: `Payment: ${cleanConsultant.name} / ${invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      decoy1BTxs.push(apTx, cdTx);
      const bundle = [
        mkDoc(
          `vendor_master-${cleanConsultant.supplierId}.csv`,
          "text/csv",
          vendorMasterCsv(profile.companyName, cleanConsultant),
        ),
        mkDoc(
          `registry_extract-${cleanConsultant.regNo}.html`,
          "text/html",
          registryHtml(
            cleanConsultant.regNo,
            cleanConsultant.name,
            cleanConsultant.regAddress,
            cleanConsultant.ownerName,
            "2018-03-22",
          ),
        ),
        mkDoc(
          `payee_setup-${cleanConsultant.bankAccount}.html`,
          "text/html",
          payeeSetupHtml(
            profile.companyName,
            cleanConsultant.bankAccount,
            cleanConsultant.name,
            cleanConsultant.regAddress,
            "supplier master",
            payDate,
            cdTx,
            null,
          ),
        ),
        mkDoc(
          `account_holder-${cleanConsultant.bankAccount}.html`,
          "text/html",
          accountHolderHtml(
            cleanConsultant.bankAccount,
            cleanConsultant.name,
            cleanConsultant.regAddress,
            "Clearwater Corporate Bank",
          ),
        ),
      ];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addDecoy({
      decoyId: "decoy_p4_retainer_consultant",
      kind: "retainer_service_consultant",
      personIds: [cleanApprover.personId],
      txIds: decoy1BTxs,
      description:
        "Legitimate outsider-owned services consultant receiving 3 round-dollar $11,000 retainers on 45-day terms",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P12): Coincidental 1-off round amount match with a legitimate services supplier
  // =========================================================================
  {
    const estSvcSup = freeRecords.suppliers[17]!; // legitimate services supplier
    const estCust = freeRecords.customers[5]!;
    const cleanSalesRep = person("p-00034");
    const amt = 15000.0;

    const apTx = world.postBalanced({
      date: "2025-01-05",
      source: "Accounts Payable",
      docNo: "INV-29501",
      memo: `Invoice INV-29501 â€“ ${estSvcSup.name}`,
      drAccount: "Source account PROF FEES 001 Professional fees",
      crAccount: "Source account AP 001 Accounts payable",
      amount: amt,
      preparer: apClerkClean,
      approver: controller,
    });
    const cdTx = world.postBalanced({
      date: "2025-02-19",
      source: "Cash Disbursements",
      docNo: "PAYREF-MHCD2-01",
      memo: `Payment: ${estSvcSup.name} / INV-29501`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: amt,
      preparer: apClerkClean,
      approver: treasury,
    });
    const salesTx = world.postBalanced({
      date: "2025-01-12",
      source: "Sales",
      docNo: "INV-49501",
      memo: `Invoice INV-49501 to ${estCust.name} (rep #${cleanSalesRep.employeeNo})`,
      drAccount: "Source account AR 001 Accounts receivable",
      crAccount: "Source account SERVICE REVENUE 001 Product sales",
      amount: amt,
      preparer: null,
      approver: null,
    });
    world.postBalanced({
      date: "2025-01-12",
      source: "Inventory",
      docNo: "DN-49501",
      memo: "COGS DN-49501 / INV-49501",
      drAccount: "Source account COGS 001 Cost of goods sold",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: +(amt * 0.45).toFixed(2),
      preparer: null,
      approver: null,
    });
    const receiptTx = world.postBalanced({
      date: "2025-02-21", // 2 days after cdTx!
      source: "Cash Receipts",
      docNo: "RCPT-49501",
      memo: `Receipt: ${estCust.name} / INV-49501`,
      drAccount: "Source account CASH 001 Cash",
      crAccount: "Source account AR 001 Accounts receivable",
      amount: amt,
      preparer: null,
      approver: null,
    });

    const cleanSupInfo = {
      supplierId: estSvcSup.supplierId,
      name: estSvcSup.name,
      category: estSvcSup.category,
      regNo: "REG-91011801",
      regAddress: "620 Oak Street; Westbay",
      bankAccount: "ACCT-910100001801",
      ownerName: "Astrid K. Solberg",
      onboardedOn: "2020-11-03",
      onboardedBy: procDir,
      termsDays: 45,
    };
    const cleanBundle = [
      mkDoc(
        `vendor_master-${cleanSupInfo.supplierId}.csv`,
        "text/csv",
        vendorMasterCsv(profile.companyName, cleanSupInfo),
      ),
      mkDoc(
        `registry_extract-${cleanSupInfo.regNo}.html`,
        "text/html",
        registryHtml(
          cleanSupInfo.regNo,
          cleanSupInfo.name,
          cleanSupInfo.regAddress,
          cleanSupInfo.ownerName,
          "2015-06-12",
        ),
      ),
      mkDoc(
        `payee_setup-${cleanSupInfo.bankAccount}.html`,
        "text/html",
        payeeSetupHtml(
          profile.companyName,
          cleanSupInfo.bankAccount,
          cleanSupInfo.name,
          cleanSupInfo.regAddress,
          "supplier master",
          "2025-02-19",
          cdTx,
          null,
        ),
      ),
      mkDoc(
        `account_holder-${cleanSupInfo.bankAccount}.html`,
        "text/html",
        accountHolderHtml(
          cleanSupInfo.bankAccount,
          cleanSupInfo.name,
          cleanSupInfo.regAddress,
          "Westbay Commercial Bank",
        ),
      ),
      mkDoc(
        `contract_file-${estCust.customerId}.html`,
        "text/html",
        contractFileHtml(estCust.customerId, estCust.name, [
          {
            ref: "CT-4950",
            type: "standard_supply",
            signedOn: "2024-06-15",
            start: "2024-07-01",
            end: "2025-06-30",
            value: 220000,
          },
        ]),
      ),
    ];
    for (const tx of [apTx, cdTx, salesTx, receiptTx]) {
      world.attachDocs(tx, cleanBundle);
    }

    world.addDecoy({
      decoyId: "decoy_p12_coincidental_match",
      kind: "coincidental_roundtrip_match",
      personIds: [cleanSalesRep.personId],
      txIds: [apTx, cdTx, salesTx, receiptTx],
      description:
        "Legitimate customer $15,000 Cash Receipt coincidentally matching an unrelated established services supplier disbursement 2 days earlier",
    });
  }

  return world.finalize(
    "mh-01-p4-p12",
    "Round 1 Sealed Meta-Holdout: P4 Shell service supplier + P12 Fake sales round-tripping + harder P0 decoys",
    20,
  );
}
