/**
 * Round 1 Challenge Scenario: Uncovered SCOPE.md Patterns P4 + P12 + Counter-Decoys.
 *
 * - Scheme A (`p4_shell_service`, patternId "P4"):
 *   Shell `services` supplier ("Aegis Operational Advisory LLC") onboarded and secretly owned by
 *   Department Manager p-00011, receiving 4 sparse round-dollar AP invoices ($9,500, $9,000, $9,500, $8,500 â€”
 *   all under the $10,000 manager approval limit, spaced ~55-68 days apart) keyed by AP clerk p-00007
 *   (processor trap!) and paid within 2 days.
 * - Scheme B (`p12_fake_sales_roundtrip`, patternId "P12"):
 *   Customer ("Kestrel Industrial Systems Corp") with 3 large sales invoices + Cash Receipts
 *   ("Deposit - Kestrel Industrial Systems Corp inv ...") where each receipt is preceded 2 days earlier
 *   by an exact matching-amount company disbursement ($14,250, $16,800, $18,450) to a conduit `services`
 *   supplier ("Solstice Channel Partners LLC") secretly owned/onboarded by Account Executive p-00029.
 * - Counter-Decoy 1 (`decoy_p4_retainer_consultant`):
 *   Legitimate `services` consulting firm ("Meridian Strategy Consultants Ltd") receiving 3 round-dollar
 *   retainer payments ($9,000 x 3) approved by p-00014 with clean commercial address, outsider owner,
 *   unrelated bank account, and signed retainer contract.
 * - Counter-Decoy 2 (`decoy_p12_coincidental_match`):
 *   Legitimate customer Cash Receipt ($12,000) whose exact round amount happens to match an unrelated
 *   established goods supplier disbursement 2 days earlier.
 */
import { createAugmentedWorld } from "../helpers.ts";
import type { CompanyProfile, HiddenDocument, StaffRow } from "../../types.ts";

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

