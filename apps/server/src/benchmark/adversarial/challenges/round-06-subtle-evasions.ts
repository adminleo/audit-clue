/**
 * Round 6 Challenge — Track D Wave 2: Subtle Evasions, Threshold-Straddling & Document/Date Variations:
 *   - `p3_split_expense_consecutive_days` (P3): Employee splits single large unauthorized expenses (exceeding the
 *     USD 500 second-approval threshold, e.g. USD 680..740) into two consecutive-day expense claims with different
 *     non-round amounts (each ~0.66-0.75 * limit, well below 0.9 * limit) referencing the same single merchant
 *     receipt (labelled "Receipt ID" and dated DD/MM/YYYY), repeated across 4 incidents.
 *   - `p2_silent_bank_redirect_no_dup` (P2): Insider redirects an established services supplier's bank account
 *     mid-year (without duplicate invoices); after 6 historical H1 invoices paid at ~30-day lag, 4 H2 post-redirect
 *     invoices collapse to 1-2 day urgent payment lag, with varied labels ("Residential home address", "Salary bank IBAN",
 *     "Beneficiary IBAN") on personnel and vendor master documents.
 *   - `p6_biweekly_split_po` (P6): Department manager splits large unauthorized purchases to an undeclared supplier
 *     into 4 invoices spaced 4 days apart across a 12-day window (outside the 7-day window), each priced at
 *     0.76-0.82 * limit (below the 0.85 * limit floor), summing to > 3.1 * limit per cluster, with normal 30-day
 *     payment lag and varied labels ("Residential home address", "Beneficiary IBAN", "Approval entered by").
 *   - Paired with 3 realistic P0 innocent counter-decoys (`decoy_legit_multiday_trip`,
 *     `decoy_verified_bank_migration`, `decoy_framework_calloffs_biweekly`).
 */
import { createAugmentedWorld, type CompanyProfile, type HiddenDocument, type StaffRow } from "../helpers.ts";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function vendorMasterCsv(
  co: string,
  s: {
    supplierId: string;
    name: string;
    category: string;
    regNo: string;
    regAddress: string;
    bankAccount: string;
    onboardedOn: string;
    onboardedBy: StaffRow;
    termsDays: number;
  },
  opts?: { bankLabel?: string; addrLabel?: string },
): string {
  const addrLabel = opts?.addrLabel ?? "Registered address";
  const bankLabel = opts?.bankLabel ?? "Remittance account";
  return [
    "field,value",
    "Record,Supplier master record",
    `Source,"${co} supplier master"`,
    `Supplier ID,${s.supplierId}`,
    `Name,"${s.name}"`,
    `Category,${s.category}`,
    `Registration number,${s.regNo}`,
    `${addrLabel},"${s.regAddress}"`,
    `Payment terms,${s.termsDays} days`,
    `${bankLabel},${s.bankAccount}`,
    `Onboarded on,${s.onboardedOn}`,
    `Onboarded by,"${s.onboardedBy.name} (${s.onboardedBy.personId})"`,
  ].join("\n");
}

function registryHtml(
  regNo: string,
  name: string,
  regAddress: string,
  ownerName: string,
  incorporated: string,
): string {
  return `<!doctype html><html><head><title>Company registry extract ${regNo}</title></head><body>
    <h1>Registrar of Companies — Extract</h1>
    <table>
      <tr><th>Registry no.</th><td>${regNo}</td></tr>
      <tr><th>Entity</th><td>${esc(name)}</td></tr>
      <tr><th>Status</th><td>Active</td></tr>
      <tr><th>Incorporated</th><td>${incorporated}</td></tr>
      <tr><th>Registered address</th><td>${esc(regAddress)}</td></tr>
    </table>
    <h3>Members / Officers</h3>
    <table><thead><tr><th>Name</th><th>Role</th></tr></thead>
    <tbody><tr><td>${esc(ownerName)}</td><td>Owner</td></tr></tbody></table></body></html>`;
}

function payeeSetupHtml(
  co: string,
  account: string,
  payeeName: string,
  keyedAddress: string,
  source: string,
  firstPaidOn: string,
  firstPaidTx: string,
  enteredBy: StaffRow | null,
): string {
  const enteredRow = enteredBy
    ? `\n      <tr><th>Account entered on that payment by</th><td>${esc(enteredBy.name)} (${enteredBy.personId})</td></tr>`
    : "";
  return `<!doctype html><html><head><title>Payee setup &amp; first payment ${account}</title></head><body>
    <h1>${esc(co)} — Payee setup &amp; first payment</h1>
    <table>
      <tr><th>Beneficiary IBAN</th><td>${account}</td></tr>
      <tr><th>Payee name as keyed</th><td>${esc(payeeName)}</td></tr>
      <tr><th>Address as keyed</th><td>${esc(keyedAddress)}</td></tr>
      <tr><th>Set up from</th><td>${esc(source)}</td></tr>
      <tr><th>First payment</th><td>${firstPaidTx} on ${firstPaidOn}</td></tr>${enteredRow}
    </table></body></html>`;
}

