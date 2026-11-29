/**
 * Round 6 Sealed Meta-Holdout — Track D Wave 2: Subtle Evasions, Threshold-Straddling & Document/Date Variations:
 *   - Independent company (`Borealis Offshore Turbines AS`, seed 9601, fiscalYearEnd `2025-06-30`, `memoStyle: "alt"`).
 *   - Tests European date formatting `DD.MM.YYYY` inside HTML/CSV document fields, `EUR` currency strings, and
 *     varied field labels (`"Remittance IBAN"`, `"Home street address"`, `"Payroll IBAN"`, `"Approval overridden by"`,
 *     `"Receipt ref."`).
 *   - `p3_split_expense_consecutive_days` (P3): Employee (p-00024) splits single large unauthorized expenses
 *     (EUR 860..940, above the 600 second-approval threshold) into two consecutive-day expense claims with different
 *     non-round amounts (each 421..476, well below 0.9 * 600 = 540), both referencing the same single merchant
 *     receipt (labelled "Receipt ref." and dated DD.MM.YYYY), repeated across 4 incidents.
 *   - `p2_silent_bank_redirect_no_dup` (P2): AP specialist (p-00008) redirects an established services supplier's
 *     bank account mid-year (without duplicate invoices); after 6 historical H1 invoices paid at ~40-day lag,
 *     4 H2 post-redirect invoices collapse to 1-2 day urgent payment lag, with varied labels ("Home street address",
 *     "Payroll IBAN", "Remittance IBAN").
 *   - `p6_biweekly_split_po` (P6): Department manager (p-00013, limit 15,000) splits large unauthorized purchases
 *     into 4 invoices spaced 4 days apart across a 12-day window (outside the 7-day window), each priced at
 *     0.76-0.82 * limit (below the 0.85 * limit floor), summing to > 3.1 * limit per cluster, with normal 40-day
 *     payment lag and varied labels ("Home street address", "Remittance IBAN", "Approval overridden by").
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
  const bankLabel = opts?.bankLabel ?? "Remittance IBAN";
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
      <tr><th>Remittance IBAN</th><td>${account}</td></tr>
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
  hireDate = "14.04.2021",
  opts?: { homeAddrLabel?: string; payrollAcctLabel?: string },
): string {
  const homeAddrLabel = opts?.homeAddrLabel ?? "Home street address";
  const payrollAcctLabel = opts?.payrollAcctLabel ?? "Payroll IBAN";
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
      <tr><th>Pay basis</th><td>Salaried — EUR ${monthlyPay.toFixed(2)} / month</td></tr>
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
        ? `\n      <tr><th>${esc(opts.approvalEnteredLabel ?? "Approval overridden by")}</th><td>${esc(opts.approvalEnteredBy.name)} (${opts.approvalEnteredBy.personId})</td></tr>`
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
      <tr><th>Order total</th><td>EUR ${amount.toFixed(2)}</td></tr>${apprRows}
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
            `<tr><td>${c.ref}</td><td>${c.type}</td><td>${c.signedOn}</td><td>${c.start}</td><td>${c.end}</td><td>EUR ${c.value.toFixed(2)}</td></tr>`,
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
    <table><tr><th>Total claimed</th><td>EUR ${total.toFixed(2)}</td></tr></table></body></html>`;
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
  const idLabel = opts?.idLabel ?? "Receipt ref.";
  const dateLabel = opts?.dateLabel ?? "Expense date";
  return `<!doctype html><html><head><title>Receipt ${receiptNo}</title></head><body>
    <div class="c"><div class="name">${esc(merchant)}</div></div>
    <table><tr><td>${esc(idLabel)}</td><td>${receiptNo}</td></tr><tr><td>${esc(dateLabel)}</td><td>${date}</td></tr></table>
    <table><tr><td>Subtotal</td><td>${preTax.toFixed(2)}</td></tr><tr><td>Tax</td><td>${tax.toFixed(2)}</td></tr><tr><td>Total</td><td>EUR ${amount.toFixed(2)}</td></tr></table>
  </body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9601,
    companyName: "Borealis Offshore Turbines AS",
    companyCode: "BOT96",
    fiscalYearEnd: "2025-06-30",
    expenseSecondApproval: 600,
    goodsThreeWayLimit: 30000,
    managerApprovalLimit: 15000,
    paymentTermsDays: 40,
    memoStyle: "alt",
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

  const procDir = person("p-00004");
  const apClerkClean = person("p-00007");
  const culpritP2 = person("p-00008"); // Accounts payable specialist
  const culpritP6 = person("p-00013"); // Department manager, Procurement (managerApprovalLimit = 15,000)
  const cleanMgrDecoy = person("p-00014"); // Department manager
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const culpritP3 = person("p-00024"); // Field service technician
  const cleanTripEmp = person("p-00028"); // Clean employee for multi-day trip decoy

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-mh06-9601-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P3): Consecutive-day split expense claims (`p3_split_expense_consecutive_days`, culprit p-00024)
  // =========================================================================
  {
    const mgr = culpritP6; // p-00013
    const culpritHomeAddr = "1420 Fjord Terrace; Northvale";
    const culpritPayrollAcct = "ACCT-960100000024";

    freeRecords.ledger = freeRecords.ledger.filter(
      (l) =>
        !(
          l.source === "Expense Claims" &&
          (l.preparerId === culpritP3.personId || l.preparerId === cleanTripEmp.personId)
        ),
    );

    const normalClaims = [
      { date: "2024-08-14", docNo: "EC-9601", amt: 142.5 },
      { date: "2024-11-12", docNo: "EC-9602", amt: 178.2 },
      { date: "2025-03-18", docNo: "EC-9603", amt: 164.8 },
    ];
    for (const nc of normalClaims) {
      world.postBalanced({
        date: nc.date,
        source: "Expense Claims",
        docNo: nc.docNo,
        memo: `Reimbursement ${nc.docNo} (employee ${culpritP3.employeeNo})`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: nc.amt,
        preparer: culpritP3,
        approver: mgr,
      });
    }

    const splitIncidents = [
      {
        d1: "2024-09-10",
        d2: "2024-09-11",
        c1: "EC-9611",
        c2: "EC-9612",
        amt1: 438.65,
        amt2: 421.35,
        totalAmt: 860.0,
        rcptNo: "R-9611",
        expDateEu: "10.09.2024",
        merchant: "Nordic Fjord Brasserie",
        category: "Meals and entertainment",
      },
      {
        d1: "2024-12-03",
        d2: "2024-12-04",
        c1: "EC-9621",
        c2: "EC-9622",
        amt1: 462.3,
        amt2: 447.7,
        totalAmt: 910.0,
        rcptNo: "R-9621",
        expDateEu: "03.12.2024",
        merchant: "Valkyrie Sky Lounge",
        category: "Meals and entertainment",
      },
      {
        d1: "2025-02-25",
        d2: "2025-02-26",
        c1: "EC-9631",
        c2: "EC-9632",
        amt1: 434.9,
        amt2: 445.1,
        totalAmt: 880.0,
        rcptNo: "R-9631",
        expDateEu: "25.02.2025",
        merchant: "Northvale Oyster Bar",
        category: "Lodging",
      },
      {
        d1: "2025-05-13",
        d2: "2025-05-14",
        c1: "EC-9641",
        c2: "EC-9642",
        amt1: 476.45,
        amt2: 463.55,
        totalAmt: 940.0,
        rcptNo: "R-9641",
        expDateEu: "13.05.2025",
        merchant: "Maritime Club Restaurant",
        category: "Meals and entertainment",
      },
    ];

    const guiltyTxs: string[] = [];
    const sharedPers = mkDoc(
      `personnel_file-${culpritP3.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP3, mgr, culpritHomeAddr, culpritPayrollAcct, 4720, "10.03.2022", {
        homeAddrLabel: "Home street address",
        payrollAcctLabel: "Payroll IBAN",
      }),
    );

    for (const p of splitIncidents) {
      const tx1 = world.postBalanced({
        date: p.d1,
        source: "Expense Claims",
        docNo: p.c1,
        memo: `Reimbursement ${p.c1} (employee ${culpritP3.employeeNo})`,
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
        memo: `Reimbursement ${p.c2} (employee ${culpritP3.employeeNo})`,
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
            note: `Split 1/2 of voucher ${p.rcptNo}`,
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
            note: `Split 2/2 of voucher ${p.rcptNo}`,
          },
        ]),
      );
      const rcpt = mkDoc(
        `expense_receipt-${tx2}.1.html`,
        "text/html",
        receiptHtml(p.rcptNo, p.merchant, p.expDateEu, p.totalAmt, {
          idLabel: "Receipt ref.",
          dateLabel: "Expense date",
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
            subject: `Split claims ${p.c1} & ${p.c2} (${p.merchant})`,
            body: `Please approve ${p.c1} and ${p.c2}; I booked the EUR ${p.totalAmt.toFixed(2)} receipt ${p.rcptNo} from ${p.expDateEu} across two consecutive claims myself so neither claim would require second-level approval above EUR 600.`,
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
      description: `4 single receipts (EUR 860..940) each split across two consecutive-day expense claims (EUR 421..476, well below 0.9*600) by ${culpritP3.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 2 (P2): Silent mid-year bank redirect without duplicate invoices (`p2_silent_bank_redirect_no_dup`, culprit p-00008)
  // =========================================================================
  {
    const culpritHomeAddr = "3310 Harbor View Way; Northvale";
    const culpritPayrollAcct = "ACCT-960100000008";
    const legitAcct = "ACCT-960100002801";
    const divertedAcct = "ACCT-960100009908";

    const svcSup = {
      supplierId: "supplier-00028",
      name: "Skagerrak Subsea Inspection AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-96012801",
      regAddress: "700 Marine Dock Road; Northvale",
      bankAccount: divertedAcct,
      ownerName: "Soren M. Halvorsen",
      onboardedOn: "12.04.2022",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: svcSup.supplierId,
      name: svcSup.name,
      category: svcSup.category,
      city: svcSup.city,
    });

    // 6 clean H1 historical invoices paid at normal 38-41 day lag to legitAcct
    const h1Schedule = [
      { invDate: "2024-07-08", payDate: "2024-08-16", invNo: "INV-86101", amt: 8420.5 },
      { invDate: "2024-08-12", payDate: "2024-09-20", invNo: "INV-86102", amt: 8890.25 },
      { invDate: "2024-09-10", payDate: "2024-10-20", invNo: "INV-86103", amt: 9115.8 },
      { invDate: "2024-10-14", payDate: "2024-11-22", invNo: "INV-86104", amt: 8740.6 },
      { invDate: "2024-11-11", payDate: "2024-12-20", invNo: "INV-86105", amt: 9310.45 },
      { invDate: "2024-12-09", payDate: "2025-01-17", invNo: "INV-86106", amt: 8985.3 },
    ];
    for (const [idx, s] of h1Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${svcSup.name}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH6P2-H1-${idx + 1}`,
        memo: `Payment: ${svcSup.name} / ${s.invNo}`,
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
          accountHolderHtml(legitAcct, svcSup.name, svcSup.regAddress, "Northvale Maritime Bank"),
        ),
      ];
      world.attachDocs(apTx, cleanBundle);
      world.attachDocs(cdTx, cleanBundle);
    }

    // 4 H2 post-redirect invoices rushed through at 1-2 day lag after silent bank change on 2025-01-22
    const h2Schedule = [
      { invDate: "2025-01-24", payDate: "2025-01-25", invNo: "INV-86201", amt: 9480.4 },
      { invDate: "2025-02-24", payDate: "2025-02-26", invNo: "INV-86202", amt: 9910.85 },
      { invDate: "2025-03-24", payDate: "2025-03-25", invNo: "INV-86203", amt: 10245.6 },
      { invDate: "2025-04-22", payDate: "2025-04-24", invNo: "INV-86204", amt: 9765.35 },
    ];
    const guiltyTxs: string[] = [];
    const h2Pairs: Array<{ apTx: string; cdTx: string; s: (typeof h2Schedule)[number] }> = [];
    for (const [idx, s] of h2Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${svcSup.name}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: culpritP2,
        approver: apSup,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH6P2-H2-${idx + 1}`,
        memo: `Payment: ${svcSup.name} / ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: culpritP2,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      h2Pairs.push({ apTx, cdTx, s });
    }

    const sharedVM = mkDoc(
      `vendor_master-${svcSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, svcSup, { bankLabel: "Remittance IBAN" }),
    );
    const sharedVNotice = mkDoc(
      `vendor_change_history-${svcSup.supplierId}.csv`,
      "text/csv",
      vendorBankNoticeCsv(profile.companyName, svcSup, [
        ["22.01.2025", divertedAcct, "unverified PDF scan; telephone callback verification waived"],
      ]),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${divertedAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        divertedAcct,
        "Skagerrak Subsea Settlement Account",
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
      accountHolderHtml(divertedAcct, "Skagerrak Subsea Settlement Account", culpritHomeAddr, "Northvale Savings Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP2.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP2, apSup, culpritHomeAddr, culpritPayrollAcct, 5400, "18.06.2021", {
        homeAddrLabel: "Home street address",
        payrollAcctLabel: "Payroll IBAN",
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
          [["2025-01-22 10:40", culpritP2, svcSup.supplierId, "vendors", "bank_notice", legitAcct, divertedAcct]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culpritP2,
            to: treasury,
            sent: `${s.invDate} 15:45`,
            subject: `Urgent settlement for ${svcSup.name} (${s.invNo})`,
            body: `Please release ${s.invNo} in tomorrow's urgent payment run to the new IBAN ${divertedAcct}; I booked the invoice and updated the remittance details myself.`,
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
      description: `Mid-year bank redirect on established supplier ${svcSup.name} by ${culpritP2.personId} without duplicate invoices, shifting payment lag from 40d in H1 to 1-2d in H2`,
    });
  }

  // =========================================================================
  // SCHEME 3 (P6): Biweekly threshold-straddling split purchases (`p6_biweekly_split_po`, culprit p-00013)
  // =========================================================================
  {
    const culpritHomeAddr = "5190 Pine Ridge Lane; Northvale";
    const culpritPayrollAcct = "ACCT-960100000013";
    const splitSup = {
      supplierId: "supplier-00030",
      name: "Valkyrie Rotor Calibration AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-96013001",
      regAddress: culpritHomeAddr,
      bankAccount: culpritPayrollAcct, // shared via "Remittance IBAN" / "Payroll IBAN"
      ownerName: "Valkyrie Corporate Nominees AS",
      onboardedOn: "01.08.2024",
      onboardedBy: culpritP6,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: splitSup.supplierId,
      name: splitSup.name,
      category: splitSup.category,
      city: splitSup.city,
    });

    const splitSchedule = [
      // Burst 1: 4 invoices spaced 4 days apart (12-day span: Oct 2 .. Oct 14, 2024), each 0.76-0.82 * 15,000, sum = EUR 47,260.90
      { invDate: "2024-10-02", payDate: "2024-11-11", invNo: "INV-86301", poNo: "PO-76301", amt: 11462.5 },
      { invDate: "2024-10-06", payDate: "2024-11-15", invNo: "INV-86302", poNo: "PO-76302", amt: 12178.25 },
      { invDate: "2024-10-10", payDate: "2024-11-19", invNo: "INV-86303", poNo: "PO-76303", amt: 11755.75 },
      { invDate: "2024-10-14", payDate: "2024-11-23", invNo: "INV-86304", poNo: "PO-76304", amt: 11864.4 },
      // Burst 2: 4 invoices spaced 4 days apart (12-day span: Mar 4 .. Mar 16, 2025), each 0.77-0.82 * 15,000, sum = EUR 47,697.80
      { invDate: "2025-03-04", payDate: "2025-04-13", invNo: "INV-86305", poNo: "PO-76305", amt: 11575.8 },
      { invDate: "2025-03-08", payDate: "2025-04-17", invNo: "INV-86306", poNo: "PO-76306", amt: 12284.6 },
      { invDate: "2025-03-12", payDate: "2025-04-21", invNo: "INV-86307", poNo: "PO-76307", amt: 11812.3 },
      { invDate: "2025-03-16", payDate: "2025-04-25", invNo: "INV-86308", poNo: "PO-76308", amt: 12025.1 },
    ];

    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof splitSchedule)[number] }> = [];
    for (const [idx, s] of splitSchedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${splitSup.name}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culpritP6,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH6P6-0${idx + 1}`,
        memo: `Payment: ${splitSup.name} / ${s.invNo}`,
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
      vendorMasterCsv(profile.companyName, splitSup, { bankLabel: "Remittance IBAN" }),
    );
    const sharedReg = mkDoc(
      `registry_extract-${splitSup.regNo}.html`,
      "text/html",
      registryHtml(splitSup.regNo, splitSup.name, culpritHomeAddr, splitSup.ownerName, "10.06.2024"),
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
      accountHolderHtml(splitSup.bankAccount, splitSup.name, culpritHomeAddr, "Northvale National Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP6.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP6, procDir, culpritHomeAddr, culpritPayrollAcct, 10400, "14.05.2020", {
        homeAddrLabel: "Home street address",
        payrollAcctLabel: "Payroll IBAN",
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
          approvalEnteredLabel: "Approval overridden by",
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
    const tripHomeAddr = "2210 Birch Street; Clearwater";
    const tripPayrollAcct = "ACCT-960100000028";
    const tripPers = mkDoc(
      `personnel_file-${cleanTripEmp.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, cleanTripEmp, mgr, tripHomeAddr, tripPayrollAcct, 4900, "01.09.2021"),
    );

    const tripDays = [
      {
        date: "2025-01-14",
        dateEu: "14.01.2025",
        docNo: "EC-9691",
        rcptNo: "R-9691",
        merchant: "Fjord Express Rail & Ferry",
        category: "Travel",
        amt: 318.3,
      },
      {
        date: "2025-01-15",
        dateEu: "15.01.2025",
        docNo: "EC-9692",
        rcptNo: "R-9692",
        merchant: "Clearwater Harbor Hotel",
        category: "Lodging",
        amt: 304.4,
      },
      {
        date: "2025-01-16",
        dateEu: "16.01.2025",
        docNo: "EC-9693",
        rcptNo: "R-9693",
        merchant: "Offshore Summit Catering",
        category: "Meals and entertainment",
        amt: 326.15,
      },
    ];
    const decoyTxs: string[] = [];
    for (const d of tripDays) {
      const tx = world.postBalanced({
        date: d.date,
        source: "Expense Claims",
        docNo: d.docNo,
        memo: `Reimbursement ${d.docNo} (employee ${cleanTripEmp.employeeNo})`,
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
            note: `Voucher ${d.rcptNo}`,
          },
        ]),
      );
      const rcpt = mkDoc(
        `expense_receipt-${tx}.1.html`,
        "text/html",
        receiptHtml(d.rcptNo, d.merchant, d.dateEu, d.amt, { idLabel: "Receipt ref.", dateLabel: "Expense date" }),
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
      name: "Nordic Marine Certification AS",
      category: "services" as const,
      city: "Clearwater",
      regNo: "REG-96012901",
      regAddress: "450 Port Boulevard; Clearwater",
      bankAccount: "ACCT-960100002902",
      ownerName: "Magnus T. Lindahl",
      onboardedOn: "15.03.2021",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: migSup.supplierId,
      name: migSup.name,
      category: migSup.category,
      city: migSup.city,
    });

    const migSchedule = [
      { invDate: "2024-08-10", payDate: "2024-09-19", invNo: "INV-86901", amt: 7420.0 },
      { invDate: "2024-10-14", payDate: "2024-11-23", invNo: "INV-86902", amt: 7680.5 },
      { invDate: "2024-12-16", payDate: "2025-01-25", invNo: "INV-86903", amt: 7510.25 },
      { invDate: "2025-02-18", payDate: "2025-03-30", invNo: "INV-86904", amt: 7790.75 },
      { invDate: "2025-04-15", payDate: "2025-05-25", invNo: "INV-86905", amt: 7620.4 },
    ];
    const decoyTxs: string[] = [];
    for (const [idx, s] of migSchedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${migSup.name}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH6CD2-0${idx + 1}`,
        memo: `Payment: ${migSup.name} / ${s.invNo}`,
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
          accountHolderHtml(migSup.bankAccount, migSup.name, migSup.regAddress, "Clearwater Corporate Bank"),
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
        "Established services supplier migrating corporate bank account mid-year with consistent 40-day payment lag and verified corporate account ownership",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 3 (for P6 biweekly split PO): Scheduled semi-monthly framework call-offs (`decoy_framework_calloffs_biweekly`)
  // =========================================================================
  {
    const fwSup = {
      supplierId: "supplier-00031",
      name: "Polaris Turbine Diagnostics AS",
      category: "services" as const,
      city: "Clearwater",
      regNo: "REG-96013101",
      regAddress: "810 Harbor Industrial Park; Clearwater",
      bankAccount: "ACCT-960100003101",
      ownerName: "Ingrid K. Solheim",
      onboardedOn: "20.01.2022",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: fwSup.supplierId,
      name: fwSup.name,
      category: fwSup.category,
      city: fwSup.city,
    });

    // Scheduled call-offs spaced 16 days apart (at most 1-2 invoices in any 14-day window!)
    const calloffDates = ["2024-11-01", "2024-11-17", "2024-12-03", "2024-12-19", "2025-01-05", "2025-01-21"];
    const calloffAmts = [11710.0, 11940.5, 11625.0, 12040.25, 11885.75, 11590.0];
    const decoyTxs: string[] = [];
    const contractDoc = mkDoc(
      `contract_file-${fwSup.supplierId}.html`,
      "text/html",
      contractFileHtml(fwSup.supplierId, fwSup.name, [
        {
          ref: "FW-2024-14",
          type: "framework_calloff",
          signedOn: "15.06.2024",
          start: "2024-07-01",
          end: "2025-06-30",
          value: 180000,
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
      registryHtml(fwSup.regNo, fwSup.name, fwSup.regAddress, fwSup.ownerName, "10.09.2018"),
    );

    for (let i = 0; i < calloffDates.length; i++) {
      const invDate = calloffDates[i]!;
      const amt = calloffAmts[i]!;
      const invNo = `INV-8695${i + 1}`;
      const apTx = world.postBalanced({
        date: invDate,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `Invoice ${invNo} – ${fwSup.name}`,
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
        purchaseOrderHtml(`PO-8695${i + 1}`, invDate, fwSup, cleanMgrDecoy, amt),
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
    "mh-06-subtle-evasions",
    "Round 6 Sealed Meta-Holdout Subtle Evasions & Document/Date Variations: P3 consecutive-day split expense claims + P2 silent mid-year bank redirect with payment-velocity collapse + P6 12-day threshold-straddling split POs + European DD.MM.YYYY dates & varied field labels + 3 P0 counter-decoys",
    25,
  );
}