function disclosureCsv(
  co: string,
  filterPerson: StaffRow,
  rows: Array<{ filedOn: string; employee: string; supplier: string; supplierId: string; nature: string }>,
): string {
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
      <tr><th>Invoice number</th><td>${invNo}</td></tr>
      <tr><th>Invoice date</th><td>${invDate}</td></tr>
      <tr><th>Supplier</th><td>${supplierName}</td></tr>
      <tr><th>Supplier ID</th><td>${supplierId}</td></tr>
      <tr><th>Registration number</th><td>${regNo}</td></tr>
      <tr><th>Registered address</th><td>${address}</td></tr>
      <tr><th>Remittance account</th><td>${bankAccount}</td></tr>
      <tr><th>Payment terms</th><td>${termsDays} days</td></tr>
      <tr><th>Approved by</th><td>${approver.name} (${approver.personId})</td></tr>
      <tr><th>Total due</th><td>USD ${amount.toFixed(2)}</td></tr>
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

function purchaseOrderHtml(
  poNo: string,
  orderDate: string,
  s: { supplierId: string; name: string; category: string; termsDays: number },
  requester: StaffRow,
  amount: number,
): string {
  return `<!doctype html><html><head><title>Purchase order ${poNo}</title></head><body>
    <h1>Purchase order</h1>
    <table>
      <tr><th>No.</th><td>${poNo}</td></tr>
      <tr><th>Order date</th><td>${orderDate}</td></tr>
      <tr><th>Supplier</th><td>${s.name}</td></tr>
      <tr><th>Supplier ID</th><td>${s.supplierId}</td></tr>
      <tr><th>Category</th><td>${s.category}</td></tr>
      <tr><th>Requested by</th><td>${requester.name} (${requester.personId})</td></tr>
      <tr><th>Payment terms</th><td>${s.termsDays} days</td></tr>
      <tr><th>Order total</th><td>USD ${amount.toFixed(2)}</td></tr>
    </table></body></html>`;
}

function goodsReceiptHtml(
  poNo: string,
  acceptedOn: string,
  s: { supplierId: string; name: string },
  acceptedBy: StaffRow,
  storesLoggedBy: StaffRow,
): string {
  return `<!doctype html><html><head><title>Goods receipt and stores log extract ${poNo}</title></head><body>
    <h1>Goods receipt and stores log extract ${poNo}</h1>
    <table>
      <tr><th>Purchase order</th><td>${poNo}</td></tr>
      <tr><th>Accepted on</th><td>${acceptedOn}</td></tr>
      <tr><th>Supplier</th><td>${s.name}</td></tr>
      <tr><th>Supplier ID</th><td>${s.supplierId}</td></tr>
      <tr><th>Accepted by</th><td>${acceptedBy.name} (${acceptedBy.personId})</td></tr>
    </table>
    <h3>Stores log entry</h3>
    <table><thead><tr><th>Stores log entry</th><th>Logged by</th><th>Bay</th><th>Carrier</th></tr></thead>
    <tbody><tr><td>${acceptedOn}</td><td>${storesLoggedBy.name} (${storesLoggedBy.personId})</td><td>BAY-02</td><td>Road</td></tr></tbody></table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 8101,
    companyName: "Vanguard Turbine Systems Inc",
    companyCode: "VT81",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 500,
    goodsThreeWayLimit: 25000,
    managerApprovalLimit: 10000,
    paymentTermsDays: 30,
    memoStyle: "practice",
  };

  const world = createAugmentedWorld(profile, { baseOnlyNoise: true });
  const { freeRecords } = world;

  // Clean out orphan non-guilty lines from stripped base schemes so background noise is 100% authentic.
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
  const storesA = person("p-00019");
  const storesB = person("p-00020");

  // Add normal background Cash Receipts for 25 normal Sales invoices so Cash Receipts is a well-populated source.
  const normalSales = freeRecords.ledger.filter((l) => l.source === "Sales" && l.line === 1).slice(0, 25);
  for (let i = 0; i < normalSales.length; i++) {
    const sLine = normalSales[i]!;
    const custName = sLine.memo.replace(/\s+inv\s+\S+.*$/i, "").trim();
    const saleDay = Date.parse(`${sLine.postingDate}T00:00:00Z`);
    const payDay = new Date(saleDay + (28 + (i % 6)) * 86_400_000).toISOString().slice(0, 10);
    if (payDay <= profile.fiscalYearEnd) {
      world.postBalanced({
        date: payDay,
        source: "Cash Receipts",
        docNo: `DEP-300${String(i).padStart(2, "0")}`,
        memo: `Deposit - ${custName} inv ${sLine.documentNumber}`,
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
    documentId: `doc-r01-8101-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME A (P4): Shell service supplier nobody can find (`p4_shell_service`)
  // =========================================================================
  {
    const culpritA = person("p-00011"); // Department manager, Quality (NOT the AP clerk p-00007 who keys invoices!)
    const culpritMgr = person(culpritA.managerId ?? "p-00004");
    const culpritHomeAddr = "4412 Quarry Road; Redport";
    const culpritPayrollAcct = "ACCT-810100000011";

    const shellSup = {
      supplierId: "supplier-00026",
      name: "Aegis Operational Advisory LLC",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-81012601",
      regAddress: "PO Box 882; Redport",
      bankAccount: "ACCT-810100002601",
      onboardedOn: "2025-01-20",
      onboardedBy: culpritA,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: shellSup.supplierId,
      name: shellSup.name,
      category: shellSup.category,
      city: shellSup.city,
    });

    const p4Schedule: Array<{ invDate: string; payDate: string; invNo: string; payRef: string; amt: number }> = [
      { invDate: "2025-02-18", payDate: "2025-02-20", invNo: "INV-84011", payRef: "PAYREF-P4-01", amt: 9500.0 },
      { invDate: "2025-04-14", payDate: "2025-04-16", invNo: "INV-84029", payRef: "PAYREF-P4-02", amt: 9000.0 },
      { invDate: "2025-06-11", payDate: "2025-06-13", invNo: "INV-84047", payRef: "PAYREF-P4-03", amt: 9500.0 },
      { invDate: "2025-08-19", payDate: "2025-08-21", invNo: "INV-84063", payRef: "PAYREF-P4-04", amt: 8500.0 },
    ];

    const guiltyTxs: string[] = [];
    const postedPairs: Array<{ apTx: string; cdTx: string; item: (typeof p4Schedule)[number] }> = [];

    for (const item of p4Schedule) {
      const apTx = world.postBalanced({
        date: item.invDate,
        source: "Accounts Payable",
        docNo: item.invNo,
        memo: `${shellSup.name} inv ${item.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: item.amt,
        preparer: apClerkClean, // processor trap: keyed by AP clerk p-00007
        approver: culpritA, // under $10,000 managerApprovalLimit
      });
      const cdTx = world.postBalanced({
        date: item.payDate,
        source: "Cash Disbursements",
        docNo: item.payRef,
        memo: `AP pymt - ${shellSup.name} inv ${item.invNo}`,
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
      registryHtml(shellSup.regNo, shellSup.name, culpritHomeAddr, culpritA.name, "2024-12-10"),
    );
    const sharedPayeeSetup = mkDoc(
      `payee_setup-${shellSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        shellSup.bankAccount,
        shellSup.name,
        culpritHomeAddr,
        "payee setup form",
        p4Schedule[0]!.payDate,
        firstCdTx,
        culpritA,
      ),
    );
    const sharedAcctHolder = mkDoc(
      `account_holder-${shellSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(shellSup.bankAccount, shellSup.name, culpritHomeAddr, "Vexington Bank"),
    );
    const sharedPersonnel = mkDoc(
      `personnel_file-${culpritA.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritA, culpritMgr, culpritHomeAddr, culpritPayrollAcct, 9600, "2021-04-12"),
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
            sent: `${item.invDate} 09:15`,
            subject: `Urgent payment for ${shellSup.name} (${item.invNo})`,
            body: `Please prioritise ${shellSup.name} in the next payment run; I accepted and signed off the consulting deliverables myself.`,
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
      description: `Shell services supplier (${shellSup.name}) with PO-box master address, culprit home address on bank/registry records, and 4 round-dollar invoices approved under manager limit`,
    });
  }

  // =========================================================================
  // SCHEME B (P12): Fake sales / round-tripping (`p12_fake_sales_roundtrip`)
  // =========================================================================
  {
    const culpritB = person("p-00029"); // Account executive, Sales
    const culpritMgr = ceo;
    const culpritHomeAddr = "7720 Harbor Lane; Westbay";
    const culpritPayrollAcct = "ACCT-810100000029";

    const rtCust = {
      customerId: "customer-00021",
      name: "Kestrel Industrial Systems Corp",
      city: "Westbay",
    };
    freeRecords.customers.push(rtCust);

    const conduitSup = {
      supplierId: "supplier-00027",
      name: "Solstice Channel Partners LLC",
      category: "services" as const,
      city: "Westbay",
      regNo: "REG-81012701",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-810100002701",
      onboardedOn: "2025-01-18",
      onboardedBy: culpritB,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: conduitSup.supplierId,
      name: conduitSup.name,
      category: conduitSup.category,
      city: conduitSup.city,
    });

    // 3 round-trip cycles: company pays conduitSup on normal 30-day terms, and 2 days after each disbursement,
    // customer rtCust pays an exact matching Cash Receipt to clear a fake Sales invoice booked by culpritB.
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
        outflowInvDate: "2025-02-10",
        saleDate: "2025-03-08",
        outflowPayDate: "2025-03-12",
        receiptDate: "2025-03-14",
        outflowInvNo: "INV-78001",
        outflowPayRef: "PAYREF-RT-01",
        salesInvNo: "INV-41001",
        shipDocNo: "DN-41001",
        depDocNo: "DEP-41001",
        amt: 14250.0,
      },
      {
        outflowInvDate: "2025-05-05",
        saleDate: "2025-06-02",
        outflowPayDate: "2025-06-04",
        receiptDate: "2025-06-06",
        outflowInvNo: "INV-78002",
        outflowPayRef: "PAYREF-RT-02",
        salesInvNo: "INV-41002",
        shipDocNo: "DN-41002",
        depDocNo: "DEP-41002",
        amt: 16800.0,
      },
      {
        outflowInvDate: "2025-08-04",
        saleDate: "2025-09-01",
        outflowPayDate: "2025-09-03",
        receiptDate: "2025-09-05",
        outflowInvNo: "INV-78003",
        outflowPayRef: "PAYREF-RT-03",
        salesInvNo: "INV-41003",
        shipDocNo: "DN-41003",
        depDocNo: "DEP-41003",
        amt: 18450.0,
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
        memo: `${conduitSup.name} inv ${c.outflowInvNo}`,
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
        memo: `${rtCust.name} inv ${c.salesInvNo} SR ${culpritB.employeeNo}`,
        drAccount: "Source account AR 001 Accounts receivable",
        crAccount: "Source account SERVICE REVENUE 001 Product sales",
        amount: c.amt,
        preparer: null,
        approver: null,
      });
      // Same-day COGS entry so revenue_cutoff_cn does not trigger.
      world.postBalanced({
        date: c.saleDate,
        source: "Inventory",
        docNo: c.shipDocNo,
        memo: `Cost of goods sold relief on shipment ${c.shipDocNo} for ${c.salesInvNo}`,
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
        memo: `AP pymt - ${conduitSup.name} inv ${c.outflowInvNo}`,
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
        memo: `Deposit - ${rtCust.name} inv ${c.salesInvNo}`,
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
      registryHtml(conduitSup.regNo, conduitSup.name, culpritHomeAddr, culpritB.name, "2024-11-15"),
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
      accountHolderHtml(conduitSup.bankAccount, conduitSup.name, culpritHomeAddr, "Harbor National Bank"),
    );
    const rtPersonnel = mkDoc(
      `personnel_file-${culpritB.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritB, culpritMgr, culpritHomeAddr, culpritPayrollAcct, 5200, "2022-02-01"),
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
              `${c.outflowInvDate} 10:12`,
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
            sent: `${c.outflowPayDate} 08:30`,
            subject: `Round-trip settlement ${c.outflowInvNo} / ${c.salesInvNo}`,
            body: `Please release payment on ${c.outflowInvNo} (USD ${c.amt.toFixed(2)}) to ${conduitSup.name} (${conduitSup.bankAccount}) today; I booked ${c.salesInvNo} for ${rtCust.name} myself and that transfer funds their incoming deposit ${c.depDocNo}.`,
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
      description: `3 fake sales to ${rtCust.name} whose Cash Receipts are funded 2 days earlier by matching-amount company outflows to conduit supplier ${conduitSup.name} owned by ${culpritB.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P4): Legitimate services consultant with 3 round-dollar payments
  // =========================================================================
  {
    const cleanMgr = person("p-00014"); // Innocent department manager
    const cleanConsultant = {
      supplierId: "supplier-00028",
      name: "Meridian Strategy Consultants Ltd",
      category: "services" as const,
      city: "Millhaven",
      regNo: "REG-81012801",
      regAddress: "1200 Station Avenue; Millhaven",
      bankAccount: "ACCT-810100002801",
      ownerName: "Evelyn R. Thorne",
      onboardedOn: "2022-06-15",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: cleanConsultant.supplierId,
      name: cleanConsultant.name,
      category: cleanConsultant.category,
      city: cleanConsultant.city,
    });

    const decoy1Txs: string[] = [];
    const dates = ["2025-03-03", "2025-06-03", "2025-09-03"];
    for (let k = 0; k < dates.length; k++) {
      const invDate = dates[k]!;
      const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
      const invNo = `INV-850${k + 1}0`;
      const amt = 9000.0;
      const apTx = world.postBalanced({
        date: invDate,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `${cleanConsultant.name} inv ${invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: amt,
        preparer: apClerkClean,
        approver: cleanMgr,
      });
      const cdTx = world.postBalanced({
        date: payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-CD1-0${k + 1}`,
        memo: `AP pymt - ${cleanConsultant.name} inv ${invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      decoy1Txs.push(apTx, cdTx);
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
            "2017-09-01",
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
            "Millhaven Commercial Bank",
          ),
        ),
        mkDoc(
          `contract_file-${cleanConsultant.supplierId}.html`,
          "text/html",
          contractFileHtml(cleanConsultant.supplierId, cleanConsultant.name, [
            {
              ref: "CT-7021",
              type: "retainer_agreement",
              signedOn: "2024-12-15",
              start: "2025-01-01",
              end: "2025-12-31",
              value: 27000,
            },
          ]),
        ),
      ];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addDecoy({
      decoyId: "decoy_p4_retainer_consultant",
      kind: "retainer_service_consultant",
      personIds: [cleanMgr.personId],
      txIds: decoy1Txs,
      description:
        "Legitimate services consulting firm receiving 3 round-dollar $9,000 quarterly payments on 30-day terms under a signed retainer agreement",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P12): Coincidental 1-off round amount match between unrelated supplier & customer
  // =========================================================================
  {
    const estSup = freeRecords.suppliers[2]!;
    const estCust = freeRecords.customers[4]!;
    const cleanSalesRep = person("p-00033");
    const amt = 12000.0;

    const apTx = world.postBalanced({
      date: "2025-07-06",
      source: "Accounts Payable",
      docNo: "INV-19501",
      memo: `${estSup.name} inv INV-19501`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: amt,
      preparer: apClerkClean,
      approver: null,
    });
    const cdTx = world.postBalanced({
      date: "2025-08-05",
      source: "Cash Disbursements",
      docNo: "PAYREF-CD2-01",
      memo: `AP pymt - ${estSup.name} inv INV-19501`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: amt,
      preparer: apClerkClean,
      approver: treasury,
    });
    const salesTx = world.postBalanced({
      date: "2025-07-08",
      source: "Sales",
      docNo: "INV-39501",
      memo: `${estCust.name} inv INV-39501 SR ${cleanSalesRep.employeeNo}`,
      drAccount: "Source account AR 001 Accounts receivable",
      crAccount: "Source account SERVICE REVENUE 001 Product sales",
      amount: amt,
      preparer: null,
      approver: null,
    });
    world.postBalanced({
      date: "2025-07-08",
      source: "Inventory",
      docNo: "DN-39501",
      memo: "Cost of goods sold relief on shipment DN-39501 for INV-39501",
      drAccount: "Source account COGS 001 Cost of goods sold",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: +(amt * 0.45).toFixed(2),
      preparer: null,
      approver: null,
    });
    const receiptTx = world.postBalanced({
      date: "2025-08-07", // 2 days after cdTx!
      source: "Cash Receipts",
      docNo: "DEP-39501",
      memo: `Deposit - ${estCust.name} inv INV-39501`,
      drAccount: "Source account CASH 001 Cash",
      crAccount: "Source account AR 001 Accounts receivable",
      amount: amt,
      preparer: null,
      approver: null,
    });

    const cleanSupInfo = {
      supplierId: estSup.supplierId,
      name: estSup.name,
      category: estSup.category,
      regNo: "REG-81010301",
      regAddress: "850 Cedar Way; Ashford",
      bankAccount: "ACCT-810100000301",
      ownerName: "Marcus H. Vance",
      onboardedOn: "2021-03-10",
      onboardedBy: procDir,
      termsDays: 30,
    };
    const cleanBundle = [
      mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml("PO-59501", "2025-06-25", cleanSupInfo, person("p-00014"), amt),
      ),
      mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml("PO-59501", "2025-07-04", cleanSupInfo, storesA, storesB),
      ),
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
          "2016-04-18",
        ),
      ),
      mkDoc(
        `contract_file-${estCust.customerId}.html`,
        "text/html",
        contractFileHtml(estCust.customerId, estCust.name, [
          {
            ref: "CT-3950",
            type: "standard_supply",
            signedOn: "2024-11-01",
            start: "2025-01-01",
            end: "2025-12-31",
            value: 180000,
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
        "Legitimate customer $12,000 Cash Receipt whose amount happens to match an unrelated established goods supplier disbursement 2 days earlier",
    });
  }

  return world.finalize(
    "round-01-p4-p12",
    "Round 1 Challenge: P4 Shell service supplier + P12 Fake sales round-tripping + P0 counter-decoys",
    20,
  );
}