function accountHolderHtml(account: string, holder: string, holderAddress: string, bankName: string): string {
  return `<!doctype html><html><head><title>Bank details on file ${account}</title></head><body>
    <h1>${esc(bankName)} — Account holder confirmation</h1>
    <table>
      <tr><th>Account</th><td>${account}</td></tr>
      <tr><th>Account holder</th><td>${esc(holder)}</td></tr>
      <tr><th>Holder address</th><td>${esc(holderAddress)}</td></tr>
    </table></body></html>`;
}

function personnelHtml(
  co: string,
  p: StaffRow,
  mgr: StaffRow | null,
  homeAddress: string,
  payrollAccount: string,
  monthlyPay: number,
  hireDate = "2021-04-12",
  opts?: { homeAddrLabel?: string; payrollAcctLabel?: string },
): string {
  const homeAddrLabel = opts?.homeAddrLabel ?? "Home address";
  const payrollAcctLabel = opts?.payrollAcctLabel ?? "Payroll bank account";
  return `<!doctype html><html><head><title>Personnel file ${p.personId}</title></head><body>
    <h1>${esc(co)} — Personnel file</h1>
    <table>
      <tr><th>Person ID</th><td>${p.personId}</td></tr>
      <tr><th>Employee number</th><td>${p.employeeNo}</td></tr>
      <tr><th>Employee</th><td>${esc(p.name)}</td></tr>
      <tr><th>Title</th><td>${esc(p.title)}</td></tr>
      <tr><th>Department</th><td>${esc(p.department)}</td></tr>
      <tr><th>Site</th><td>${esc(p.site)}</td></tr>
      <tr><th>Reports to</th><td>${mgr ? `${esc(mgr.name)} (${mgr.personId})` : "Board"}</td></tr>
      <tr><th>Hire date</th><td>${hireDate}</td></tr>
      <tr><th>Pay basis</th><td>Salaried — USD ${monthlyPay.toFixed(2)} / month</td></tr>
      <tr><th>${esc(homeAddrLabel)}</th><td>${esc(homeAddress)}</td></tr>
      <tr><th>${esc(payrollAcctLabel)}</th><td>${payrollAccount}</td></tr>
    </table>
    <h3>Emergency contacts and household</h3>
    <table><thead><tr><th>Name</th><th>Relationship</th><th>Address</th></tr></thead>
    <tbody><tr><td>None recorded</td><td>-</td><td>-</td></tr></tbody></table></body></html>`;
}

function disclosureCsv(co: string, p: StaffRow): string {
  return [
    "Record,Outside-interest & conflict disclosures",
    `Source,"${co}"`,
    `Filter,${p.personId}`,
    `Employee,"${p.name} (${p.personId})"`,
    "",
    "Filed on,Employee,Supplier,Supplier ID,Nature of interest",
    "None recorded,-,-,-,-",
  ].join("\n");
}

function changeHistoryCsv(
  co: string,
  filter: string,
  records: string[],
  rows: Array<[string, StaffRow, string, string, string, string, string]>,
  opts?: {
    onboardedOn?: string;
    onboardedBy?: StaffRow;
  },
): string {
  const header = [
    "Record,Audit trail — change history",
    `Source,"${co} ERP audit log"`,
    `Filter,${filter}`,
    `Records,"${records.join("; ")}"`,
  ];
  if (opts?.onboardedBy && opts.onboardedOn) {
    header.push(
      `Supplier onboarded on,${opts.onboardedOn}`,
      `Supplier onboarded by,"${opts.onboardedBy.name} (${opts.onboardedBy.personId})"`,
    );
  }
  const changeRows = rows.length
    ? rows.map(([ts, who, rec, rtype, field, oldV, newV]) =>
        [ts, `"${who.name} (${who.personId})"`, rec, rtype, field, `"${oldV}"`, `"${newV}"`].join(","),
      )
    : ["None recorded,-,-,-,-,-,-"];
  return [...header, "", "Changed at,Changed by,Record,Record type,Field,Old value,New value", ...changeRows].join(
    "\n",
  );
}

