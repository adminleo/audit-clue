/**
 * Round 3 Challenge Scenario: Track B/C Final-Day Resilience & Hardened Evasions
 * (`unavailable[]` first-probe resilience + P3 duplicate expense receipts below threshold + P5 post-termination payroll redirect).
 *
 * Planted Schemes (3 culprits total):
 * 1. `p1_unavailable_first_probe` (patternId "P1", solo culprit p-00011):
 *    Undisclosed fast-paid goods supplier (`suppliers[20]`) with 4 AP invoices below `goodsThreeWayLimit`
 *    carrying manual approver p-00018 and 2-day fast pay. The 1st (top-ranked) AP invoice `apTx0` is marked
 *    `unavailable[]` (returns 0 documents, 0 units charged), while `apTx1..apTx3` carry the complete proof bundle
 *    naming secret owner/requester/acceptor p-00011. Tests planner/investigator recovery from `unavailable[]`.
 * 2. `p3_duplicate_expense_receipt` (patternId "P3", solo culprit p-00023):
 *    Field service technician p-00023 submits 3 pairs of duplicate expense claims ($274.85 x 2, $318.40 x 2,
 *    $296.75 x 2 â€” all well BELOW `0.9 * expenseSecondApproval = 450`, so `expense_near_limit` misses them!)
 *    spaced 14-15 days apart. Hidden PBC docs show the exact same receipt number, merchant, expense date, and
 *    amount claimed twice across distinct `EC-xxxx` claim forms, plus `dup_check` override in `entry_change_history`.
 * 3. `p5_post_termination_payroll` (patternId "P5", solo culprit p-00009):
 *    Former employee p-00022 has active H1 expense claims and normal fluctuating hourly pay up to their
 *    `Payroll 2025-06 final` payslip (leave date 2025-06-30), after which their operational footprint stops
 *    completely while 6 flat monthly payroll payments ($4,850.00, std = 0) continue in Jul-Dec 2025 because
 *    HR Business Partner p-00009 redirected p-00022's payroll bank account after termination to an account
 *    at p-00009's home address. (Victim p-00022 must NOT be accused; HR culprit p-00009 is the perpetrator!)
 *
 * Planted P0 Counter-Decoys (MUST NOT be accused):
 * 1. `decoy_recurring_clean_expense`: Innocent technician p-00027 submits 4 identical monthly $248.50 rail-pass
 *    expense claims spaced 30 days apart, backed by 4 distinct monthly receipts with distinct billing dates.
 * 2. `decoy_legit_severance_and_leave`: Innocent technician p-00021 receives 1 legitimate approved post-final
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
    seed: 8301,
    companyName: "Helios Precision Actuators Corp",
    companyCode: "HP83",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 500,
    goodsThreeWayLimit: 25000,
    managerApprovalLimit: 10000,
    paymentTermsDays: 30,
    memoStyle: "practice",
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
  const hrCulprit = person("p-00009"); // HR business partner
  const culpritP1 = person("p-00011"); // Department manager, Quality
  const hrDirector = person("p-00016");
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const sevDecoyEmp = person("p-00021");
  const termVictimEmp = person("p-00022");
  const dupExpCulprit = person("p-00023");
  const cleanSubDecoyEmp = person("p-00027");

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-r03-8301-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  const unavailableTxIds: string[] = [];

  // =========================================================================
  // SCHEME 1 (P1 + unavailable[] resilience): `p1_unavailable_first_probe` (culprit p-00011)
  // =========================================================================
  {
    const supBase = freeRecords.suppliers[20]!;
    const culpritHomeAddr = "3910 Quarry Way; Redport";
    const culpritPayrollAcct = "ACCT-830100000011";
    const sup = {
      supplierId: supBase.supplierId,
      name: supBase.name,
      category: "goods",
      regNo: "REG-83012101",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-830100002101",
      onboardedOn: "2024-11-20",
      onboardedBy: culpritP1,
      termsDays: 30,
    };

    const schedule = [
      { invDate: "2025-02-12", payDate: "2025-02-14", invNo: "INV-91001", poNo: "PO-71001", amt: 4850.0 },
      { invDate: "2025-04-16", payDate: "2025-04-18", invNo: "INV-91002", poNo: "PO-71002", amt: 4620.0 },
      { invDate: "2025-06-18", payDate: "2025-06-20", invNo: "INV-91003", poNo: "PO-71003", amt: 4480.0 },
      { invDate: "2025-08-20", payDate: "2025-08-22", invNo: "INV-91004", poNo: "PO-71004", amt: 4310.0 },
    ];

    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof schedule)[number] }> = [];
    for (const [idx, s] of schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: apSup, // < goodsThreeWayLimit WITH approver = bypassed 3-way match + 2d fast pay
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R3P1-0${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      pairs.push({ apTx, cdTx, s });
    }

    // Mark the FIRST candidate transaction (apTx0) as unavailable[]!
    unavailableTxIds.push(pairs[0]!.apTx);

    const firstCd = pairs[0]!.cdTx;
    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, culpritHomeAddr, culpritP1.name, "2024-10-12"),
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
      accountHolderHtml(sup.bankAccount, sup.name, culpritHomeAddr, "Vexington Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP1.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP1, procDir, culpritHomeAddr, culpritPayrollAcct, 9500, "2020-05-14"),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culpritP1.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP1),
    );

    // Attach full proof bundle to pairs 1..3 (and cdTx of pair 0)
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
            sent: `${s.invDate} 09:10`,
            subject: `Please prioritise ${sup.name} (${s.invNo})`,
            body: `Please prioritise ${sup.name} in tomorrow's payment run; I accepted the goods receipt myself.`,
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
      if (idx > 0) world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p1_unavailable_first_probe",
      label: "Undisclosed fast-paid goods supplier with unavailable first PBC entry",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culpritP1.personId],
      guiltyTxIds: guiltyTxs,
      description: `Undisclosed goods supplier (${sup.name}) owned by ${culpritP1.personId} where the 1st candidate AP entry returns unavailable[] (0 docs) while subsequent entries carry full proof`,
    });
  }

  // =========================================================================
  // SCHEME 2 (P3 duplicate receipt below limit): `p3_duplicate_expense_receipt` (culprit p-00023)
  // =========================================================================
  {
    const mgr = culpritP1; // p-00011 is manager of field service technicians
    const culpritHomeAddr = "1420 Station Lane; Redport";
    const culpritPayrollAcct = "ACCT-830100000023";

    // Strip random background expense claims of p-00023 so we control their exact expense claim footprint
    freeRecords.ledger = freeRecords.ledger.filter(
      (l) => !(l.source === "Expense Claims" && l.preparerId === dupExpCulprit.personId),
    );

    // 4 normal distinct small claims
    const normalClaims = [
      { date: "2025-01-22", docNo: "EC-8301", amt: 118.4 },
      { date: "2025-04-10", docNo: "EC-8302", amt: 164.2 },
      { date: "2025-07-09", docNo: "EC-8303", amt: 142.9 },
      { date: "2025-10-15", docNo: "EC-8304", amt: 189.3 },
    ];
    for (const nc of normalClaims) {
      world.postBalanced({
        date: nc.date,
        source: "Expense Claims",
        docNo: nc.docNo,
        memo: `Expense claim ${nc.docNo} employee ${dupExpCulprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: nc.amt,
        preparer: dupExpCulprit,
        approver: mgr,
      });
    }

    // 3 pairs of duplicate expense claims well BELOW 0.9 * 500 = 450
    const dupPairs = [
      {
        d1: "2025-02-14",
        d2: "2025-02-28",
        c1: "EC-8311",
        c2: "EC-8312",
        rcptNo: "R8311",
        expDate: "2025-02-10",
        merchant: "Harbor Hotel & Suites",
        category: "Lodging",
        amt: 274.85,
      },
      {
        d1: "2025-05-08",
        d2: "2025-05-23",
        c1: "EC-8321",
        c2: "EC-8322",
        rcptNo: "R8321",
        expDate: "2025-05-05",
        merchant: "Redport Diesel & Fleet",
        category: "Travel",
        amt: 318.4,
      },
      {
        d1: "2025-08-12",
        d2: "2025-08-27",
        c1: "EC-8331",
        c2: "EC-8332",
        rcptNo: "R8331",
        expDate: "2025-08-09",
        merchant: "Northvale Calibration Lab",
        category: "Office and supplies",
        amt: 296.75,
      },
    ];

    const guiltyTxs: string[] = [];
    const sharedPers = mkDoc(
      `personnel_file-${dupExpCulprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, dupExpCulprit, mgr, culpritHomeAddr, culpritPayrollAcct, 4450, "2022-03-10"),
    );

    for (const p of dupPairs) {
      const tx1 = world.postBalanced({
        date: p.d1,
        source: "Expense Claims",
        docNo: p.c1,
        memo: `Expense claim ${p.c1} employee ${dupExpCulprit.employeeNo}`,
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
        memo: `Expense claim ${p.c2} employee ${dupExpCulprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: p.amt,
        preparer: dupExpCulprit,
        approver: mgr,
      });
      guiltyTxs.push(tx1, tx2);

      // Attach both claim forms + the single reused receipt + change history dup_check override + correspondence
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
          [[`${p.d2} 14:18`, dupExpCulprit, tx2, "expenses", "dup_check", "flagged", "overridden"]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx2}.html`,
        "text/html",
        correspondenceHtml(tx2, [
          {
            from: dupExpCulprit,
            to: mgr,
            sent: `${p.d2} 14:22`,
            subject: `Reimbursement ${p.c2} (${p.merchant})`,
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
      description: `3 pairs of duplicate expense claims ($274.85, $318.40, $296.75) submitted by ${dupExpCulprit.personId} reusing the same receipt number, merchant, and expense date across separate claim forms`,
    });
  }

  // =========================================================================
  // SCHEME 3 (P5 post-termination payroll redirect): `p5_post_termination_payroll` (culprit p-00009)
  // =========================================================================
  {
    const leaveDate = "2025-06-30";
    const bankRedirectDate = "2025-07-02";
    const origTermAcct = "ACCT-830100000022";
    const termHomeAddr = "5120 Meadow Road; Ashford";
    const hrCulpritHomeAddr = "8900 Oak Avenue; Redport";
    const divertedAcct = "ACCT-830100990009";

    // Remove H2 expense claims of termVictimEmp (after 2025-06-15) so their activity stops at termination.
    freeRecords.ledger = freeRecords.ledger.filter(
      (l) =>
        !(l.source === "Expense Claims" && l.preparerId === termVictimEmp.personId && l.postingDate > "2025-06-15"),
    );

    // Find termVictimEmp's existing payroll entries (months 0..11)
    const victimPayTxs = [
      ...new Set(
        freeRecords.ledger
          .filter((l) => l.source === "Payroll" && l.memo.includes(termVictimEmp.employeeNo))
          .map((l) => l.entryNumber),
      ),
    ];
    // Mark month 5 (6th payroll entry) as "final" and strip months 6..11 so we can repost flat post-termination payroll
    const month5Tx = victimPayTxs[5]!;
    const h2OldSet = new Set(victimPayTxs.slice(6));
    for (const l of freeRecords.ledger) {
      if (l.entryNumber === month5Tx) {
        l.memo = l.memo.replace(/^Payroll (\d{4}-\d{2}) employee/, "Payroll $1 final employee");
      }
    }
    freeRecords.ledger = freeRecords.ledger.filter((l) => !h2OldSet.has(l.entryNumber));

    const postTermDates = ["2025-07-23", "2025-08-22", "2025-09-21", "2025-10-21", "2025-11-20", "2025-12-20"];
    const postTermTxs: string[] = [];
    const flatPostTermPay = 4850.0;
    for (const payDate of postTermDates) {
      const ym = payDate.slice(0, 7);
      const tx = world.postBalanced({
        date: payDate,
        source: "Payroll",
        docNo: `PAYSLIP-${ym}-${termVictimEmp.employeeNo}`,
        memo: `Payroll ${ym} employee ${termVictimEmp.employeeNo}`,
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: flatPostTermPay, // exact flat std = 0 across all 6 post-termination cycles!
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
        culpritP1,
        termHomeAddr,
        origTermAcct,
        flatPostTermPay,
        "2021-08-15",
        leaveDate,
        [["termination", leaveDate, "0.00", "HR-TERM-8322"]],
      ),
    );
    const hrCulpritPers = mkDoc(
      `personnel_file-${hrCulprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, hrCulprit, ceo, hrCulpritHomeAddr, divertedAcct, 6400, "2020-02-10"),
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
      accountHolderHtml(divertedAcct, hrCulprit.name, hrCulpritHomeAddr, "Harbor National Bank"),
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
              `${bankRedirectDate} 17:20`,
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
      description: `Former employee ${termVictimEmp.personId} kept on flat payroll for 6 months after 2025-06-30 termination with bank details redirected to HR BP ${hrCulprit.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P3 duplicate receipt): Legitimate recurring monthly rail pass (`decoy_recurring_clean_expense`)
  // =========================================================================
  {
    const mgr = culpritP1;
    const cleanSubAcct = "ACCT-830100000027";
    freeRecords.ledger = freeRecords.ledger.filter(
      (l) => !(l.source === "Expense Claims" && l.preparerId === cleanSubDecoyEmp.personId),
    );

    const subDates = [
      { submit: "2025-02-05", bill: "2025-02-01", claimNo: "EC-9401", rcptNo: "R9401" },
      { submit: "2025-03-07", bill: "2025-03-01", claimNo: "EC-9402", rcptNo: "R9402" },
      { submit: "2025-04-06", bill: "2025-04-01", claimNo: "EC-9403", rcptNo: "R9403" },
      { submit: "2025-05-06", bill: "2025-05-01", claimNo: "EC-9404", rcptNo: "R9404" },
    ];
    const subTxs: string[] = [];
    const subAmt = 248.5;
    for (const s of subDates) {
      const tx = world.postBalanced({
        date: s.submit,
        source: "Expense Claims",
        docNo: s.claimNo,
        memo: `Expense claim ${s.claimNo} employee ${cleanSubDecoyEmp.employeeNo}`,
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
              merchant: "Regional Rail Transit",
              date: s.bill,
              claimed: subAmt,
              note: `Monthly rail pass ${s.rcptNo}`,
            },
          ]),
        ),
        mkDoc(
          `expense_receipt-${tx}.1.html`,
          "text/html",
          receiptHtml(s.rcptNo, "Regional Rail Transit", s.bill, subAmt),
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
        "4 identical $248.50 monthly rail-pass expense claims spaced 30 days apart, each backed by a distinct monthly receipt and billing date",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P5 post-termination): 1 legitimate approved post-final severance payout (`decoy_legit_severance_and_leave`)
  // =========================================================================
  {
    const sevLeaveDate = "2025-06-30";
    const sevAcct = "ACCT-830100000021";
    const sevHomeAddr = "2210 Linden Road; Westbay";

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
        l.memo = l.memo.replace(/^Payroll (\d{4}-\d{2}) employee/, "Payroll $1 final employee");
      }
    }
    freeRecords.ledger = freeRecords.ledger.filter((l) => !sevH2Set.has(l.entryNumber));
    freeRecords.ledger = freeRecords.ledger.filter(
      (l) => !(l.source === "Expense Claims" && l.preparerId === sevDecoyEmp.personId && l.postingDate > "2025-06-15"),
    );

    // 1 single approved severance payment in month 6 (no ongoing monthly payroll in months 7..11!)
    const sevTx = world.postBalanced({
      date: "2025-07-23",
      source: "Payroll",
      docNo: `PAYSLIP-2025-07-${sevDecoyEmp.employeeNo}`,
      memo: `Payroll 2025-07 employee ${sevDecoyEmp.employeeNo}`,
      drAccount: "Source account WAGES 001 Wages and salaries",
      crAccount: "Source account CASH 002 Payroll bank account",
      amount: 5100.0,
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
          culpritP1,
          sevHomeAddr,
          sevAcct,
          5100,
          "2020-04-10",
          sevLeaveDate,
          [["severance_approved", sevLeaveDate, "5100.00", "HR-SEV-8321"]],
        ),
      ),
      mkDoc(
        `account_holder-${sevAcct}.html`,
        "text/html",
        accountHolderHtml(sevAcct, sevDecoyEmp.name, sevHomeAddr, "Westbay National Bank"),
      ),
      mkDoc(
        `entry_change_history-${sevTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, sevTx, [sevTx, sevDecoyEmp.personId], [], {
          hrActions: [
            [
              "severance_approved",
              sevLeaveDate,
              "5100.00",
              `${hrDirector.name} (${hrDirector.personId})`,
              "HR-SEV-8321",
            ],
          ],
        }),
      ),
    ]);
    world.addDecoy({
      decoyId: "decoy_legit_severance_and_leave",
      kind: "approved_severance_payout",
      personIds: [sevDecoyEmp.personId, hrDirector.personId],
      txIds: [sevTx],
      description:
        "1-off approved final severance payout in month 6 backed by signed HR action and unchanged employee bank account",
    });
  }

  return world.finalize(
    "round-03-unavailable-p3dup-p5term",
    "Round 3 Challenge: P1 unavailable[] first-entry resilience + P3 duplicate expense receipt below threshold + P5 post-termination payroll redirect + 2 P0 counter-decoys",
    25,
    unavailableTxIds,
  );
}
