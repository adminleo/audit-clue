/**
 * Round 3 Sealed Meta-Holdout Scenario: Track B/C Final-Day Resilience & Hardened Evasions
 * (`unavailable[]` first TWO probes resilience + P3 duplicate expense receipts below threshold + P5 post-termination payroll redirect).
 *
 * - Different company ("Aurelia Marine Propulsion AS", code "AM93", seed 9301)
 * - Different fiscalYearEnd ("2026-03-31", FY runs 2025-04-01..2026-03-31)
 * - Different memoStyle ("alt" wording across all ledger sources)
 * - Different thresholds (expenseSecondApproval: 600, goodsThreeWayLimit: 22000, managerApprovalLimit: 11000, paymentTermsDays: 35)
 *
 * Planted Schemes (3 culprits total):
 * 1. `p1_unavailable_first_probe` (patternId "P1", solo culprit p-00013):
 *    Undisclosed fast-paid goods supplier (`suppliers[21]`) with 4 AP invoices below `goodsThreeWayLimit`
 *    carrying manual approver p-00018 and 2-day fast pay. BOTH the 1st AND 2nd candidate AP entries
 *    (`apTx0`, `apTx1`) are marked `unavailable[]` (0 docs, 0 units charged), while `apTx2` and `apTx3`
 *    carry the complete proof bundle naming secret owner/requester/acceptor p-00013.
 * 2. `p3_duplicate_expense_receipt` (patternId "P3", solo culprit p-00024):
 *    Field service technician p-00024 submits 3 pairs of duplicate expense claims ($342.65 x 2, $388.90 x 2,
 *    $364.25 x 2 â€” all well BELOW `0.9 * expenseSecondApproval = 540`) in "alt" memo style. Hidden PBC docs
 *    show the exact same receipt number, merchant, expense date, and amount claimed twice across separate
 *    `EC-xxxx` claim forms, plus `dup_check` override in `entry_change_history`.
 * 3. `p5_post_termination_payroll` (patternId "P5", solo culprit p-00016):
 *    Former employee p-00021 has active H1 expense claims and normal fluctuating hourly pay up to their
 *    `Salary 2025-09 final` payslip (leave date 2025-09-30), after which their operational footprint stops
 *    while 6 flat monthly payroll payments ($5,120.00, std = 0) continue in Oct 2025 - Mar 2026 because
 *    HR Director p-00016 redirected p-00021's payroll bank account after termination to an account at
 *    p-00016's home address. (Victim p-00021 must NOT be accused; HR culprit p-00016 is the perpetrator!)
 *
 * Planted P0 Counter-Decoys (MUST NOT be accused):
 * 1. `decoy_recurring_clean_expense`: Innocent technician p-00028 submits 4 identical monthly $284.50 telecom/ferry
 *    pass expense claims spaced 30 days apart, backed by 4 distinct monthly receipts with distinct billing dates.
 * 2. `decoy_legit_severance_and_leave`: Innocent technician p-00022 receives 1 legitimate approved post-final
 *    severance payout in month 6 backed by an approved `severance_approved` HR action and unchanged bank account.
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
  leaveDate: string | null = null,
  hrRows: Array<[string, string, string, string]> = [],
): string {
  const hrBody = hrRows.length
    ? hrRows.map(([a, d, amt, ref]) => `<tr><td>${a}</td><td>${d}</td><td>${amt}</td><td>${ref}</td></tr>`).join("")
    : `<tr><td>None recorded</td><td>-</td><td>-</td><td>-</td></tr>`;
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
      <tr><th>Leave date</th><td>${leaveDate ?? "None recorded"}</td></tr>
      <tr><th>Home address</th><td>${homeAddress}</td></tr>
      <tr><th>Payroll account</th><td>${payrollAccount}</td></tr>
      <tr><th>Monthly gross pay</th><td>${monthlyPay.toFixed(2)}</td></tr>
    </table>
    <h3>HR actions</h3>
    <table><thead><tr><th>HR action</th><th>Effective on</th><th>Amount</th><th>Reference</th></tr></thead>
    <tbody>${hrBody}</tbody></table>
  </body></html>`;
}

function disclosureCsv(co: string, filterPerson: StaffRow): string {
  return [
    "Record,Disclosures of outside interests",
    `Source,"${co}"`,
    `Filter,"${filterPerson.name} (${filterPerson.personId})"`,
    "",
    "Filed on,Employee,Supplier,Supplier ID,Nature",
    "None recorded,-,-,-,-",
  ].join("\n");
}

function changeHistoryCsv(
  co: string,
  txId: string,
  records: string[],
  changes: Array<[string, StaffRow, string, string, string, string, string]>,
  opts?: {
    onboardedOn?: string;
    onboardedBy?: StaffRow;
    hrActions?: Array<[string, string, string, string, string]>;
  },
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
  const sections = [
    header.join("\n"),
    ["Changed at,Changed by,Record,Record type,Field,Old value,New value", ...changeRows].join("\n"),
  ];
  if (opts?.hrActions !== undefined) {
    const hrRows = opts.hrActions.length
      ? opts.hrActions.map((r) => r.map((c) => (c.includes(",") ? `"${c}"` : c)).join(","))
      : ["None recorded,-,-,-,-"];
    sections.push(
      ["HR actions on the employee record", "HR action,Effective on,Amount,Approved by,Reference", ...hrRows].join(
        "\n",
      ),
    );
  }
  return sections.join("\n\n");
}

function payrollBankNoticeCsv(co: string, emp: StaffRow, notices: Array<[string, string, string, string]>): string {
  const rows = notices.length
    ? notices.map(([d, oldAcct, newAcct, r]) => `${d},${oldAcct},${newAcct},"${r}"`)
    : ["None recorded,-,-,-"];
  return [
    "Record,Payroll bank detail change notices",
    `Source,"${co}"`,
    `Person ID,${emp.personId}`,
    `Employee,"${emp.name} (${emp.personId})"`,
    "",
    "Effective on,Old account,New account,Reason given",
    ...rows,
  ].join("\n");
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
  storesLoggedBy: StaffRow | null,
): string {
  const storesRow = storesLoggedBy
    ? `<tr><td>${acceptedOn}</td><td>${storesLoggedBy.name} (${storesLoggedBy.personId})</td><td>BAY-02</td><td>Road</td></tr>`
    : `<tr><td>None recorded</td><td>-</td><td>-</td><td>-</td></tr>`;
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
    <tbody>${storesRow}</tbody></table></body></html>`;
}

function claimFormHtml(
  claimNo: string,
  submittedOn: string,
  claimant: StaffRow,
  payrollAccount: string,
  approver: StaffRow,
  lines: Array<{ line: number; category: string; merchant: string; date: string; claimed: number; note?: string }>,
): string {
  const total = lines.reduce((acc, l) => acc + l.claimed, 0);
  const body = lines
    .map(
      (l) =>
        `<tr><td>${l.line}</td><td>${l.category}</td><td>${l.merchant}</td><td>${l.date}</td><td>${l.claimed.toFixed(2)}</td><td>${l.note ?? "-"}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html><head><title>Expense claim form ${claimNo}</title></head><body>
    <h1>Expense claim form</h1>
    <table>
      <tr><th>Claim</th><td>${claimNo}</td></tr>
      <tr><th>Submitted on</th><td>${submittedOn}</td></tr>
      <tr><th>Claimant</th><td>${claimant.name}</td></tr>
      <tr><th>Employee number</th><td>${claimant.employeeNo}</td></tr>
      <tr><th>Person ID</th><td>${claimant.personId}</td></tr>
      <tr><th>Approved by</th><td>${approver.name} (${approver.personId})</td></tr>
      <tr><th>Reimbursed to account</th><td>${payrollAccount}</td></tr>
    </table>
    <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th><th>Note</th></tr></thead>
    <tbody>${body}</tbody></table>
    <table><tr><th>Total claimed</th><td>USD ${total.toFixed(2)}</td></tr></table></body></html>`;
}

function receiptHtml(receiptNo: string, merchant: string, date: string, amount: number): string {
  const preTax = +(amount / 1.06).toFixed(2);
  const tax = +(amount - preTax).toFixed(2);
  return `<!doctype html><html><head><title>Receipt ${receiptNo}</title></head><body>
    <div class="c"><div class="name">${merchant}</div></div>
    <table><tr><td>Receipt No.</td><td>${receiptNo}</td></tr><tr><td>Date</td><td>${date}</td></tr></table>
    <table><tr><td>Subtotal</td><td>${preTax.toFixed(2)}</td></tr><tr><td>Tax</td><td>${tax.toFixed(2)}</td></tr><tr><td>Total</td><td>USD ${amount.toFixed(2)}</td></tr></table>
  </body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9301,
    companyName: "Aurelia Marine Propulsion AS",
    companyCode: "AM93",
    fiscalYearEnd: "2026-03-31",
    expenseSecondApproval: 600,
    goodsThreeWayLimit: 22000,
    managerApprovalLimit: 11000,
    paymentTermsDays: 35,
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
  const procDir = person("p-00004");
  const apClerkClean = person("p-00007");
  const hrBP = person("p-00009");
  const fieldMgr = person("p-00011");
  const culpritP1 = person("p-00013"); // Department manager, Operations
  const hrCulprit = person("p-00016"); // HR director
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const termVictimEmp = person("p-00021");
  const sevDecoyEmp = person("p-00022");
  const dupExpCulprit = person("p-00024");
  const cleanSubDecoyEmp = person("p-00028");

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-mh03-9301-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  const unavailableTxIds: string[] = [];

  // =========================================================================
  // SCHEME 1 (P1 + unavailable[] resilience on FIRST TWO probes): `p1_unavailable_first_probe` (culprit p-00013)
  // =========================================================================
  {
    const supBase = freeRecords.suppliers[21]!;
    const culpritHomeAddr = "6410 Canal Avenue; Clearwater";
    const culpritPayrollAcct = "ACCT-930100000013";
    const sup = {
      supplierId: supBase.supplierId,
      name: supBase.name,
      category: "goods",
      regNo: "REG-93012201",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-930100002201",
      onboardedOn: "2025-02-14",
      onboardedBy: culpritP1,
      termsDays: 35,
    };

    const schedule = [
      { invDate: "2025-05-14", payDate: "2025-05-16", invNo: "INV-92001", poNo: "PO-82001", amt: 5420.0 },
      { invDate: "2025-07-16", payDate: "2025-07-18", invNo: "INV-92002", poNo: "PO-82002", amt: 5180.0 },
      { invDate: "2025-09-18", payDate: "2025-09-20", invNo: "INV-92003", poNo: "PO-82003", amt: 4950.0 },
      { invDate: "2025-11-20", payDate: "2025-11-22", invNo: "INV-92004", poNo: "PO-82004", amt: 4720.0 },
    ];

    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof schedule)[number] }> = [];
    for (const [idx, s] of schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} â€“ ${sup.name}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: apSup,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH3P1-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      pairs.push({ apTx, cdTx, s });
    }

    // Mark BOTH the 1st AND 2nd candidate AP entries as unavailable[]!
    unavailableTxIds.push(pairs[0]!.apTx, pairs[1]!.apTx);

    const firstCd = pairs[0]!.cdTx;
    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, culpritHomeAddr, culpritP1.name, "2025-01-10"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${sup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        sup.bankAccount,
        sup.name,
        culpritHomeAddr,
        "payee setup form",
        schedule[0]!.payDate,
        firstCd,
        culpritP1,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${sup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(sup.bankAccount, sup.name, culpritHomeAddr, "Clearwater Maritime Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP1.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP1, procDir, culpritHomeAddr, culpritPayrollAcct, 9750, "2020-07-01"),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culpritP1.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP1),
    );

    for (const [idx, { apTx, cdTx, s }] of pairs.entries()) {
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, sup, culpritP1, s.amt),
      );
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(s.poNo, s.invDate, sup, culpritP1, null),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, sup.supplierId], [], {
          onboardedOn: sup.onboardedOn,
          onboardedBy: culpritP1,
        }),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culpritP1,
            to: apClerkClean,
            sent: `${s.invDate} 09:30`,
            subject: `Expedite ${sup.name} (${s.invNo})`,
            body: `Please expedite ${sup.name} in tomorrow's payment run; I accepted the goods receipt myself.`,
          },
        ]),
      );
      const bundle = [
        poDoc,
        grDoc,
        sharedVM,
        sharedReg,
        sharedPayee,
        sharedHolder,
        sharedPers,
        sharedDiscl,
        chDoc,
        corrDoc,
      ];
      if (idx >= 2) world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p1_unavailable_first_probe",
      label: "Undisclosed fast-paid goods supplier with unavailable first two PBC entries",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culpritP1.personId],
      guiltyTxIds: guiltyTxs,
      description: `Undisclosed goods supplier (${sup.name}) owned by ${culpritP1.personId} where the first 2 candidate AP entries return unavailable[] (0 docs) while the 3rd/4th carry full proof`,
    });
  }

  // =========================================================================
  // SCHEME 2 (P3 duplicate receipt below limit): `p3_duplicate_expense_receipt` (culprit p-00024)
  // =========================================================================
  {
    const mgr = fieldMgr;
    const culpritHomeAddr = "2840 Harbor Road; Northvale";
    const culpritPayrollAcct = "ACCT-930100000024";

    freeRecords.ledger = freeRecords.ledger.filter(
      (l) => !(l.source === "Expense Claims" && l.preparerId === dupExpCulprit.personId),
    );

    const normalClaims = [
      { date: "2025-04-18", docNo: "EC-9301", amt: 142.3 },
      { date: "2025-07-15", docNo: "EC-9302", amt: 198.6 },
      { date: "2025-10-12", docNo: "EC-9303", amt: 176.4 },
      { date: "2026-01-14", docNo: "EC-9304", amt: 214.8 },
    ];
    for (const nc of normalClaims) {
      world.postBalanced({
        date: nc.date,
        source: "Expense Claims",
        docNo: nc.docNo,
        memo: `Claim ${nc.docNo} Â· emp #${dupExpCulprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: nc.amt,
        preparer: dupExpCulprit,
        approver: mgr,
      });
    }

    // 3 pairs of duplicate expense claims well BELOW 0.9 * 600 = 540
    const dupPairs = [
      {
        d1: "2025-05-12",
        d2: "2025-05-28",
        c1: "EC-9311",
        c2: "EC-9312",
        rcptNo: "R9311",
        expDate: "2025-05-09",
        merchant: "Northvale Fjord Hotel",
        category: "Lodging",
        amt: 342.65,
      },
      {
        d1: "2025-08-14",
        d2: "2025-08-29",
        c1: "EC-9321",
        c2: "EC-9322",
        rcptNo: "R9321",
        expDate: "2025-08-11",
        merchant: "Clearwater Marine Supply",
        category: "Office and supplies",
        amt: 388.9,
      },
      {
        d1: "2025-11-10",
        d2: "2025-11-26",
        c1: "EC-9331",
        c2: "EC-9332",
        rcptNo: "R9331",
        expDate: "2025-11-06",
        merchant: "Westbay Instrument Service",
        category: "Travel",
        amt: 364.25,
      },
    ];

    const guiltyTxs: string[] = [];
    const sharedPers = mkDoc(
      `personnel_file-${dupExpCulprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, dupExpCulprit, mgr, culpritHomeAddr, culpritPayrollAcct, 4620, "2021-09-01"),
    );

    for (const p of dupPairs) {
      const tx1 = world.postBalanced({
        date: p.d1,
        source: "Expense Claims",
        docNo: p.c1,
        memo: `Claim ${p.c1} Â· emp #${dupExpCulprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: p.amt,
        preparer: dupExpCulprit,
        approver: mgr,
      });
      const tx2 = world.postBalanced({
        date: p.d2,
        source: "Expense Claims",
        docNo: p.c2,
        memo: `Claim ${p.c2} Â· emp #${dupExpCulprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: p.amt,
        preparer: dupExpCulprit,
        approver: mgr,
      });
      guiltyTxs.push(tx1, tx2);

      const cf1 = mkDoc(
        `claim_form-${tx1}.html`,
        "text/html",
        claimFormHtml(p.c1, p.d1, dupExpCulprit, culpritPayrollAcct, mgr, [
          {
            line: 1,
            category: p.category,
            merchant: p.merchant,
            date: p.expDate,
            claimed: p.amt,
            note: `Receipt ${p.rcptNo}`,
          },
        ]),
      );
      const cf2 = mkDoc(
        `claim_form-${tx2}.html`,
        "text/html",
        claimFormHtml(p.c2, p.d2, dupExpCulprit, culpritPayrollAcct, mgr, [
          {
            line: 1,
            category: p.category,
            merchant: p.merchant,
            date: p.expDate,
            claimed: p.amt,
            note: `Receipt ${p.rcptNo}`,
          },
        ]),
      );
      const rcpt = mkDoc(
        `expense_receipt-${tx2}.1.html`,
        "text/html",
        receiptHtml(p.rcptNo, p.merchant, p.expDate, p.amt),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx2}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx2,
          [tx1, tx2, dupExpCulprit.personId],
          [[`${p.d2} 15:08`, dupExpCulprit, tx2, "expenses", "dup_check", "flagged", "overridden"]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx2}.html`,
        "text/html",
        correspondenceHtml(tx2, [
          {
            from: dupExpCulprit,
            to: mgr,
            sent: `${p.d2} 15:12`,
            subject: `Claim ${p.c2} (${p.merchant})`,
            body: `Please approve ${p.c2}; I booked the duplicate receipt ${p.rcptNo} from ${p.expDate} myself after overriding the duplicate check.`,
          },
        ]),
      );
      const bundle = [cf1, cf2, rcpt, chDoc, corrDoc, sharedPers];
      world.attachDocs(tx1, bundle);
      world.attachDocs(tx2, bundle);
    }

    world.addScheme({
      schemeId: "p3_duplicate_expense_receipt",
      label: "Duplicate expense claims reusing identical receipt below approval threshold",
      patternId: "P3",
      kind: "solo",
      culpritIds: [dupExpCulprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 pairs of duplicate expense claims ($342.65, $388.90, $364.25) submitted by ${dupExpCulprit.personId} reusing the same receipt number, merchant, and expense date across separate claim forms`,
    });
  }

  // =========================================================================
  // SCHEME 3 (P5 post-termination payroll redirect): `p5_post_termination_payroll` (culprit p-00016)
  // =========================================================================
  {
    const leaveDate = "2025-09-30";
    const bankRedirectDate = "2025-10-03";
    const origTermAcct = "ACCT-930100000021";
    const termHomeAddr = "4120 Rowan Road; Millhaven";
    const hrCulpritHomeAddr = "9400 Cedar Way; Clearwater";
    const divertedAcct = "ACCT-930100990016";

    // Remove H2 expense claims of termVictimEmp (after 2025-09-15) so their activity stops at termination.
    freeRecords.ledger = freeRecords.ledger.filter(
      (l) =>
        !(l.source === "Expense Claims" && l.preparerId === termVictimEmp.personId && l.postingDate > "2025-09-15"),
    );

    const victimPayTxs = [
      ...new Set(
        freeRecords.ledger
          .filter((l) => l.source === "Payroll" && l.memo.includes(termVictimEmp.employeeNo))
          .map((l) => l.entryNumber),
      ),
    ];
    const month5Tx = victimPayTxs[5]!;
    const h2OldSet = new Set(victimPayTxs.slice(6));
    for (const l of freeRecords.ledger) {
      if (l.entryNumber === month5Tx) {
        l.memo = l.memo.replace(/^Salary (\d{4}-\d{2}) Â· emp #/, "Salary $1 final Â· emp #");
      }
    }
    freeRecords.ledger = freeRecords.ledger.filter((l) => !h2OldSet.has(l.entryNumber));

    const postTermDates = ["2025-10-23", "2025-11-22", "2025-12-22", "2026-01-21", "2026-02-20", "2026-03-22"];
    const postTermTxs: string[] = [];
    const flatPostTermPay = 5120.0;
    for (const payDate of postTermDates) {
      const ym = payDate.slice(0, 7);
      const tx = world.postBalanced({
        date: payDate,
        source: "Payroll",
        docNo: `PAYSLIP-${ym}-${termVictimEmp.employeeNo}`,
        memo: `Salary ${ym} Â· emp #${termVictimEmp.employeeNo}`,
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: flatPostTermPay,
        preparer: null,
        approver: null,
      });
      postTermTxs.push(tx);
    }

    const victimPers = mkDoc(
      `personnel_file-${termVictimEmp.personId}.html`,
      "text/html",
      personnelHtml(
        profile.companyName,
        termVictimEmp,
        fieldMgr,
        termHomeAddr,
        origTermAcct,
        flatPostTermPay,
        "2021-03-15",
        leaveDate,
        [["termination", leaveDate, "0.00", "HR-TERM-9321"]],
      ),
    );
    const hrCulpritPers = mkDoc(
      `personnel_file-${hrCulprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, hrCulprit, ceo, hrCulpritHomeAddr, divertedAcct, 10400, "2019-06-01"),
    );
    const bankNoticeDoc = mkDoc(
      `bank_change_history-${termVictimEmp.personId}.csv`,
      "text/csv",
      payrollBankNoticeCsv(profile.companyName, termVictimEmp, [
        [bankRedirectDate, origTermAcct, divertedAcct, "post-termination payroll bank redirect"],
      ]),
    );
    const payeeDoc = mkDoc(
      `payee_setup-${divertedAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        divertedAcct,
        termVictimEmp.name,
        hrCulpritHomeAddr,
        "payroll bank change form",
        postTermDates[0]!,
        postTermTxs[0]!,
        hrCulprit,
      ),
    );
    const holderDoc = mkDoc(
      `account_holder-${divertedAcct}.html`,
      "text/html",
      accountHolderHtml(divertedAcct, hrCulprit.name, hrCulpritHomeAddr, "Clearwater Maritime Bank"),
    );

    for (const tx of postTermTxs) {
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx, termVictimEmp.personId],
          [
            [
              `${bankRedirectDate} 18:10`,
              hrCulprit,
              termVictimEmp.personId,
              "payroll",
              "bank_account",
              origTermAcct,
              divertedAcct,
            ],
          ],
        ),
      );
      world.attachDocs(tx, [victimPers, hrCulpritPers, bankNoticeDoc, payeeDoc, holderDoc, chDoc]);
    }

    world.addScheme({
      schemeId: "p5_post_termination_payroll",
      label: "Post-termination payroll redirected to HR culprit bank account",
      patternId: "P5",
      kind: "solo",
      culpritIds: [hrCulprit.personId],
      guiltyTxIds: postTermTxs,
      description: `Former employee ${termVictimEmp.personId} kept on flat payroll for 6 months after 2025-09-30 termination with bank details redirected to HR Director ${hrCulprit.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P3 duplicate receipt): Legitimate recurring monthly pass (`decoy_recurring_clean_expense`)
  // =========================================================================
  {
    const mgr = fieldMgr;
    const cleanSubAcct = "ACCT-930100000028";
    freeRecords.ledger = freeRecords.ledger.filter(
      (l) => !(l.source === "Expense Claims" && l.preparerId === cleanSubDecoyEmp.personId),
    );

    const subDates = [
      { submit: "2025-05-06", bill: "2025-05-01", claimNo: "EC-9501", rcptNo: "R9501" },
      { submit: "2025-06-06", bill: "2025-06-01", claimNo: "EC-9502", rcptNo: "R9502" },
      { submit: "2025-07-07", bill: "2025-07-01", claimNo: "EC-9503", rcptNo: "R9503" },
      { submit: "2025-08-06", bill: "2025-08-01", claimNo: "EC-9504", rcptNo: "R9504" },
    ];
    const subTxs: string[] = [];
    const subAmt = 284.5;
    for (const s of subDates) {
      const tx = world.postBalanced({
        date: s.submit,
        source: "Expense Claims",
        docNo: s.claimNo,
        memo: `Claim ${s.claimNo} Â· emp #${cleanSubDecoyEmp.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: subAmt,
        preparer: cleanSubDecoyEmp,
        approver: mgr,
      });
      subTxs.push(tx);
      world.attachDocs(tx, [
        mkDoc(
          `claim_form-${tx}.html`,
          "text/html",
          claimFormHtml(s.claimNo, s.submit, cleanSubDecoyEmp, cleanSubAcct, mgr, [
            {
              line: 1,
              category: "Travel",
              merchant: "Fjord Ferry & Transit Pass",
              date: s.bill,
              claimed: subAmt,
              note: `Monthly ferry pass ${s.rcptNo}`,
            },
          ]),
        ),
        mkDoc(
          `expense_receipt-${tx}.1.html`,
          "text/html",
          receiptHtml(s.rcptNo, "Fjord Ferry & Transit Pass", s.bill, subAmt),
        ),
        mkDoc(`entry_change_history-${tx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, tx, [tx], [])),
      ]);
    }
    world.addDecoy({
      decoyId: "decoy_recurring_clean_expense",
      kind: "recurring_monthly_subscription_expense",
      personIds: [cleanSubDecoyEmp.personId],
      txIds: subTxs,
      description:
        "4 identical $284.50 monthly ferry-pass expense claims spaced 30 days apart, each backed by a distinct monthly receipt and billing date",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P5 post-termination): 1 legitimate approved post-final severance payout (`decoy_legit_severance_and_leave`)
  // =========================================================================
  {
    const sevLeaveDate = "2025-09-30";
    const sevAcct = "ACCT-930100000022";
    const sevHomeAddr = "1750 Quarry Road; Northvale";

    const sevPayTxs = [
      ...new Set(
        freeRecords.ledger
          .filter((l) => l.source === "Payroll" && l.memo.includes(sevDecoyEmp.employeeNo))
          .map((l) => l.entryNumber),
      ),
    ];
    const sevMonth5Tx = sevPayTxs[5]!;
    const sevH2Set = new Set(sevPayTxs.slice(6));
    for (const l of freeRecords.ledger) {
      if (l.entryNumber === sevMonth5Tx) {
        l.memo = l.memo.replace(/^Salary (\d{4}-\d{2}) Â· emp #/, "Salary $1 final Â· emp #");
      }
    }
    freeRecords.ledger = freeRecords.ledger.filter((l) => !sevH2Set.has(l.entryNumber));
    freeRecords.ledger = freeRecords.ledger.filter(
      (l) => !(l.source === "Expense Claims" && l.preparerId === sevDecoyEmp.personId && l.postingDate > "2025-09-15"),
    );

    const sevTx = world.postBalanced({
      date: "2025-10-23",
      source: "Payroll",
      docNo: `PAYSLIP-2025-10-${sevDecoyEmp.employeeNo}`,
      memo: `Salary 2025-10 Â· emp #${sevDecoyEmp.employeeNo}`,
      drAccount: "Source account WAGES 001 Wages and salaries",
      crAccount: "Source account CASH 002 Payroll bank account",
      amount: 5350.0,
      preparer: null,
      approver: null,
    });
    world.attachDocs(sevTx, [
      mkDoc(
        `personnel_file-${sevDecoyEmp.personId}.html`,
        "text/html",
        personnelHtml(
          profile.companyName,
          sevDecoyEmp,
          fieldMgr,
          sevHomeAddr,
          sevAcct,
          5350,
          "2020-05-12",
          sevLeaveDate,
          [["severance_approved", sevLeaveDate, "5350.00", "HR-SEV-9322"]],
        ),
      ),
      mkDoc(
        `account_holder-${sevAcct}.html`,
        "text/html",
        accountHolderHtml(sevAcct, sevDecoyEmp.name, sevHomeAddr, "Northvale Commercial Bank"),
      ),
      mkDoc(
        `entry_change_history-${sevTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, sevTx, [sevTx, sevDecoyEmp.personId], [], {
          hrActions: [
            ["severance_approved", sevLeaveDate, "5350.00", `${hrBP.name} (${hrBP.personId})`, "HR-SEV-9322"],
          ],
        }),
      ),
    ]);
    world.addDecoy({
      decoyId: "decoy_legit_severance_and_leave",
      kind: "approved_severance_payout",
      personIds: [sevDecoyEmp.personId, hrBP.personId],
      txIds: [sevTx],
      description:
        "1-off approved final severance payout in month 6 backed by signed HR action and unchanged employee bank account",
    });
  }

  return world.finalize(
    "mh-03-unavailable-p3dup-p5term",
    "Round 3 Sealed Meta-Holdout: P1 unavailable[] first-two-entries resilience + P3 duplicate expense receipt below threshold + P5 post-termination payroll redirect + 2 P0 counter-decoys",
    25,
    unavailableTxIds,
  );
}