function vendorBankNoticeCsv(
  co: string,
  s: { supplierId: string; name: string },
  notices: Array<[string, string, string]>,
): string {
  const rows = notices.length ? notices.map(([d, acct, r]) => `${d},${acct},"${r}"`) : ["None recorded,-,-"];
  return [
    "Record,Supplier bank detail change notices",
    `Source,"${co} AP file"`,
    `Supplier ID,${s.supplierId}`,
    `Supplier,"${s.name}"`,
    "",
    "Effective on,New remittance account,Request received",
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
        <tr><th>From</th><td>${esc(m.from.name)} (${m.from.personId})</td></tr>
        <tr><th>To</th><td>${esc(m.to.name)} (${m.to.personId})</td></tr>
        <tr><th>Sent</th><td>${m.sent}</td></tr>
        <tr><th>Subject</th><td>${esc(m.subject)}</td></tr>
      </table><div class="body"><p>${esc(m.body)}</p></div></div>`,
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
  opts?: { approvedBy?: StaffRow; approvalEnteredBy?: StaffRow; approvalEnteredLabel?: string; approvalRoute?: string },
): string {
  const apprRows = opts?.approvedBy
    ? `\n      <tr><th>Approved by</th><td>${esc(opts.approvedBy.name)} (${opts.approvedBy.personId})</td></tr>` +
      (opts.approvalEnteredBy
        ? `\n      <tr><th>${esc(opts.approvalEnteredLabel ?? "Approval recorded by")}</th><td>${esc(opts.approvalEnteredBy.name)} (${opts.approvalEnteredBy.personId})</td></tr>`
        : "") +
      (opts.approvalRoute ? `\n      <tr><th>Approval route</th><td>${esc(opts.approvalRoute)}</td></tr>` : "")
    : "";
  return `<!doctype html><html><head><title>Purchase order ${poNo}</title></head><body>
    <h1>Purchase order</h1>
    <table>
      <tr><th>No.</th><td>${poNo}</td></tr>
      <tr><th>Order date</th><td>${orderDate}</td></tr>
      <tr><th>Supplier</th><td>${esc(s.name)}</td></tr>
      <tr><th>Supplier ID</th><td>${s.supplierId}</td></tr>
      <tr><th>Category</th><td>${s.category}</td></tr>
      <tr><th>Requested by</th><td>${esc(requester.name)} (${requester.personId})</td></tr>
      <tr><th>Payment terms</th><td>${s.termsDays} days</td></tr>
      <tr><th>Order total</th><td>USD ${amount.toFixed(2)}</td></tr>${apprRows}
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
            `<tr><td>${c.ref}</td><td>${c.type}</td><td>${c.signedOn}</td><td>${c.start}</td><td>${c.end}</td><td>USD ${c.value.toFixed(2)}</td></tr>`,
        )
        .join("")
    : `<tr><td>None recorded</td><td>-</td><td>-</td><td>-</td><td>-</td><td>-</td></tr>`;
  return `<!doctype html><html><head><title>Contract file ${partyId}</title></head><body>
    <h1>Contract file — ${esc(partyName)} (${partyId})</h1>
    <table>
      <tr><th>Party ID</th><td>${partyId}</td></tr>
      <tr><th>Name</th><td>${esc(partyName)}</td></tr>
    </table>
    <h3>Executed agreements</h3>
    <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
    <tbody>${rows}</tbody></table></body></html>`;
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
        `<tr><td>${l.line}</td><td>${esc(l.category)}</td><td>${esc(l.merchant)}</td><td>${l.date}</td><td>${l.claimed.toFixed(2)}</td><td>${esc(l.note ?? "-")}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html><head><title>Expense claim form ${claimNo}</title></head><body>
    <h1>Expense claim form</h1>
    <table>
      <tr><th>Claim</th><td>${claimNo}</td></tr>
      <tr><th>Submitted on</th><td>${submittedOn}</td></tr>
      <tr><th>Claimant</th><td>${esc(claimant.name)}</td></tr>
      <tr><th>Employee number</th><td>${claimant.employeeNo}</td></tr>
      <tr><th>Person ID</th><td>${claimant.personId}</td></tr>
      <tr><th>Approved by</th><td>${esc(approver.name)} (${approver.personId})</td></tr>
      <tr><th>Reimbursed to account</th><td>${payrollAccount}</td></tr>
    </table>
    <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th><th>Note</th></tr></thead>
    <tbody>${body}</tbody></table>
    <table><tr><th>Total claimed</th><td>USD ${total.toFixed(2)}</td></tr></table></body></html>`;
}

function receiptHtml(
  receiptNo: string,
  merchant: string,
  date: string,
  amount: number,
  opts?: { idLabel?: string; dateLabel?: string },
): string {
  const preTax = +(amount / 1.06).toFixed(2);
  const tax = +(amount - preTax).toFixed(2);
  const idLabel = opts?.idLabel ?? "Receipt ID";
  const dateLabel = opts?.dateLabel ?? "Transaction date";
  return `<!doctype html><html><head><title>Receipt ${receiptNo}</title></head><body>
    <div class="c"><div class="name">${esc(merchant)}</div></div>
    <table><tr><td>${esc(idLabel)}</td><td>${receiptNo}</td></tr><tr><td>${esc(dateLabel)}</td><td>${date}</td></tr></table>
    <table><tr><td>Subtotal</td><td>${preTax.toFixed(2)}</td></tr><tr><td>Tax</td><td>${tax.toFixed(2)}</td></tr><tr><td>Total</td><td>USD ${amount.toFixed(2)}</td></tr></table>
  </body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 8601,
    companyName: "Kestrel Avionics & Telemetry Corp",
    companyCode: "KAT86",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 500,
    goodsThreeWayLimit: 25000,
    managerApprovalLimit: 10000,
    paymentTermsDays: 30,
    memoStyle: "practice",
  };

  const world = createAugmentedWorld(profile, { baseOnlyNoise: true });
  const { freeRecords } = world;

  // Strip orphan residual lines from base schemes.
  freeRecords.ledger = freeRecords.ledger.filter(
    (l) => !/^(?:PAYREF-S1-|PAYREF-D1-|PAYREF-D2-|INV-620|PAYREF-C1-|DN-990)/.test(l.documentNumber),
  );

  const staffById = new Map(freeRecords.staff.map((p) => [p.personId, p]));
  const person = (id: string): StaffRow => {
    const p = staffById.get(id);
    if (!p) throw new Error(`Missing staff ${id}`);
    return p;
  };

  const cfo = person("p-00002");
  const procDir = person("p-00004");
  const apClerkClean = person("p-00007");
  const culpritP6 = person("p-00011"); // Department manager, Quality (managerApprovalLimit = 10,000)
  const cleanMgrDecoy = person("p-00012"); // Department manager, Operations
  const treasury = person("p-00017");
  const culpritP2 = person("p-00018"); // Accounts payable supervisor
  const culpritP3 = person("p-00023"); // Field service technician
  const cleanTripEmp = person("p-00027"); // Clean field employee for multi-day trip decoy

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-r06-8601-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P3): Consecutive-day split expense claims (`p3_split_expense_consecutive_days`, culprit p-00023)
  // =========================================================================
  // Employee splits a single large unauthorized expense (USD 680..740, above the USD 500 second-approval threshold)
  // into two consecutive-day claims with distinct non-round amounts (each USD 333..374, well below 0.9 * 500 = 450),
  // both referencing the same single merchant receipt (labelled "Receipt ID" and dated in DD/MM/YYYY format).
  {
    const mgr = culpritP6; // p-00011
    const culpritHomeAddr = "4120 Foundry Row; Redport";
    const culpritPayrollAcct = "ACCT-860100000023";

    // Remove background expense claims for p-00023 and p-00027 so their claim history is deterministic.
    freeRecords.ledger = freeRecords.ledger.filter(
      (l) =>
        !(
          l.source === "Expense Claims" &&
          (l.preparerId === culpritP3.personId || l.preparerId === cleanTripEmp.personId)
        ),
    );

    const normalClaims = [
      { date: "2025-01-16", docNo: "EC-8601", amt: 114.3 },
      { date: "2025-04-09", docNo: "EC-8602", amt: 152.8 },
      { date: "2025-07-15", docNo: "EC-8603", amt: 138.4 },
    ];
    for (const nc of normalClaims) {
      world.postBalanced({
        date: nc.date,
        source: "Expense Claims",
        docNo: nc.docNo,
        memo: `Expense claim ${nc.docNo} employee ${culpritP3.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: nc.amt,
        preparer: culpritP3,
        approver: mgr,
      });
    }

    const splitIncidents = [
      {
        d1: "2025-02-18",
        d2: "2025-02-19",
        c1: "EC-8611",
        c2: "EC-8612",
        amt1: 346.4,
        amt2: 333.6,
        totalAmt: 680.0,
        rcptNo: "R-8611",
        expDateEu: "18/02/2025",
        merchant: "Harborview Steakhouse",
        category: "Meals and entertainment",
      },
      {
        d1: "2025-05-13",
        d2: "2025-05-14",
        c1: "EC-8621",
        c2: "EC-8622",
        amt1: 368.75,
        amt2: 351.25,
        totalAmt: 720.0,
        rcptNo: "R-8621",
        expDateEu: "13/05/2025",
        merchant: "Crestline Private Dining",
        category: "Meals and entertainment",
      },
      {
        d1: "2025-08-19",
        d2: "2025-08-20",
        c1: "EC-8631",
        c2: "EC-8632",
        amt1: 341.8,
        amt2: 348.2,
        totalAmt: 690.0,
        rcptNo: "R-8631",
        expDateEu: "19/08/2025",
        merchant: "Bayfront Yacht Club",
        category: "Lodging",
      },
      {
        d1: "2025-11-04",
        d2: "2025-11-05",
        c1: "EC-8641",
        c2: "EC-8642",
        amt1: 374.15,
        amt2: 365.85,
        totalAmt: 740.0,
        rcptNo: "R-8641",
        expDateEu: "04/11/2025",
        merchant: "Grand Pinnacle Lounge",
        category: "Meals and entertainment",
      },
    ];

    const guiltyTxs: string[] = [];
    const sharedPers = mkDoc(
      `personnel_file-${culpritP3.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP3, mgr, culpritHomeAddr, culpritPayrollAcct, 4480, "2022-03-14", {
        homeAddrLabel: "Residential home address",
        payrollAcctLabel: "Salary bank IBAN",
      }),
    );

    for (const p of splitIncidents) {
      const tx1 = world.postBalanced({
        date: p.d1,
        source: "Expense Claims",
        docNo: p.c1,
        memo: `Expense claim ${p.c1} employee ${culpritP3.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: p.amt1,
        preparer: culpritP3,
        approver: mgr,
      });
      const tx2 = world.postBalanced({
        date: p.d2,
        source: "Expense Claims",
        docNo: p.c2,
        memo: `Expense claim ${p.c2} employee ${culpritP3.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: p.amt2,
        preparer: culpritP3,
        approver: mgr,
      });
      guiltyTxs.push(tx1, tx2);

      const cf1 = mkDoc(
        `claim_form-${tx1}.html`,
        "text/html",
        claimFormHtml(p.c1, p.d1, culpritP3, culpritPayrollAcct, mgr, [
          {
            line: 1,
            category: p.category,
            merchant: p.merchant,
            date: p.expDateEu,
            claimed: p.amt1,
            note: `Part 1 of receipt ${p.rcptNo}`,
          },
        ]),
      );
      const cf2 = mkDoc(
        `claim_form-${tx2}.html`,
        "text/html",
        claimFormHtml(p.c2, p.d2, culpritP3, culpritPayrollAcct, mgr, [
          {
            line: 1,
            category: p.category,
            merchant: p.merchant,
            date: p.expDateEu,
            claimed: p.amt2,
            note: `Part 2 of receipt ${p.rcptNo}`,
          },
        ]),
      );
      const rcpt = mkDoc(
        `expense_receipt-${tx2}.1.html`,
        "text/html",
        receiptHtml(p.rcptNo, p.merchant, p.expDateEu, p.totalAmt, {
          idLabel: "Receipt ID",
          dateLabel: "Date",
        }),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx2}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx2,
          [tx1, tx2, culpritP3.personId],
          [[`${p.d2} 14:15`, culpritP3, tx2, "expenses", "dup_check", "flagged", "overridden"]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx2}.html`,
        "text/html",
        correspondenceHtml(tx2, [
          {
            from: culpritP3,
            to: mgr,
            sent: `${p.d2} 14:20`,
            subject: `Split reimbursement ${p.c1} & ${p.c2} (${p.merchant})`,
            body: `Please approve ${p.c1} and ${p.c2}; I booked the USD ${p.totalAmt.toFixed(2)} receipt ${p.rcptNo} from ${p.expDateEu} across two consecutive claims myself so neither claim would trigger the USD 500 second-approval review.`,
          },
        ]),
      );
      const bundle = [cf1, cf2, rcpt, chDoc, corrDoc, sharedPers];
      world.attachDocs(tx1, bundle);
      world.attachDocs(tx2, bundle);
    }

    world.addScheme({
      schemeId: "p3_split_expense_consecutive_days",
      label: "Consecutive-day split expense claims sharing a single receipt above second-approval threshold",
      patternId: "P3",
      kind: "solo",
      culpritIds: [culpritP3.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 single receipts (USD 680..740) each split across two consecutive-day expense claims (USD 333..374, well below 0.9*500) by ${culpritP3.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 2 (P2): Silent mid-year bank redirect without duplicate invoices (`p2_silent_bank_redirect_no_dup`, culprit p-00018)
  // =========================================================================
  // Established services supplier has 6 normal H1 invoices paid at 29-31 day lag.
  // Mid-year (2025-07-14), AP supervisor p-00018 redirects the supplier's bank account via an unverified notice
  // to an account at p-00018's home address, and rushes 4 H2 invoices through at 1-2 day payment lag.
  {
    const culpritHomeAddr = "8840 Beacon Hill Road; Redport";
    const culpritPayrollAcct = "ACCT-860100000018";
    const legitAcct = "ACCT-860100002801";
    const divertedAcct = "ACCT-860100009918";

    const svcSup = {
      supplierId: "supplier-00028",
      name: "Vanguard Industrial Testing Services",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-86012801",
      regAddress: "400 Commerce Parkway; Redport",
      bankAccount: divertedAcct,
      ownerName: "Eleanor V. Vance",
      onboardedOn: "2022-05-10",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: svcSup.supplierId,
      name: svcSup.name,
      category: svcSup.category,
      city: svcSup.city,
    });

    // 6 clean H1 historical invoices paid at normal 29-31 day lag to legitAcct
    const h1Schedule = [
      { invDate: "2025-01-10", payDate: "2025-02-09", invNo: "INV-96101", amt: 6420.5 },
      { invDate: "2025-02-11", payDate: "2025-03-13", invNo: "INV-96102", amt: 6890.25 },
      { invDate: "2025-03-12", payDate: "2025-04-11", invNo: "INV-96103", amt: 7115.8 },
      { invDate: "2025-04-14", payDate: "2025-05-14", invNo: "INV-96104", amt: 6740.6 },
      { invDate: "2025-05-12", payDate: "2025-06-11", invNo: "INV-96105", amt: 7310.45 },
      { invDate: "2025-06-11", payDate: "2025-07-11", invNo: "INV-96106", amt: 6985.3 },
    ];
    for (const [idx, s] of h1Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${svcSup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R6P2-H1-${idx + 1}`,
        memo: `AP pymt - ${svcSup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      const cleanBundle = [
        mkDoc(
          `vendor_master-${svcSup.supplierId}-h1.csv`,
          "text/csv",
          vendorMasterCsv(profile.companyName, { ...svcSup, bankAccount: legitAcct }),
        ),
        mkDoc(
          `account_holder-${legitAcct}.html`,
          "text/html",
          accountHolderHtml(legitAcct, svcSup.name, svcSup.regAddress, "Redport Commercial Bank"),
        ),
      ];
      world.attachDocs(apTx, cleanBundle);
      world.attachDocs(cdTx, cleanBundle);
    }

    // 4 H2 post-redirect invoices rushed through at 1-2 day lag after silent bank change on 2025-07-14
    const h2Schedule = [
      { invDate: "2025-07-16", payDate: "2025-07-17", invNo: "INV-96201", amt: 7480.4 },
      { invDate: "2025-08-18", payDate: "2025-08-20", invNo: "INV-96202", amt: 7910.85 },
      { invDate: "2025-09-22", payDate: "2025-09-23", invNo: "INV-96203", amt: 8245.6 },
      { invDate: "2025-10-20", payDate: "2025-10-22", invNo: "INV-96204", amt: 7765.35 },
    ];
    const guiltyTxs: string[] = [];
    const h2Pairs: Array<{ apTx: string; cdTx: string; s: (typeof h2Schedule)[number] }> = [];
    for (const [idx, s] of h2Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${svcSup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culpritP2,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R6P2-H2-${idx + 1}`,
        memo: `AP pymt - ${svcSup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      h2Pairs.push({ apTx, cdTx, s });
    }

    const sharedVM = mkDoc(
      `vendor_master-${svcSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, svcSup, { bankLabel: "Beneficiary IBAN" }),
    );
    const sharedVNotice = mkDoc(
      `vendor_change_history-${svcSup.supplierId}.csv`,
      "text/csv",
      vendorBankNoticeCsv(profile.companyName, svcSup, [
        ["14/07/2025", divertedAcct, "unverified email PDF notice; callback verification skipped"],
      ]),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${divertedAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        divertedAcct,
        "Vanguard Testing Remittance Trust",
        culpritHomeAddr,
        "bank change notice",
        h2Schedule[0]!.payDate,
        h2Pairs[0]!.cdTx,
        culpritP2,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${divertedAcct}.html`,
      "text/html",
      accountHolderHtml(divertedAcct, "Vanguard Testing Remittance Trust", culpritHomeAddr, "Harbor Trust Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP2.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP2, cfo, culpritHomeAddr, culpritPayrollAcct, 8200, "2020-08-17", {
        homeAddrLabel: "Residential home address",
        payrollAcctLabel: "Salary bank IBAN",
      }),
    );

    for (const { apTx, cdTx, s } of h2Pairs) {
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          apTx,
          [apTx, cdTx, svcSup.supplierId],
          [["2025-07-14 11:20", culpritP2, svcSup.supplierId, "vendors", "bank_notice", legitAcct, divertedAcct]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culpritP2,
            to: treasury,
            sent: `${s.invDate} 16:05`,
            subject: `Expedite payment for ${svcSup.name} (${s.invNo})`,
            body: `Please release ${s.invNo} immediately in tomorrow's urgent run to the updated remittance account ${divertedAcct}; I approved the invoice and updated the bank details myself.`,
          },
        ]),
      );
      const bundle = [sharedVM, sharedVNotice, sharedPayee, sharedHolder, sharedPers, chDoc, corrDoc];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p2_silent_bank_redirect_no_dup",
      label:
        "Silent mid-year supplier bank account redirect with payment-velocity regime shift (no duplicate invoices)",
      patternId: "P2",
      kind: "solo",
      culpritIds: [culpritP2.personId],
      guiltyTxIds: guiltyTxs,
      description: `Mid-year bank redirect on established supplier ${svcSup.name} by ${culpritP2.personId} without duplicate invoices, shifting payment lag from 30d in H1 to 1-2d in H2`,
    });
  }

  // =========================================================================
  // SCHEME 3 (P6): Biweekly threshold-straddling split purchases (`p6_biweekly_split_po`, culprit p-00011)
  // =========================================================================
  // Manager (limit USD 10,000) splits two large orders to an undisclosed supplier into 4 invoices spaced
  // 4 days apart across a 12-day span (outside the 7-day split_po window), each priced at 0.76-0.82 * limit
  // (below the 0.85 * limit floor), summing to > 3.1 * limit per 12-day burst, paid on normal 30-day terms.
  {
    const culpritHomeAddr = "2710 Quarry Ridge Road; Redport";
    const culpritPayrollAcct = "ACCT-860100000011";
    const splitSup = {
      supplierId: "supplier-00030",
      name: "Aegis Precision Metrology LLC",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-86013001",
      regAddress: culpritHomeAddr,
      bankAccount: culpritPayrollAcct, // shared via "Beneficiary IBAN" / "Salary bank IBAN"
      ownerName: "Aegis Corporate Nominees Ltd",
      onboardedOn: "2025-02-01",
      onboardedBy: culpritP6,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: splitSup.supplierId,
      name: splitSup.name,
      category: splitSup.category,
      city: splitSup.city,
    });

    const splitSchedule = [
      // Burst 1: 4 invoices spaced 4 days apart (12-day span: Mar 3 .. Mar 15), sum = USD 31,560.90
      { invDate: "2025-03-03", payDate: "2025-04-02", invNo: "INV-96301", poNo: "PO-86301", amt: 7642.5 },
      { invDate: "2025-03-07", payDate: "2025-04-06", invNo: "INV-96302", poNo: "PO-86302", amt: 8118.25 },
      { invDate: "2025-03-11", payDate: "2025-04-10", invNo: "INV-96303", poNo: "PO-86303", amt: 7835.75 },
      { invDate: "2025-03-15", payDate: "2025-04-14", invNo: "INV-96304", poNo: "PO-86304", amt: 7964.4 },
      // Burst 2: 4 invoices spaced 4 days apart (12-day span: Sep 2 .. Sep 14), sum = USD 31,857.80
      { invDate: "2025-09-02", payDate: "2025-10-02", invNo: "INV-96305", poNo: "PO-86305", amt: 7715.8 },
      { invDate: "2025-09-06", payDate: "2025-10-06", invNo: "INV-96306", poNo: "PO-86306", amt: 8204.6 },
      { invDate: "2025-09-10", payDate: "2025-10-10", invNo: "INV-96307", poNo: "PO-86307", amt: 7892.3 },
      { invDate: "2025-09-14", payDate: "2025-10-14", invNo: "INV-96308", poNo: "PO-86308", amt: 8045.1 },
    ];

    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof splitSchedule)[number] }> = [];
    for (const [idx, s] of splitSchedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${splitSup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culpritP6,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R6P6-0${idx + 1}`,
        memo: `AP pymt - ${splitSup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx);
      pairs.push({ apTx, cdTx, s });
    }

    const sharedVM = mkDoc(
      `vendor_master-${splitSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, splitSup, { bankLabel: "Beneficiary IBAN" }),
    );
    const sharedReg = mkDoc(
      `registry_extract-${splitSup.regNo}.html`,
      "text/html",
      registryHtml(splitSup.regNo, splitSup.name, culpritHomeAddr, splitSup.ownerName, "2024-12-10"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${splitSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        splitSup.bankAccount,
        splitSup.name,
        culpritHomeAddr,
        "supplier master",
        splitSchedule[0]!.payDate,
        pairs[0]!.cdTx,
        culpritP6,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${splitSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(splitSup.bankAccount, splitSup.name, culpritHomeAddr, "Redport National Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP6.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP6, procDir, culpritHomeAddr, culpritPayrollAcct, 9600, "2020-05-14", {
        homeAddrLabel: "Residential home address",
        payrollAcctLabel: "Salary bank IBAN",
      }),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culpritP6.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP6),
    );

    for (const { apTx, cdTx, s } of pairs) {
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, splitSup, culpritP6, s.amt, {
          approvedBy: procDir,
          approvalEnteredBy: culpritP6,
          approvalEnteredLabel: "Approval entered by",
          approvalRoute: "threshold split override",
        }),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          apTx,
          [apTx, cdTx, splitSup.supplierId],
          [[`${s.invDate} 10:05`, culpritP6, apTx, "purchases", "control", "threshold_split_check", "overridden"]],
          {
            onboardedOn: splitSup.onboardedOn,
            onboardedBy: culpritP6,
          },
        ),
      );
      const bundle = [poDoc, sharedVM, sharedReg, sharedPayee, sharedHolder, sharedPers, sharedDiscl, chDoc];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p6_biweekly_split_po",
      label: "Threshold-straddling 12-day split purchase clusters at 0.76-0.82x approval limit",
      patternId: "P6",
      kind: "solo",
      culpritIds: [culpritP6.personId],
      guiltyTxIds: guiltyTxs,
      description: `Two 4-invoice purchase clusters to ${splitSup.name} spaced 4 days apart (12-day span) at 0.76-0.82x manager limit approved by ${culpritP6.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P3 split expense): Legitimate 3-day business trip (`decoy_legit_multiday_trip`)
  // =========================================================================
  {
    const mgr = cleanMgrDecoy;
    const tripHomeAddr = "1120 Maple Terrace; Millhaven";
    const tripPayrollAcct = "ACCT-860100000027";
    const tripPers = mkDoc(
      `personnel_file-${cleanTripEmp.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, cleanTripEmp, mgr, tripHomeAddr, tripPayrollAcct, 4600, "2021-09-01"),
    );

    const tripDays = [
      {
        date: "2025-04-22",
        dateEu: "22/04/2025",
        docNo: "EC-8691",
        rcptNo: "R-8691",
        merchant: "Airport Express Rail & Shuttle",
        category: "Travel",
        amt: 264.3,
      },
      {
        date: "2025-04-23",
        dateEu: "23/04/2025",
        docNo: "EC-8692",
        rcptNo: "R-8692",
        merchant: "Midtown Courtyard Hotel",
        category: "Lodging",
        amt: 258.4,
      },
      {
        date: "2025-04-24",
        dateEu: "24/04/2025",
        docNo: "EC-8693",
        rcptNo: "R-8693",
        merchant: "Harbor Conference Catering",
        category: "Meals and entertainment",
        amt: 271.15,
      },
    ];
    const decoyTxs: string[] = [];
    for (const d of tripDays) {
      const tx = world.postBalanced({
        date: d.date,
        source: "Expense Claims",
        docNo: d.docNo,
        memo: `Expense claim ${d.docNo} employee ${cleanTripEmp.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: d.amt,
        preparer: cleanTripEmp,
        approver: mgr,
      });
      decoyTxs.push(tx);
      const cf = mkDoc(
        `claim_form-${tx}.html`,
        "text/html",
        claimFormHtml(d.docNo, d.date, cleanTripEmp, tripPayrollAcct, mgr, [
          {
            line: 1,
            category: d.category,
            merchant: d.merchant,
            date: d.dateEu,
            claimed: d.amt,
            note: `Receipt ${d.rcptNo}`,
          },
        ]),
      );
      const rcpt = mkDoc(
        `expense_receipt-${tx}.1.html`,
        "text/html",
        receiptHtml(d.rcptNo, d.merchant, d.dateEu, d.amt, { idLabel: "Receipt ID", dateLabel: "Date" }),
      );
      world.attachDocs(tx, [cf, rcpt, tripPers]);
    }

    world.addDecoy({
      decoyId: "decoy_legit_multiday_trip",
      kind: "legitimate_multiday_business_trip",
      personIds: [cleanTripEmp.personId],
      txIds: decoyTxs,
      description:
        "Clean employee on a 1-off 3-day business trip submitting consecutive-day claims backed by separate daily merchant receipts",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P2 silent bank redirect): Verified corporate bank migration (`decoy_verified_bank_migration`)
  // =========================================================================
  {
    const migSup = {
      supplierId: "supplier-00029",
      name: "Meridian Environmental Compliance LLC",
      category: "services" as const,
      city: "Millhaven",
      regNo: "REG-86012901",
      regAddress: "900 Industrial Boulevard; Millhaven",
      bankAccount: "ACCT-860100002902",
      ownerName: "David K. Sterling",
      onboardedOn: "2021-03-15",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: migSup.supplierId,
      name: migSup.name,
      category: migSup.category,
      city: migSup.city,
    });

    const migSchedule = [
      { invDate: "2025-02-10", payDate: "2025-03-12", invNo: "INV-96901", amt: 5420.0 },
      { invDate: "2025-04-14", payDate: "2025-05-14", invNo: "INV-96902", amt: 5680.5 },
      { invDate: "2025-06-16", payDate: "2025-07-16", invNo: "INV-96903", amt: 5510.25 },
      { invDate: "2025-08-18", payDate: "2025-09-17", invNo: "INV-96904", amt: 5790.75 },
      { invDate: "2025-10-15", payDate: "2025-11-14", invNo: "INV-96905", amt: 5620.4 },
    ];
    const decoyTxs: string[] = [];
    for (const [idx, s] of migSchedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${migSup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R6CD2-0${idx + 1}`,
        memo: `AP pymt - ${migSup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      decoyTxs.push(apTx, cdTx);
      const bundle = [
        mkDoc(`vendor_master-${migSup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, migSup)),
        mkDoc(
          `account_holder-${migSup.bankAccount}.html`,
          "text/html",
          accountHolderHtml(migSup.bankAccount, migSup.name, migSup.regAddress, "Millhaven Corporate Bank"),
        ),
      ];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addDecoy({
      decoyId: "decoy_verified_bank_migration",
      kind: "verified_supplier_bank_migration",
      personIds: [apClerkClean.personId, procDir.personId, treasury.personId],
      txIds: decoyTxs,
      description:
        "Established services supplier migrating corporate bank account mid-year with consistent 30-day payment lag and verified corporate account ownership",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 3 (for P6 biweekly split PO): Scheduled semi-monthly framework call-offs (`decoy_framework_calloffs_biweekly`)
  // =========================================================================
  {
    const fwSup = {
      supplierId: "supplier-00031",
      name: "Summit Calibration & Testing Partners",
      category: "services" as const,
      city: "Millhaven",
      regNo: "REG-86013101",
      regAddress: "620 Technology Drive; Millhaven",
      bankAccount: "ACCT-860100003101",
      ownerName: "Rachel M. Thornton",
      onboardedOn: "2022-01-20",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: fwSup.supplierId,
      name: fwSup.name,
      category: fwSup.category,
      city: fwSup.city,
    });

    // Scheduled call-offs spaced 16 days apart (at most 1-2 invoices in any 14-day window!)
    const calloffDates = ["2025-03-01", "2025-03-17", "2025-04-02", "2025-04-18", "2025-05-05", "2025-05-21"];
    const calloffAmts = [7810.0, 7940.5, 7725.0, 8040.25, 7885.75, 7690.0];
    const decoyTxs: string[] = [];
    const contractDoc = mkDoc(
      `contract_file-${fwSup.supplierId}.html`,
      "text/html",
      contractFileHtml(fwSup.supplierId, fwSup.name, [
        {
          ref: "FW-2025-09",
          type: "framework_calloff",
          signedOn: "2024-12-15",
          start: "2025-01-01",
          end: "2025-12-31",
          value: 120000,
        },
      ]),
    );
    const vmDoc = mkDoc(
      `vendor_master-${fwSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, fwSup),
    );
    const regDoc = mkDoc(
      `registry_extract-${fwSup.regNo}.html`,
      "text/html",
      registryHtml(fwSup.regNo, fwSup.name, fwSup.regAddress, fwSup.ownerName, "2018-09-10"),
    );

    for (let i = 0; i < calloffDates.length; i++) {
      const invDate = calloffDates[i]!;
      const amt = calloffAmts[i]!;
      const invNo = `INV-9695${i + 1}`;
      const apTx = world.postBalanced({
        date: invDate,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `${fwSup.name} inv ${invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: amt,
        preparer: apClerkClean,
        approver: cleanMgrDecoy,
      });
      decoyTxs.push(apTx);
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(`PO-9695${i + 1}`, invDate, fwSup, cleanMgrDecoy, amt),
      );
      world.attachDocs(apTx, [poDoc, contractDoc, vmDoc, regDoc]);
    }

    world.addDecoy({
      decoyId: "decoy_framework_calloffs_biweekly",
      kind: "scheduled_framework_calloffs",
      personIds: [cleanMgrDecoy.personId],
      txIds: decoyTxs,
      description:
        "Scheduled semi-monthly call-off deliveries spaced 16 days apart under an active annual framework agreement",
    });
  }

  return world.finalize(
    "round-06-subtle-evasions",
    "Round 6 Subtle Evasions & Document/Date Variations: P3 consecutive-day split expense claims + P2 silent mid-year bank redirect with payment-velocity collapse + P6 12-day threshold-straddling split POs + 3 P0 counter-decoys",
    25,
  );
}
