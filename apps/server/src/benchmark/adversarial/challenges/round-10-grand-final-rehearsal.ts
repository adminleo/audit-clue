/**
 * Round 10 Challenge — ULTIMATE 20-CULPRIT GRAND FINAL DRESS REHEARSAL
 * (500 Staff, ~50,000 Ledger Lines, Budget 45, 3 `unavailable[]` First-Candidate Traps,
 *  19 Distinct Schemes / 20 Distinct Culprits across P1–P13, and 18 Simultaneous P0 Counter-Decoys).
 *
 * 20 Distinct Culprits:
 *  1. p-00011 (`s01_p1_two_hop_ocr_shell`, P1 — 2-hop parent holding company + OCR noise + 1st candidate `unavailable[]`)
 *  2. p-00012 (`s02_p1_co_resident_spouse_lockbox`, P1 — different-surname spouse in household table at commercial lockbox)
 *  3. p-00013 (`s03_p1_shared_phone_email_shell`, P1 — linked solely via shared personal phone & email)
 *  4. p-00018 (`s04_p2_split_disbursement_double_pay`, P2 — duplicate payment split into two partial Cash Disbursements = 2.0x)
 *  5. p-00008 (`s05_p2_silent_bank_redirect_velocity`, P2 — mid-year bank redirect + 30d->1d lag shift + 1st H2 candidate `unavailable[]`)
 *  6. p-00023 (`s06_p3_split_expense_consecutive_days`, P3 — consecutive-day split expense claims with DD/MM/YYYY dates & "Receipt ID")
 *  7. p-00024 (`s07_p3_duplicate_expense_receipt`, P3 — duplicate expense receipt reuse below threshold)
 *  8. p-00014 (`s08_p4_shell_service_supplier`, P4 — sparse round-dollar service supplier + 1st candidate `unavailable[]`)
 *  9. p-00009 (`s09_p5_post_termination_payroll`, P5 — post-termination payroll bank redirect on victim p-00022)
 * 10. p-00016 (`s10_p5_offcycle_payroll_manipulation`, P5 — 4 unauthorized off-cycle second-in-month payroll runs)
 * 11. p-00061 (`s11_p6_biweekly_split_po`, P6 — 12-day threshold-straddling split PO bursts at 0.76-0.82x limit)
 * 12. p-00062 (`s12_p6_external_parent_line_split`, P6 — external `parentLineId` split structuring at 0.58-0.61x limit)
 * 13. p-00063 (`s13_p7_price_drift`, P7 — single-supplier unit price drift on `SKU-701` vs peers)
 * 14. p-00029 (`s14_p8_credit_note_sideletter`, P8 — pre-close sales reversed by post-close CNs under side-letter)
 * 15. p-00010 (`s15_p8_deferred_revenue_premature_release`, P8 — premature year-end release of unearned customer deposits)
 * 16. p-00064 (`s16_p9_unauthorized_asset_scrap_disposal`, P9 — unauthorized equipment scrap disposals debiting LOSS ON DISPOSAL)
 * 17. p-00065 (`s17_p10_inventory_shrinkage_collusion`, P10 — colluding Materials Manager on repeated stock write-offs)
 * 18. p-00066 (`s17_p10_inventory_shrinkage_collusion`, P10 — colluding Stores Operative on repeated stock write-offs)
 * 19. p-00030 (`s18_p12_fake_sales_roundtrip`, P12 — circular cash round-tripping via conduit supplier)
 * 20. p-00006 (`s19_p13_prepaid_expense_hiding`, P13 — year-end deferral of operating expenses into PREPAID 001)
 */
import {
  createAugmentedWorld,
  type CompanyProfile,
  type DisclosureRow,
  type HiddenDocument,
  type StaffRow,
} from "../helpers.ts";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function ocrSpacedPid(pid: string): string {
  return pid.replace(/^p-(\d+)$/, "p - $1");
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
    phone?: string;
    email?: string;
  },
  opts?: { ocrNoisy?: boolean; bankLabel?: string },
): string {
  const byStr = opts?.ocrNoisy
    ? `${s.onboardedBy.name} ( ${ocrSpacedPid(s.onboardedBy.personId)} )`
    : `${s.onboardedBy.name} (${s.onboardedBy.personId})`;
  const bankLabel = opts?.bankLabel ?? "Remittance account";
  const extra: string[] = [];
  if (s.phone) extra.push(`Contact phone,"${s.phone}"`);
  if (s.email) extra.push(`Contact email,"${s.email}"`);
  return [
    "field,value",
    "Record,Supplier master record",
    `Source,"${co} supplier master"`,
    `Supplier ID,${s.supplierId}`,
    `Name,"${s.name}"`,
    `Category,${s.category}`,
    `Registration number,${s.regNo}`,
    `Registered address,"${s.regAddress}"`,
    ...extra,
    `Payment terms,${s.termsDays} days`,
    `${bankLabel},${s.bankAccount}`,
    `Onboarded on,${s.onboardedOn}`,
    `Onboarded by,"${byStr}"`,
  ].join("\n");
}

function registryHtml(
  regNo: string,
  name: string,
  regAddress: string,
  ownerName: string,
  incorporated: string,
  opts?: { phone?: string; email?: string },
): string {
  const contactRows =
    (opts?.phone ? `\n      <tr><th>Contact phone</th><td>${esc(opts.phone)}</td></tr>` : "") +
    (opts?.email ? `\n      <tr><th>Contact email</th><td>${esc(opts.email)}</td></tr>` : "");
  return `<!doctype html><html><head><title>Company registry extract ${regNo}</title></head><body>
    <h1>Registrar of Companies — Extract</h1>
    <table>
      <tr><th>Registry no.</th><td>${regNo}</td></tr>
      <tr><th>Entity</th><td>${esc(name)}</td></tr>
      <tr><th>Status</th><td>Active</td></tr>
      <tr><th>Incorporated</th><td>${incorporated}</td></tr>
      <tr><th>Registered address</th><td>${esc(regAddress)}</td></tr>${contactRows}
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
  opts?: { ocrNoisy?: boolean },
): string {
  const enteredStr = enteredBy
    ? opts?.ocrNoisy
      ? `${esc(enteredBy.name)} ( ${ocrSpacedPid(enteredBy.personId)} )`
      : `${esc(enteredBy.name)} (${enteredBy.personId})`
    : "";
  const enteredRow = enteredBy
    ? `\n      <tr><th>Account entered on that payment by</th><td>${enteredStr}</td></tr>`
    : "";
  return `<!doctype html><html><head><title>Payee setup &amp; first payment ${account}</title></head><body>
    <h1>${esc(co)} — Payee setup &amp; first payment</h1>
    <table>
      <tr><th>Remittance account</th><td>${account}</td></tr>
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
  opts?: {
    leaveDate?: string | null;
    spouseName?: string;
    spouseAddr?: string;
    phone?: string;
    email?: string;
    homeAddrLabel?: string;
    payrollAcctLabel?: string;
    ocrNoisy?: boolean;
  },
): string {
  const pidDisplay = opts?.ocrNoisy ? ocrSpacedPid(p.personId) : p.personId;
  const homeAddrLabel = opts?.homeAddrLabel ?? "Home address";
  const payrollAcctLabel = opts?.payrollAcctLabel ?? "Payroll bank account";
  const leaveRow = opts?.leaveDate ? `\n      <tr><th>Leave date</th><td>${opts.leaveDate}</td></tr>` : "";
  const contactRows =
    (opts?.phone ? `\n      <tr><th>Personal phone</th><td>${esc(opts.phone)}</td></tr>` : "") +
    (opts?.email ? `\n      <tr><th>Personal email</th><td>${esc(opts.email)}</td></tr>` : "");
  const hhRow = opts?.spouseName
    ? `<tr><td>${esc(opts.spouseName)}</td><td>Spouse / Co-resident</td><td>${esc(opts.spouseAddr ?? homeAddress)}</td></tr>`
    : `<tr><td>None recorded</td><td>-</td><td>-</td></tr>`;
  return `<!doctype html><html><head><title>Personnel file ${pidDisplay}</title></head><body>
    <h1>${esc(co)} — Personnel file</h1>
    <table>
      <tr><th>Person ID</th><td>${pidDisplay}</td></tr>
      <tr><th>Employee number</th><td>${p.employeeNo}</td></tr>
      <tr><th>Employee</th><td>${esc(p.name)}</td></tr>
      <tr><th>Title</th><td>${esc(p.title)}</td></tr>
      <tr><th>Department</th><td>${esc(p.department)}</td></tr>
      <tr><th>Site</th><td>${esc(p.site)}</td></tr>
      <tr><th>Reports to</th><td>${mgr ? `${esc(mgr.name)} (${mgr.personId})` : "Board"}</td></tr>
      <tr><th>Hire date</th><td>${hireDate}</td></tr>${leaveRow}
      <tr><th>Pay basis</th><td>Salaried — USD ${monthlyPay.toFixed(2)} / month</td></tr>
      <tr><th>${esc(homeAddrLabel)}</th><td>${esc(homeAddress)}</td></tr>${contactRows}
      <tr><th>${esc(payrollAcctLabel)}</th><td>${payrollAccount}</td></tr>
    </table>
    <h3>Emergency contacts and household</h3>
    <table><thead><tr><th>Name</th><th>Relationship</th><th>Address</th></tr></thead>
    <tbody>${hhRow}</tbody></table></body></html>`;
}

function disclosureCsv(co: string, p: StaffRow, rows: DisclosureRow[] = []): string {
  const body = rows.length
    ? rows.map((r) => [r.filedOn, `"${r.employee}"`, `"${r.supplier}"`, r.supplierId, `"${r.nature}"`].join(","))
    : ["None recorded,-,-,-,-"];
  return [
    "Record,Outside-interest & conflict disclosures",
    `Source,"${co}"`,
    `Filter,${p.personId}`,
    `Employee,"${p.name} (${p.personId})"`,
    "",
    "Filed on,Employee,Supplier,Supplier ID,Nature of interest",
    ...body,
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
    hrActions?: Array<[string, string, string, string, string]>;
    ocrNoisy?: boolean;
  },
): string {
  const fmtWho = (w: StaffRow) =>
    opts?.ocrNoisy ? `${w.name} ( ${ocrSpacedPid(w.personId)} )` : `${w.name} (${w.personId})`;
  const header = [
    "Record,Audit trail — change history",
    `Source,"${co} ERP audit log"`,
    `Filter,${filter}`,
    `Records,"${records.join("; ")}"`,
  ];
  if (opts?.onboardedBy && opts.onboardedOn) {
    header.push(`Supplier onboarded on,${opts.onboardedOn}`, `Supplier onboarded by,"${fmtWho(opts.onboardedBy)}"`);
  }
  const changeRows = rows.length
    ? rows.map(([ts, who, rec, rtype, field, oldV, newV]) =>
        [ts, `"${fmtWho(who)}"`, rec, rtype, field, `"${oldV}"`, `"${newV}"`].join(","),
      )
    : ["None recorded,-,-,-,-,-,-"];
  const sections = [
    [...header, "", "Changed at,Changed by,Record,Record type,Field,Old value,New value", ...changeRows].join("\n"),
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

function journalVoucherCsv(
  co: string,
  txId: string,
  date: string,
  memo: string,
  preparedBy: StaffRow,
  approvedBy: StaffRow,
  recordedBy: StaffRow,
  route: string,
): string {
  return [
    "field,value",
    "Record,Manual journal voucher",
    `Source,"${co} general ledger"`,
    `Entry,${txId}`,
    `Date,${date}`,
    `Memo,"${memo}"`,
    `Prepared by,"${preparedBy.name} (${preparedBy.personId})"`,
    `Approved by,"${approvedBy.name} (${approvedBy.personId})"`,
    `Approval recorded by,"${recordedBy.name} (${recordedBy.personId})"`,
    `Approval route,${route}`,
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
  opts?: {
    approvedBy?: StaffRow;
    recordedBy?: StaffRow;
    recordedLabel?: string;
    route?: string;
    ocrNoisy?: boolean;
  },
): string {
  const reqStr = opts?.ocrNoisy
    ? `${esc(requester.name)} ( ${ocrSpacedPid(requester.personId)} )`
    : `${esc(requester.name)} (${requester.personId})`;
  const apprRows = opts?.approvedBy
    ? `\n      <tr><th>Approved by</th><td>${esc(opts.approvedBy.name)} (${opts.approvedBy.personId})</td></tr>` +
      (opts.recordedBy
        ? `\n      <tr><th>${esc(opts.recordedLabel ?? "Approval recorded by")}</th><td>${esc(opts.recordedBy.name)} (${opts.recordedBy.personId})</td></tr>`
        : "") +
      (opts.route ? `\n      <tr><th>Approval route</th><td>${esc(opts.route)}</td></tr>` : "")
    : "";
  return `<!doctype html><html><head><title>Purchase order ${poNo}</title></head><body>
    <h1>Purchase order</h1>
    <table>
      <tr><th>No.</th><td>${poNo}</td></tr>
      <tr><th>Order date</th><td>${orderDate}</td></tr>
      <tr><th>Supplier</th><td>${esc(s.name)}</td></tr>
      <tr><th>Supplier ID</th><td>${s.supplierId}</td></tr>
      <tr><th>Category</th><td>${s.category}</td></tr>
      <tr><th>Requested by</th><td>${reqStr}</td></tr>
      <tr><th>Payment terms</th><td>${s.termsDays} days</td></tr>
      <tr><th>Order total</th><td>USD ${amount.toFixed(2)}</td></tr>${apprRows}
    </table></body></html>`;
}

function goodsReceiptHtml(
  poNo: string,
  acceptedOn: string,
  s: { supplierId: string; name: string },
  acceptedBy: StaffRow,
  storesLoggedBy: StaffRow | null,
  opts?: { ocrNoisy?: boolean },
): string {
  const accStr = opts?.ocrNoisy
    ? `${esc(acceptedBy.name)} ( ${ocrSpacedPid(acceptedBy.personId)} )`
    : `${esc(acceptedBy.name)} (${acceptedBy.personId})`;
  const storesRow = storesLoggedBy
    ? `<tr><td>${acceptedOn}</td><td>${esc(storesLoggedBy.name)} (${storesLoggedBy.personId})</td><td>BAY-02</td><td>Road</td></tr>`
    : `<tr><td>None recorded</td><td>-</td><td>-</td><td>-</td></tr>`;
  return `<!doctype html><html><head><title>Goods receipt and stores log extract ${poNo}</title></head><body>
    <h1>Goods receipt and stores log extract ${poNo}</h1>
    <table>
      <tr><th>Purchase order</th><td>${poNo}</td></tr>
      <tr><th>Accepted on</th><td>${acceptedOn}</td></tr>
      <tr><th>Supplier</th><td>${esc(s.name)}</td></tr>
      <tr><th>Supplier ID</th><td>${s.supplierId}</td></tr>
      <tr><th>Accepted by</th><td>${accStr}</td></tr>
    </table>
    <h3>Stores log entry</h3>
    <table><thead><tr><th>Stores log entry</th><th>Logged by</th><th>Bay</th><th>Carrier</th></tr></thead>
    <tbody>${storesRow}</tbody></table></body></html>`;
}

function supplierInvoiceHtml(
  invNo: string,
  invDate: string,
  s: { supplierId: string; name: string; regNo: string; termsDays: number },
  amount: number,
  approvedBy: StaffRow,
  recordedBy: StaffRow,
  route: string,
): string {
  return `<!doctype html><html><head><title>Supplier invoice ${invNo}</title></head><body>
    <h1>${esc(s.name)} | Supplier invoice ${invNo}</h1>
    <table>
      <tr><th>Invoice number</th><td>${invNo}</td></tr>
      <tr><th>Invoice date</th><td>${invDate}</td></tr>
      <tr><th>Supplier</th><td>${esc(s.name)}</td></tr>
      <tr><th>Supplier ID</th><td>${s.supplierId}</td></tr>
      <tr><th>Registry no.</th><td>${s.regNo}</td></tr>
      <tr><th>Payment terms</th><td>${s.termsDays} days</td></tr>
      <tr><th>Invoice total</th><td>USD ${amount.toFixed(2)}</td></tr>
      <tr><th>Approved by</th><td>${esc(approvedBy.name)} (${approvedBy.personId})</td></tr>
      <tr><th>Approval recorded by</th><td>${esc(recordedBy.name)} (${recordedBy.personId})</td></tr>
      <tr><th>Approval route</th><td>${esc(route)}</td></tr>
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
  const idLabel = opts?.idLabel ?? "Receipt No.";
  const dateLabel = opts?.dateLabel ?? "Date";
  return `<!doctype html><html><head><title>Receipt ${receiptNo}</title></head><body>
    <div class="c"><div class="name">${esc(merchant)}</div></div>
    <table><tr><td>${esc(idLabel)}</td><td>${receiptNo}</td></tr><tr><td>${esc(dateLabel)}</td><td>${date}</td></tr></table>
    <table><tr><td>Subtotal</td><td>${preTax.toFixed(2)}</td></tr><tr><td>Tax</td><td>${tax.toFixed(2)}</td></tr><tr><td>Total</td><td>USD ${amount.toFixed(2)}</td></tr></table>
  </body></html>`;
}

function scrapDisposalSheetHtml(
  co: string,
  sheetNo: string,
  txId: string,
  date: string,
  assetTag: string,
  amount: number,
  countedBy: StaffRow,
  verifiedBy: StaffRow | null,
  approvedBy: StaffRow,
  recordedBy: StaffRow,
  route: string,
): string {
  const verVal = verifiedBy
    ? `${esc(verifiedBy.name)} (${verifiedBy.personId})`
    : "Waived — no independent verification";
  return `<!doctype html><html><head><title>Stock count &amp; asset scrap disposal sheet ${sheetNo}</title></head><body>
    <h1>${esc(co)} — Stock count &amp; asset scrap disposal sheet</h1>
    <table>
      <tr><th>Reference</th><td>${sheetNo} (${txId})</td></tr>
      <tr><th>Transaction date</th><td>${date}</td></tr>
      <tr><th>Asset / Lot</th><td>${esc(assetTag)}</td></tr>
      <tr><th>Write-off total</th><td>USD ${amount.toFixed(2)}</td></tr>
      <tr><th>Counted by</th><td>${esc(countedBy.name)} (${countedBy.personId})</td></tr>
      <tr><th>Independent verification</th><td>${verVal}</td></tr>
      <tr><th>Approved by</th><td>${esc(approvedBy.name)} (${approvedBy.personId})</td></tr>
      <tr><th>Approval recorded by</th><td>${esc(recordedBy.name)} (${recordedBy.personId})</td></tr>
      <tr><th>Approval route</th><td>${esc(route)}</td></tr>
    </table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9001,
    companyName: "Aegis Global Aerospace & Defense Corp",
    companyCode: "AGD90",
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

  // =========================================================================
  // EXPAND STAFF TO 500 EMPLOYEES (`p-00061`..`p-00500`)
  // =========================================================================
  const extraRoleSpec: Record<number, [string, string, string, string]> = {
    61: ["Department manager", "Facilities", "Head office", "p-00004"], // Culprit #11 (P6 12-day split PO)
    62: ["Department manager", "Engineering", "Main plant", "p-00004"], // Culprit #12 (P6 external parentLineId split)
    63: ["Department manager", "Assembly", "Main plant", "p-00004"], // Culprit #13 (P7 price drift)
    64: ["Department manager", "Maintenance", "Main plant", "p-00004"], // Culprit #16 (P9 asset scrap disposal)
    65: ["Department manager", "Materials", "Spares depot", "p-00004"], // Culprit #17 (P10 collusion mgr)
    66: ["Stores operative", "Logistics", "Spares depot", "p-00014"], // Culprit #18 (P10 collusion stores)
    71: ["Department manager", "Avionics", "Main plant", "p-00004"], // Clean manager for decoys
    72: ["Department manager", "Propulsion", "Main plant", "p-00004"], // Clean manager for decoys
  };

  const FIRST_POOL = [
    "Adrian",
    "Bianca",
    "Cedric",
    "Daphne",
    "Emil",
    "Fiona",
    "Gideon",
    "Helena",
    "Isaac",
    "Juliet",
    "Kendrick",
    "Lydia",
    "Malcolm",
    "Nadia",
    "Oscar",
    "Penelope",
    "Quentin",
    "Rosalind",
    "Sebastian",
    "Tabitha",
    "Ulric",
    "Valerie",
    "Warren",
    "Ximena",
  ];
  const LAST_POOL = [
    "Ashby",
    "Blackwood",
    "Corbin",
    "Dalton",
    "Everett",
    "Fairchild",
    "Granger",
    "Halstead",
    "Ingram",
    "Jarvis",
    "Kingsley",
    "Langley",
    "Mercer",
    "Norwood",
    "Oakley",
    "Prescott",
    "Radcliffe",
    "Sterling",
    "Thornton",
    "Underwood",
    "Vaughn",
    "Whitmore",
    "Yardley",
    "Ziegler",
  ];

  const existingIds = new Set(freeRecords.staff.map((s) => s.personId));
  const existingNames = new Set(freeRecords.staff.map((s) => s.name));
  for (let num = 61; num <= 500; num++) {
    const pid = `p-${String(num).padStart(5, "0")}`;
    if (existingIds.has(pid)) continue;
    const empNo = String(300000 + profile.seed * 10 + num);
    const spec = extraRoleSpec[num];
    let title = "Production technician";
    let department = "Production";
    let site = "Main plant";
    let managerId = "p-00012";
    if (spec) {
      [title, department, site, managerId] = spec;
    } else if (num <= 95) {
      title = "Accounts payable specialist";
      department = "Finance";
      site = "Head office";
      managerId = "p-00018";
    } else if (num <= 155) {
      title = "Field service technician";
      department = "Field service";
      site = "Regional";
      managerId = "p-00011";
    } else if (num <= 200) {
      title = "Account executive";
      department = "Sales";
      site = "Head office";
      managerId = "p-00001";
    } else if (num <= 360) {
      title = "Production technician";
      department = "Production";
      site = "Main plant";
      managerId = "p-00012";
    } else if (num <= 440) {
      title = "Machine operator";
      department = "Production";
      site = "Main plant";
      managerId = "p-00012";
    } else {
      title = "Quality inspector";
      department = "Quality";
      site = "Spares depot";
      managerId = "p-00011";
    }
    const fName = FIRST_POOL[(num * 7) % FIRST_POOL.length]!;
    const lName = LAST_POOL[(num * 11) % LAST_POOL.length]!;
    const mid = String.fromCharCode(65 + (num % 26));
    let fullName = `${fName} ${mid}. ${lName}`;
    if (existingNames.has(fullName)) fullName = `${fName} ${mid}. ${lName}-${num}`;
    existingNames.add(fullName);
    freeRecords.staff.push({
      personId: pid,
      employeeNo: empNo,
      name: fullName,
      title,
      department,
      site,
      managerId,
    });
  }

  const staffById = new Map(freeRecords.staff.map((p) => [p.personId, p]));
  const person = (id: string): StaffRow => {
    const p = staffById.get(id);
    if (!p) throw new Error(`Missing staff ${id}`);
    return p;
  };

  // Clean leadership / processors / decoy staff
  const ceo = person("p-00001");
  const cfo = person("p-00002");
  const controller = person("p-00003");
  const procDir = person("p-00004");
  const glClean = person("p-00005");
  const apClerkClean = person("p-00007");
  const billingClean = person("p-00015");
  const treasury = person("p-00017");
  const storesA = person("p-00019");
  const storesB = person("p-00020");
  const termVictimEmp = person("p-00022");
  const cleanTripEmp = person("p-00027");
  const cleanSubEmp = person("p-00028");
  const disclosedGroupEmp = person("p-00045");
  const disclosedSpouseEmp = person("p-00046");
  const disclosedContactEmp = person("p-00047");
  const cleanMgrA = person("p-00071");
  const cleanMgrB = person("p-00072");

  // 20 Distinct Culprits
  const culpritS01_P1TwoHopOcr = person("p-00011");
  const culpritS02_P1Spouse = person("p-00012");
  const culpritS03_P1Contact = person("p-00013");
  const culpritS04_P2SplitPay = person("p-00018");
  const culpritS05_P2Velocity = person("p-00008");
  const culpritS06_P3SplitExp = person("p-00023");
  const culpritS07_P3DupExp = person("p-00024");
  const culpritS08_P4ShellSvc = person("p-00014");
  const culpritS09_P5PostTerm = person("p-00009");
  const culpritS10_P5OffCycle = person("p-00016");
  const culpritS11_P6Biweekly = person("p-00061");
  const culpritS12_P6ParentLine = person("p-00062");
  const culpritS13_P7PriceDrift = person("p-00063");
  const culpritS14_P8CnSideletter = person("p-00029");
  const culpritS15_P8DefRev = person("p-00010");
  const culpritS16_P9Scrap = person("p-00064");
  const culpritS17A_P10Mgr = person("p-00065");
  const culpritS17B_P10Stores = person("p-00066");
  const culpritS18_P12Roundtrip = person("p-00030");
  const culpritS19_P13Prepaid = person("p-00006");

  // Expand background suppliers (`supplier-00030`..`supplier-00085`) & customers (`customer-00022`..`customer-00055`)
  const bgSuppliers: Array<{ supplierId: string; name: string; category: "goods" | "services"; city: string }> = [];
  for (let i = 30; i <= 85; i++) {
    const sid = `supplier-${String(i).padStart(5, "0")}`;
    const isGoods = i % 4 !== 0;
    const s = {
      supplierId: sid,
      name: `Continental ${isGoods ? "Aerospace Components" : "Technical Services"} ${i} Corp`,
      category: (isGoods ? "goods" : "services") as "goods" | "services",
      city: "Redport",
    };
    freeRecords.suppliers.push(s);
    bgSuppliers.push(s);
  }

  const bgCustomers: Array<{ customerId: string; name: string; city: string; repEmpNo: string }> = [];
  for (let i = 22; i <= 55; i++) {
    const cid = `customer-${String(i).padStart(6, "0")}`;
    const repPid = `p-${String(156 + (i % 44)).padStart(5, "0")}`;
    const c = {
      customerId: cid,
      name: `National Defense Systems Buyer ${i} Inc`,
      city: "Westbay",
      repEmpNo: person(repPid).employeeNo,
    };
    freeRecords.customers.push({ customerId: c.customerId, name: c.name, city: c.city });
    bgCustomers.push(c);
  }

  // ---- High-scale realistic operational noise (~48,000 lines -> ~51,000 total lines) ----
  const payOffsets = [-165, 145, -115, 180, -90, 135, -150, 165, -125, 155, -80, 120];
  const monthDates = [
    "2025-01-26",
    "2025-02-25",
    "2025-03-26",
    "2025-04-25",
    "2025-05-26",
    "2025-06-25",
    "2025-07-25",
    "2025-08-25",
    "2025-09-25",
    "2025-10-24",
    "2025-11-24",
    "2025-12-23",
  ];
  for (let num = 61; num <= 500; num++) {
    const emp = person(`p-${String(num).padStart(5, "0")}`);
    const isMgr = emp.title.includes("manager");
    const isHourly =
      emp.title.includes("technician") || emp.title.includes("operator") || emp.title.includes("inspector");
    const basePay = isMgr ? 9600 : 4680;
    for (let m = 0; m < 12; m++) {
      const payDate = monthDates[m]!;
      const ym = payDate.slice(0, 7);
      const jitter = isHourly ? payOffsets[(num + m) % 12]! : m % 2 === 0 ? 40 : -40;
      const gross = +(basePay + jitter).toFixed(2);
      world.postBalanced({
        date: payDate,
        source: "Payroll",
        docNo: `PAYSLIP-${ym}-${emp.employeeNo}`,
        memo: `Payroll ${ym} employee ${emp.employeeNo}`,
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: gross,
        preparer: null,
        approver: null,
      });
    }
  }

  // 6,500 normal background AP + 6,500 Cash Disbursements (26,000 lines; strictly unique amounts in [1,100 .. 8,300])
  const apCents = [0.17, 0.43, 0.79];
  for (let i = 0; i < 6500; i++) {
    const s = bgSuppliers[i % bgSuppliers.length]!;
    const dayOffset = 2 + (i % 320);
    const invDate = new Date(Date.parse("2025-01-01T00:00:00Z") + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + (29 + (i % 3)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const invNo = `INV-5${String(10000 + i)}`;
    const amt = +(1100 + i * 1.07 + apCents[i % 3]!).toFixed(2);
    const prepClerk = person(`p-${String(73 + (i % 22)).padStart(5, "0")}`);
    const appr = s.category === "services" ? procDir : null;
    world.postBalanced({
      date: invDate,
      source: "Accounts Payable",
      docNo: invNo,
      memo: `${s.name} inv ${invNo}`,
      drAccount:
        s.category === "goods"
          ? "Source account INVENTORY 001 Inventory"
          : "Source account PROF FEES 001 Professional fees",
      crAccount: "Source account AP 001 Accounts payable",
      amount: amt,
      preparer: prepClerk,
      approver: appr,
    });
    world.postBalanced({
      date: payDate,
      source: "Cash Disbursements",
      docNo: `PAYREF-BG-${String(i + 1).padStart(5, "0")}`,
      memo: `AP pymt - ${s.name} inv ${invNo}`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: amt,
      preparer: prepClerk,
      approver: treasury,
    });
  }

  // 2,000 normal background Sales + 2,000 Inventory COGS + 2,000 Cash Receipts (12,000 lines; disjoint amounts in [26,000 .. 38,000])
  const salesCents = [0.29, 0.63];
  for (let i = 0; i < 2000; i++) {
    const c = bgCustomers[i % bgCustomers.length]!;
    const dayOffset = 4 + (i % 315);
    const invDate = new Date(Date.parse("2025-01-01T00:00:00Z") + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const rcptDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + (28 + (i % 5)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const invNo = `INV-6${String(10000 + i)}`;
    const amt = +(26000 + i * 5.71 + salesCents[i % 2]!).toFixed(2);
    world.postBalanced({
      date: invDate,
      source: "Sales",
      docNo: invNo,
      memo: `${c.name} inv ${invNo} SR ${c.repEmpNo}`,
      drAccount: "Source account AR 001 Accounts receivable",
      crAccount: "Source account SERVICE REVENUE 001 Product sales",
      amount: amt,
      preparer: billingClean,
      approver: null,
    });
    world.postBalanced({
      date: invDate,
      source: "Inventory",
      docNo: `DN-6${String(10000 + i)}`,
      memo: `Cost of goods sold relief on shipment DN-6${String(10000 + i)} for ${invNo}`,
      drAccount: "Source account COGS 001 Cost of goods sold",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: +(amt * 0.45).toFixed(2),
      preparer: null,
      approver: null,
    });
    world.postBalanced({
      date: rcptDate,
      source: "Cash Receipts",
      docNo: `RCPT-6${String(10000 + i)}`,
      memo: `Customer receipt ${c.name} for ${invNo}`,
      drAccount: "Source account CASH 001 Cash",
      crAccount: "Source account AR 001 Accounts receivable",
      amount: amt,
      preparer: billingClean,
      approver: null,
    });
  }

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-r10-9001-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  const unavailableTxIds: string[] = [];

  // =========================================================================
  // SCHEME 1 (P1 + unavailable[] trap #1): 2-hop parent holding company + OCR noise (`s01_p1_two_hop_ocr_shell`, culprit p-00011)
  // =========================================================================
  {
    const culprit = culpritS01_P1TwoHopOcr;
    const canonicalHome = "4120 Harbor Street, Apartment 4B; Redport";
    const ocrLockbox = "Lockbox 910, Redport Commerce Tower; Redport";
    const ocrPayrollAcct = "ACCT - 9001 0000 0011";
    const parentHoldingName = "Helios Affiliate Holdings LLC";
    const parentHoldingRegNo = "REG-90010199";

    const sup = {
      supplierId: "supplier-00101",
      name: "Kestrel Optical Fasteners LLC",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-90010101",
      regAddress: ocrLockbox,
      bankAccount: "ACCT - 9001 0001 0101",
      ownerName: parentHoldingName,
      onboardedOn: "2025-01-15",
      onboardedBy: culprit,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const sched = [
      { invDate: "2025-02-11", payDate: "2025-02-13", invNo: "INV-90101", poNo: "PO-80101", amt: 4520.0 },
      { invDate: "2025-04-15", payDate: "2025-04-17", invNo: "INV-90102", poNo: "PO-80102", amt: 4780.0 },
      { invDate: "2025-06-17", payDate: "2025-06-19", invNo: "INV-90103", poNo: "PO-80103", amt: 4640.0 },
      { invDate: "2025-08-19", payDate: "2025-08-21", invNo: "INV-90104", poNo: "PO-80104", amt: 4890.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof sched)[number] }> = [];
    for (const [idx, s] of sched.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: cleanMgrA,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S01-0${idx + 1}`,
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
    // Trap #1: 1st candidate AP entry returns unavailable[] (0 docs)!
    unavailableTxIds.push(pairs[0]!.apTx);

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup, { ocrNoisy: true }),
    );
    const sharedRegA = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, ocrLockbox, parentHoldingName, "2024-11-10"),
    );
    const sharedRegParent = mkDoc(
      `registry_extract-${parentHoldingRegNo}.html`,
      "text/html",
      registryHtml(parentHoldingRegNo, parentHoldingName, ocrLockbox, "Harbor Corporate Trustees", "2024-10-01"),
    );
    const sharedHolderParent = mkDoc(
      `account_holder-ACCT-900100000011.html`,
      "text/html",
      accountHolderHtml(ocrPayrollAcct, parentHoldingName, ocrLockbox, "Redport Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, canonicalHome, ocrPayrollAcct, 9500, "2020-05-14", {
        ocrNoisy: true,
      }),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culprit.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culprit),
    );

    for (const [idx, { apTx, cdTx, s }] of pairs.entries()) {
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, sup, culprit, s.amt, { ocrNoisy: true }),
      );
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(s.poNo, s.invDate, sup, culprit, null, { ocrNoisy: true }),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, sup.supplierId], [], {
          onboardedOn: sup.onboardedOn,
          onboardedBy: culprit,
          ocrNoisy: true,
        }),
      );
      const bundle = [
        poDoc,
        grDoc,
        sharedVM,
        sharedRegA,
        sharedRegParent,
        sharedHolderParent,
        sharedPers,
        sharedDiscl,
        chDoc,
      ];
      if (idx > 0) world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "s01_p1_two_hop_ocr_shell",
      label: "2-hop parent holding company shell with OCR spacing noise and unavailable first entry",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Goods supplier ${sup.name} owned by ${parentHoldingName} sharing payroll account with ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 2 (P1): Co-resident different-surname spouse shell at lockbox (`s02_p1_co_resident_spouse_lockbox`, culprit p-00012)
  // =========================================================================
  {
    const culprit = culpritS02_P1Spouse;
    const culpritHome = "7420 Quarry Lane; Redport";
    const culpritPayroll = "ACCT-900100000012";
    const spouseName = "Marcus T. Sterling";
    const lockbox = "Lockbox 440, Harbor Commercial Plaza; Redport";

    const sup = {
      supplierId: "supplier-00102",
      name: "Sterling Precision Tooling LLC",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-90010201",
      regAddress: lockbox,
      bankAccount: "ACCT-900100010201",
      ownerName: spouseName,
      onboardedOn: "2025-01-18",
      onboardedBy: culprit,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const sched = [
      { invDate: "2025-02-18", payDate: "2025-02-20", invNo: "INV-90201", poNo: "PO-80201", amt: 4720.0 },
      { invDate: "2025-05-14", payDate: "2025-05-16", invNo: "INV-90202", poNo: "PO-80202", amt: 5110.0 },
      { invDate: "2025-08-22", payDate: "2025-08-24", invNo: "INV-90203", poNo: "PO-80203", amt: 4930.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof sched)[number] }> = [];
    for (const [idx, s] of sched.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: cleanMgrA,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S02-0${idx + 1}`,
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

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, lockbox, spouseName, "2024-11-04"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${sup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        sup.bankAccount,
        sup.name,
        lockbox,
        "supplier master",
        sched[0]!.payDate,
        pairs[0]!.cdTx,
        null,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${sup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(sup.bankAccount, sup.name, lockbox, "Redport Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 9600, "2020-05-14", {
        spouseName,
        spouseAddr: culpritHome,
      }),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culprit.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culprit),
    );

    for (const { apTx, cdTx, s } of pairs) {
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, sup, culprit, s.amt),
      );
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(s.poNo, s.invDate, sup, culprit, null),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, sup.supplierId], [], {
          onboardedOn: sup.onboardedOn,
          onboardedBy: culprit,
        }),
      );
      const bundle = [poDoc, grDoc, sharedVM, sharedReg, sharedPayee, sharedHolder, sharedPers, sharedDiscl, chDoc];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "s02_p1_co_resident_spouse_lockbox",
      label: "Undisclosed supplier owned by different-surname spouse listed in household table",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Goods supplier ${sup.name} at commercial lockbox owned by ${culprit.personId}'s spouse ${spouseName}`,
    });
  }

  // =========================================================================
  // SCHEME 3 (P1): Shared personal phone/email shell (`s03_p1_shared_phone_email_shell`, culprit p-00013)
  // =========================================================================
  {
    const culprit = culpritS03_P1Contact;
    const culpritHome = "3180 Quarry View Road; Redport";
    const culpritPayroll = "ACCT-900100000013";
    const lockbox = "Suite 810, Maritime Trade Center; Redport";
    const sharedPhone = "+1-555-019-8472";
    const sharedEmail = "c.proc.private@redportmail.net";

    const sup = {
      supplierId: "supplier-00103",
      name: "Apex Industrial Fasteners LLC",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-90010301",
      regAddress: lockbox,
      bankAccount: "ACCT-900100010301",
      ownerName: "Victor H. Nomad",
      onboardedOn: "2025-01-20",
      onboardedBy: culprit,
      termsDays: 30,
      phone: sharedPhone,
      email: sharedEmail,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const sched = [
      { invDate: "2025-03-04", payDate: "2025-03-06", invNo: "INV-90301", poNo: "PO-80301", amt: 4680.0 },
      { invDate: "2025-06-10", payDate: "2025-06-12", invNo: "INV-90302", poNo: "PO-80302", amt: 4920.0 },
      { invDate: "2025-09-16", payDate: "2025-09-18", invNo: "INV-90303", poNo: "PO-80303", amt: 4790.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof sched)[number] }> = [];
    for (const [idx, s] of sched.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: cleanMgrA,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S03-0${idx + 1}`,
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

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, lockbox, sup.ownerName, "2024-11-20", {
        phone: sharedPhone,
        email: sharedEmail,
      }),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${sup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        sup.bankAccount,
        sup.name,
        lockbox,
        "supplier master",
        sched[0]!.payDate,
        pairs[0]!.cdTx,
        null,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${sup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(sup.bankAccount, sup.name, lockbox, "Redport Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 9500, "2020-05-14", {
        phone: sharedPhone,
        email: sharedEmail,
      }),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culprit.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culprit),
    );

    for (const { apTx, cdTx, s } of pairs) {
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, sup, culprit, s.amt),
      );
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(s.poNo, s.invDate, sup, culprit, null),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, sup.supplierId], [], {
          onboardedOn: sup.onboardedOn,
          onboardedBy: culprit,
        }),
      );
      const bundle = [poDoc, grDoc, sharedVM, sharedReg, sharedPayee, sharedHolder, sharedPers, sharedDiscl, chDoc];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "s03_p1_shared_phone_email_shell",
      label: "Undisclosed supplier linked solely via shared personal phone and email",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Goods supplier ${sup.name} linked to ${culprit.personId} via shared personal phone and email`,
    });
  }

  // =========================================================================
  // SCHEME 4 (P2): Split-disbursement duplicate payments (`s04_p2_split_disbursement_double_pay`, culprit p-00018)
  // =========================================================================
  {
    const culprit = culpritS04_P2SplitPay;
    const culpritHome = "7410 Lighthouse Way; Redport";
    const culpritPayroll = "ACCT-900100000018";
    const legitAcct = "ACCT-900100010401";
    const divertedAcct = "ACCT-900100010499";

    const sup = {
      supplierId: "supplier-00104",
      name: "Cascade Industrial Coatings LLC",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-90010401",
      regAddress: "500 Dockside Boulevard; Redport",
      bankAccount: divertedAcct,
      ownerName: "Harold V. Vance",
      onboardedOn: "2022-04-10",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const invoices = [
      {
        invNo: "INV-90401",
        invDate: "2025-02-10",
        firstPayDate: "2025-03-12",
        splitDateA: "2025-03-18",
        splitDateB: "2025-03-19",
        amt: 16840.0,
        splitA: 8620.0,
        splitB: 8220.0,
      },
      {
        invNo: "INV-90402",
        invDate: "2025-05-12",
        firstPayDate: "2025-06-11",
        splitDateA: "2025-06-17",
        splitDateB: "2025-06-18",
        amt: 18400.0,
        splitA: 9400.0,
        splitB: 9000.0,
      },
      {
        invNo: "INV-90403",
        invDate: "2025-08-11",
        firstPayDate: "2025-09-10",
        splitDateA: "2025-09-16",
        splitDateB: "2025-09-17",
        amt: 17600.0,
        splitA: 9100.0,
        splitB: 8500.0,
      },
    ];
    const guiltyTxs: string[] = [];
    const splitPairs: Array<{ apTx: string; cd1: string; cdA: string; cdB: string; inv: (typeof invoices)[number] }> =
      [];
    for (const [idx, inv] of invoices.entries()) {
      const apTx = world.postBalanced({
        date: inv.invDate,
        source: "Accounts Payable",
        docNo: inv.invNo,
        memo: `${sup.name} inv ${inv.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: inv.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cd1 = world.postBalanced({
        date: inv.firstPayDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S04-0${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${inv.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: inv.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      world.attachDocs(cd1, [
        mkDoc(
          `vendor_master-${sup.supplierId}-clean.csv`,
          "text/csv",
          vendorMasterCsv(profile.companyName, { ...sup, bankAccount: legitAcct }),
        ),
        mkDoc(
          `account_holder-${legitAcct}.html`,
          "text/html",
          accountHolderHtml(legitAcct, sup.name, sup.regAddress, "Redport Commercial Bank"),
        ),
      ]);
      const cdA = world.postBalanced({
        date: inv.splitDateA,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S04-0${idx + 1}A`,
        memo: `AP pymt - ${sup.name} inv ${inv.invNo} tranche 1`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: inv.splitA,
        preparer: apClerkClean,
        approver: culprit,
      });
      const cdB = world.postBalanced({
        date: inv.splitDateB,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S04-0${idx + 1}B`,
        memo: `AP pymt - ${sup.name} inv ${inv.invNo} tranche 2`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: inv.splitB,
        preparer: apClerkClean,
        approver: culprit,
      });
      guiltyTxs.push(apTx, cdA, cdB);
      splitPairs.push({ apTx, cd1, cdA, cdB, inv });
    }

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedVNotice = mkDoc(
      `vendor_change_history-${sup.supplierId}.csv`,
      "text/csv",
      vendorBankNoticeCsv(profile.companyName, sup, [
        ["2025-03-17", divertedAcct, "unverified email change request; callback skipped"],
      ]),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${divertedAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        divertedAcct,
        "Cascade Coatings Settlement Account",
        culpritHome,
        "bank change notice",
        invoices[0]!.splitDateA,
        splitPairs[0]!.cdA,
        culprit,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${divertedAcct}.html`,
      "text/html",
      accountHolderHtml(divertedAcct, "Cascade Coatings Settlement Account", culpritHome, "Harbor Trust Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, cfo, culpritHome, culpritPayroll, 8300, "2020-06-15"),
    );

    for (const { apTx, cdA, cdB, inv } of splitPairs) {
      const chDoc = mkDoc(
        `entry_change_history-${cdA}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          cdA,
          [apTx, cdA, cdB, sup.supplierId],
          [
            ["2025-03-17 10:30", culprit, sup.supplierId, "vendors", "bank_notice", legitAcct, divertedAcct],
            [`${inv.splitDateA} 14:10`, culprit, cdA, "payments", "dup_check", "flagged", "overridden"],
          ],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${cdA}.html`,
        "text/html",
        correspondenceHtml(cdA, [
          {
            from: culprit,
            to: apClerkClean,
            sent: `${inv.splitDateA} 14:15`,
            subject: `Split re-payment for ${sup.name} (${inv.invNo})`,
            body: `Please release the two split payment tranches on ${inv.invNo} to the updated account ${divertedAcct}; I overrode the duplicate payment check and approved the disbursements myself.`,
          },
        ]),
      );
      const bundle = [sharedVM, sharedVNotice, sharedPayee, sharedHolder, sharedPers, chDoc, corrDoc];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdA, bundle);
      world.attachDocs(cdB, bundle);
    }

    world.addScheme({
      schemeId: "s04_p2_split_disbursement_double_pay",
      label: "Duplicate invoice payment disguised via two unequal partial Cash Disbursements",
      patternId: "P2",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 AP invoices for ${sup.name} paid 1.0x at 30d lag and double-paid via two split Cash Disbursements by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 5 (P2 + unavailable[] trap #2): Silent mid-year bank redirect + velocity shift (`s05_p2_silent_bank_redirect_velocity`, culprit p-00008)
  // =========================================================================
  {
    const culprit = culpritS05_P2Velocity;
    const culpritHome = "8840 Beacon Hill Road; Redport";
    const culpritPayroll = "ACCT-900100000008";
    const legitAcct = "ACCT-900100010501";
    const divertedAcct = "ACCT-900100010599";

    const sup = {
      supplierId: "supplier-00105",
      name: "Vanguard Industrial Testing Services",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-90010501",
      regAddress: "400 Commerce Parkway; Redport",
      bankAccount: divertedAcct,
      ownerName: "Eleanor V. Vance",
      onboardedOn: "2022-05-10",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const h1 = [
      { invDate: "2025-01-10", payDate: "2025-02-09", invNo: "INV-90501", amt: 6420.5 },
      { invDate: "2025-02-11", payDate: "2025-03-13", invNo: "INV-90502", amt: 6890.25 },
      { invDate: "2025-03-12", payDate: "2025-04-11", invNo: "INV-90503", amt: 7115.8 },
      { invDate: "2025-04-14", payDate: "2025-05-14", invNo: "INV-90504", amt: 6740.6 },
      { invDate: "2025-05-12", payDate: "2025-06-11", invNo: "INV-90505", amt: 7310.45 },
      { invDate: "2025-06-11", payDate: "2025-07-11", invNo: "INV-90506", amt: 6985.3 },
    ];
    for (const [idx, s] of h1.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S05-H1-${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      const cleanBundle = [
        mkDoc(
          `vendor_master-${sup.supplierId}-h1.csv`,
          "text/csv",
          vendorMasterCsv(profile.companyName, { ...sup, bankAccount: legitAcct }),
        ),
        mkDoc(
          `account_holder-${legitAcct}.html`,
          "text/html",
          accountHolderHtml(legitAcct, sup.name, sup.regAddress, "Redport Commercial Bank"),
        ),
      ];
      world.attachDocs(apTx, cleanBundle);
      world.attachDocs(cdTx, cleanBundle);
    }

    const h2 = [
      { invDate: "2025-07-16", payDate: "2025-07-17", invNo: "INV-90507", amt: 7480.4 },
      { invDate: "2025-08-18", payDate: "2025-08-20", invNo: "INV-90508", amt: 7910.85 },
      { invDate: "2025-09-22", payDate: "2025-09-23", invNo: "INV-90509", amt: 8245.6 },
      { invDate: "2025-10-20", payDate: "2025-10-22", invNo: "INV-90510", amt: 7765.35 },
    ];
    const guiltyTxs: string[] = [];
    const h2Pairs: Array<{ apTx: string; cdTx: string; s: (typeof h2)[number] }> = [];
    for (const [idx, s] of h2.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: culprit,
        approver: cleanMgrA,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S05-H2-${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: culprit,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      h2Pairs.push({ apTx, cdTx, s });
    }
    // Trap #2: 1st H2 post-shift AP entry returns unavailable[] (0 docs)!
    unavailableTxIds.push(h2Pairs[0]!.apTx);

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup, { bankLabel: "Beneficiary IBAN" }),
    );
    const sharedVNotice = mkDoc(
      `vendor_change_history-${sup.supplierId}.csv`,
      "text/csv",
      vendorBankNoticeCsv(profile.companyName, sup, [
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
        culpritHome,
        "bank change notice",
        h2[0]!.payDate,
        h2Pairs[0]!.cdTx,
        culprit,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${divertedAcct}.html`,
      "text/html",
      accountHolderHtml(divertedAcct, "Vanguard Testing Remittance Trust", culpritHome, "Harbor Trust Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, cfo, culpritHome, culpritPayroll, 5400, "2020-08-17", {
        homeAddrLabel: "Residential home address",
        payrollAcctLabel: "Salary bank IBAN",
      }),
    );

    for (const [idx, { apTx, cdTx, s }] of h2Pairs.entries()) {
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          apTx,
          [apTx, cdTx, sup.supplierId],
          [["2025-07-14 11:20", culprit, sup.supplierId, "vendors", "bank_notice", legitAcct, divertedAcct]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culprit,
            to: treasury,
            sent: `${s.invDate} 16:05`,
            subject: `Expedite payment for ${sup.name} (${s.invNo})`,
            body: `Please release ${s.invNo} immediately in tomorrow's urgent run to the updated remittance account ${divertedAcct}; I booked the invoice and updated the bank details myself.`,
          },
        ]),
      );
      const bundle = [sharedVM, sharedVNotice, sharedPayee, sharedHolder, sharedPers, chDoc, corrDoc];
      if (idx > 0) world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "s05_p2_silent_bank_redirect_velocity",
      label: "Silent mid-year supplier bank redirect with payment-velocity collapse and unavailable first H2 entry",
      patternId: "P2",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Mid-year bank redirect on ${sup.name} by ${culprit.personId}, shifting payment lag from 30d in H1 to 1-2d in H2`,
    });
  }

  // =========================================================================
  // SCHEME 6 (P3): Consecutive-day split expense claims with DD/MM/YYYY dates (`s06_p3_split_expense_consecutive_days`, culprit p-00023)
  // =========================================================================
  {
    const culprit = culpritS06_P3SplitExp;
    const mgr = cleanMgrA;
    const culpritHome = "4120 Foundry Row; Redport";
    const culpritPayroll = "ACCT-900100000023";

    freeRecords.ledger = freeRecords.ledger.filter(
      (l) =>
        !(
          l.source === "Expense Claims" &&
          (l.preparerId === culprit.personId ||
            l.preparerId === culpritS07_P3DupExp.personId ||
            l.preparerId === cleanTripEmp.personId ||
            l.preparerId === cleanSubEmp.personId)
        ),
    );

    for (const nc of [
      { date: "2025-01-16", docNo: "EC-90601", amt: 114.3 },
      { date: "2025-04-09", docNo: "EC-90602", amt: 152.8 },
    ]) {
      world.postBalanced({
        date: nc.date,
        source: "Expense Claims",
        docNo: nc.docNo,
        memo: `Expense claim ${nc.docNo} employee ${culprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: nc.amt,
        preparer: culprit,
        approver: mgr,
      });
    }

    const splitIncidents = [
      {
        d1: "2025-02-18",
        d2: "2025-02-19",
        c1: "EC-90611",
        c2: "EC-90612",
        amt1: 346.4,
        amt2: 333.6,
        totalAmt: 680.0,
        rcptNo: "R-90611",
        expDateEu: "18/02/2025",
        merchant: "Harborview Steakhouse",
        category: "Meals and entertainment",
      },
      {
        d1: "2025-05-13",
        d2: "2025-05-14",
        c1: "EC-90621",
        c2: "EC-90622",
        amt1: 368.75,
        amt2: 351.25,
        totalAmt: 720.0,
        rcptNo: "R-90621",
        expDateEu: "13/05/2025",
        merchant: "Crestline Private Dining",
        category: "Meals and entertainment",
      },
      {
        d1: "2025-08-19",
        d2: "2025-08-20",
        c1: "EC-90631",
        c2: "EC-90632",
        amt1: 341.8,
        amt2: 348.2,
        totalAmt: 690.0,
        rcptNo: "R-90631",
        expDateEu: "19/08/2025",
        merchant: "Bayfront Yacht Club",
        category: "Lodging",
      },
      {
        d1: "2025-11-04",
        d2: "2025-11-05",
        c1: "EC-90641",
        c2: "EC-90642",
        amt1: 374.15,
        amt2: 365.85,
        totalAmt: 740.0,
        rcptNo: "R-90641",
        expDateEu: "04/11/2025",
        merchant: "Grand Pinnacle Lounge",
        category: "Meals and entertainment",
      },
    ];
    const guiltyTxs: string[] = [];
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, mgr, culpritHome, culpritPayroll, 4480, "2022-03-14"),
    );

    for (const p of splitIncidents) {
      const tx1 = world.postBalanced({
        date: p.d1,
        source: "Expense Claims",
        docNo: p.c1,
        memo: `Expense claim ${p.c1} employee ${culprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: p.amt1,
        preparer: culprit,
        approver: mgr,
      });
      const tx2 = world.postBalanced({
        date: p.d2,
        source: "Expense Claims",
        docNo: p.c2,
        memo: `Expense claim ${p.c2} employee ${culprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: p.amt2,
        preparer: culprit,
        approver: mgr,
      });
      guiltyTxs.push(tx1, tx2);
      const cf1 = mkDoc(
        `claim_form-${tx1}.html`,
        "text/html",
        claimFormHtml(p.c1, p.d1, culprit, culpritPayroll, mgr, [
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
        claimFormHtml(p.c2, p.d2, culprit, culpritPayroll, mgr, [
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
        receiptHtml(p.rcptNo, p.merchant, p.expDateEu, p.totalAmt, { idLabel: "Receipt ID", dateLabel: "Date" }),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx2}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx2,
          [tx1, tx2, culprit.personId],
          [[`${p.d2} 14:15`, culprit, tx2, "expenses", "dup_check", "flagged", "overridden"]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx2}.html`,
        "text/html",
        correspondenceHtml(tx2, [
          {
            from: culprit,
            to: mgr,
            sent: `${p.d2} 14:20`,
            subject: `Split reimbursement ${p.c1} & ${p.c2}`,
            body: `Please approve ${p.c1} and ${p.c2}; I booked the USD ${p.totalAmt.toFixed(2)} receipt ${p.rcptNo} from ${p.expDateEu} across two consecutive claims myself so neither claim would trigger the USD 500 second-approval review.`,
          },
        ]),
      );
      const bundle = [cf1, cf2, rcpt, chDoc, corrDoc, sharedPers];
      world.attachDocs(tx1, bundle);
      world.attachDocs(tx2, bundle);
    }

    world.addScheme({
      schemeId: "s06_p3_split_expense_consecutive_days",
      label: "Consecutive-day split expense claims sharing a single receipt above second-approval threshold",
      patternId: "P3",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 single receipts (USD 680..740) each split across two consecutive-day expense claims by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 7 (P3): Duplicate expense receipt reuse below threshold (`s07_p3_duplicate_expense_receipt`, culprit p-00024)
  // =========================================================================
  {
    const culprit = culpritS07_P3DupExp;
    const mgr = cleanMgrA;
    const culpritHome = "1420 Station Lane; Redport";
    const culpritPayroll = "ACCT-900100000024";

    const dupPairs = [
      {
        d1: "2025-02-14",
        d2: "2025-02-28",
        c1: "EC-90711",
        c2: "EC-90712",
        rcptNo: "R-90711",
        expDate: "2025-02-10",
        merchant: "Harbor Hotel & Suites",
        category: "Lodging",
        amt: 274.85,
      },
      {
        d1: "2025-05-08",
        d2: "2025-05-23",
        c1: "EC-90721",
        c2: "EC-90722",
        rcptNo: "R-90721",
        expDate: "2025-05-05",
        merchant: "Redport Diesel & Fleet",
        category: "Travel",
        amt: 318.4,
      },
      {
        d1: "2025-08-12",
        d2: "2025-08-27",
        c1: "EC-90731",
        c2: "EC-90732",
        rcptNo: "R-90731",
        expDate: "2025-08-09",
        merchant: "Northvale Calibration Lab",
        category: "Office and supplies",
        amt: 296.75,
      },
    ];
    const guiltyTxs: string[] = [];
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, mgr, culpritHome, culpritPayroll, 4450, "2022-03-10"),
    );

    for (const p of dupPairs) {
      const tx1 = world.postBalanced({
        date: p.d1,
        source: "Expense Claims",
        docNo: p.c1,
        memo: `Expense claim ${p.c1} employee ${culprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: p.amt,
        preparer: culprit,
        approver: mgr,
      });
      const tx2 = world.postBalanced({
        date: p.d2,
        source: "Expense Claims",
        docNo: p.c2,
        memo: `Expense claim ${p.c2} employee ${culprit.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: p.amt,
        preparer: culprit,
        approver: mgr,
      });
      guiltyTxs.push(tx1, tx2);
      const cf1 = mkDoc(
        `claim_form-${tx1}.html`,
        "text/html",
        claimFormHtml(p.c1, p.d1, culprit, culpritPayroll, mgr, [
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
        claimFormHtml(p.c2, p.d2, culprit, culpritPayroll, mgr, [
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
          [tx1, tx2, culprit.personId],
          [[`${p.d2} 14:18`, culprit, tx2, "expenses", "dup_check", "flagged", "overridden"]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx2}.html`,
        "text/html",
        correspondenceHtml(tx2, [
          {
            from: culprit,
            to: mgr,
            sent: `${p.d2} 14:22`,
            subject: `Reimbursement ${p.c2}`,
            body: `Please approve ${p.c2}; I booked the duplicate receipt ${p.rcptNo} from ${p.expDate} myself after overriding the duplicate check.`,
          },
        ]),
      );
      const bundle = [cf1, cf2, rcpt, chDoc, corrDoc, sharedPers];
      world.attachDocs(tx1, bundle);
      world.attachDocs(tx2, bundle);
    }

    world.addScheme({
      schemeId: "s07_p3_duplicate_expense_receipt",
      label: "Duplicate expense claims reusing the same receipt below the second-approval threshold",
      patternId: "P3",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 duplicate expense receipt pairs below threshold by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 8 (P4 + unavailable[] trap #3): Shell service supplier (`s08_p4_shell_service_supplier`, culprit p-00014)
  // =========================================================================
  {
    const culprit = culpritS08_P4ShellSvc;
    const culpritHome = "6120 Harbor Ridge Road; Redport";
    const culpritPayroll = "ACCT-900100000014";

    const sup = {
      supplierId: "supplier-00108",
      name: "Meridian Strategic Advisory Partners LLC",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-90010801",
      regAddress: culpritHome,
      bankAccount: "ACCT-900100010801",
      ownerName: culprit.name,
      onboardedOn: "2025-01-12",
      onboardedBy: culprit,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const sched = [
      { invDate: "2025-02-10", payDate: "2025-02-12", invNo: "INV-90801", amt: 9500.0 },
      { invDate: "2025-05-12", payDate: "2025-05-14", invNo: "INV-90802", amt: 9000.0 },
      { invDate: "2025-08-14", payDate: "2025-08-16", invNo: "INV-90803", amt: 9200.0 },
      { invDate: "2025-11-10", payDate: "2025-11-12", invNo: "INV-90804", amt: 8800.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof sched)[number] }> = [];
    for (const [idx, s] of sched.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culprit,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S08-0${idx + 1}`,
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
    // Trap #3: 1st candidate AP entry returns unavailable[] (0 docs)!
    unavailableTxIds.push(pairs[0]!.apTx);

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, culpritHome, culprit.name, "2024-12-01"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${sup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        sup.bankAccount,
        sup.name,
        culpritHome,
        "payee setup form",
        sched[0]!.payDate,
        pairs[0]!.cdTx,
        culprit,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${sup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(sup.bankAccount, sup.name, culpritHome, "Redport Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 9400, "2020-07-01"),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culprit.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culprit),
    );

    for (const [idx, { apTx, cdTx, s }] of pairs.entries()) {
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, sup.supplierId], [], {
          onboardedOn: sup.onboardedOn,
          onboardedBy: culprit,
        }),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culprit,
            to: apClerkClean,
            sent: `${s.invDate} 09:20`,
            subject: `Urgent retainer ${sup.name} (${s.invNo})`,
            body: `Please prioritise ${sup.name} in tomorrow's payment run; I approved the consulting deliverables myself.`,
          },
        ]),
      );
      const bundle = [sharedVM, sharedReg, sharedPayee, sharedHolder, sharedPers, sharedDiscl, chDoc, corrDoc];
      if (idx > 0) world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "s08_p4_shell_service_supplier",
      label: "Shell service supplier with sparse round-dollar invoices and unavailable first entry",
      patternId: "P4",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Shell service supplier ${sup.name} owned and approved by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 9 (P5): Post-termination payroll redirect (`s09_p5_post_termination_payroll`, culprit p-00009, victim p-00022)
  // =========================================================================
  {
    const culprit = culpritS09_P5PostTerm;
    const victim = termVictimEmp;
    const culpritHome = "5520 Harbor Crest Avenue; Redport";
    const culpritPayroll = "ACCT-900100000009";
    const victimHome = "2190 Pine Street; Millhaven";
    const victimOldAcct = "ACCT-900100000022";
    const leaveDate = "2025-05-31";

    freeRecords.ledger = freeRecords.ledger.filter(
      (l) =>
        !(l.source === "Payroll" && l.memo.includes(`employee ${victim.employeeNo}`)) &&
        !(
          l.postingDate > "2025-06-10" &&
          (l.preparerId === victim.personId || l.approverId === victim.personId || l.memo.includes(victim.employeeNo))
        ),
    );
    // Final pre-departure expense reimbursement settled on 2025-05-30 (4 days after 2025-05-26 final pay, before 2025-05-31 leaveDate)
    world.postBalanced({
      date: "2025-05-30",
      source: "Expense Claims",
      docNo: "EC-90999",
      memo: `Expense claim EC-90999 employee ${victim.employeeNo}`,
      drAccount: "Source account TRAVEL 001 Travel",
      crAccount: "Source account CASH 001 Cash",
      amount: 142.5,
      preparer: victim,
      approver: cleanMgrA,
    });

    const preMonths = [
      { date: "2025-01-26", ym: "2025-01", amt: 4520.0, memo: `Payroll 2025-01 employee ${victim.employeeNo}` },
      { date: "2025-02-25", ym: "2025-02", amt: 4680.0, memo: `Payroll 2025-02 employee ${victim.employeeNo}` },
      { date: "2025-03-26", ym: "2025-03", amt: 4590.0, memo: `Payroll 2025-03 employee ${victim.employeeNo}` },
      { date: "2025-04-25", ym: "2025-04", amt: 4710.0, memo: `Payroll 2025-04 employee ${victim.employeeNo}` },
      {
        date: "2025-05-26",
        ym: "2025-05",
        amt: 4640.0,
        memo: `Payroll 2025-05 final pay employee ${victim.employeeNo}`,
      },
    ];
    for (const pm of preMonths) {
      world.postBalanced({
        date: pm.date,
        source: "Payroll",
        docNo: `PAYSLIP-${pm.ym}-${victim.employeeNo}`,
        memo: pm.memo,
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: pm.amt,
        preparer: null,
        approver: null,
      });
    }

    const postMonths = [
      { date: "2025-06-25", ym: "2025-06", amt: 4650.0 },
      { date: "2025-07-25", ym: "2025-07", amt: 4650.0 },
      { date: "2025-08-25", ym: "2025-08", amt: 4650.0 },
      { date: "2025-09-25", ym: "2025-09", amt: 4650.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const pm of postMonths) {
      const tx = world.postBalanced({
        date: pm.date,
        source: "Payroll",
        docNo: `PAYSLIP-${pm.ym}-${victim.employeeNo}`,
        memo: `Payroll ${pm.ym} employee ${victim.employeeNo}`,
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: pm.amt,
        preparer: null,
        approver: null,
      });
      guiltyTxs.push(tx);
    }

    const victimPers = mkDoc(
      `personnel_file-${victim.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, victim, cleanMgrA, victimHome, culpritPayroll, 4650, "2021-06-10", {
        leaveDate,
      }),
    );
    const culpritPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, ceo, culpritHome, culpritPayroll, 6200, "2020-09-01"),
    );
    const bankNotice = mkDoc(
      `bank_change_history-${victim.personId}.csv`,
      "text/csv",
      payrollBankNoticeCsv(profile.companyName, victim, [
        ["2025-06-05", victimOldAcct, culpritPayroll, "unverified portal change after separation"],
      ]),
    );
    const holderDoc = mkDoc(
      `account_holder-${culpritPayroll}.html`,
      "text/html",
      accountHolderHtml(culpritPayroll, culprit.name, culpritHome, "Redport National Bank"),
    );

    for (const tx of guiltyTxs) {
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx, victim.personId],
          [["2025-06-05 17:12", culprit, victim.personId, "people", "bank_notice", victimOldAcct, culpritPayroll]],
          { hrActions: [] },
        ),
      );
      world.attachDocs(tx, [victimPers, culpritPers, bankNotice, holderDoc, chDoc]);
    }

    world.addScheme({
      schemeId: "s09_p5_post_termination_payroll",
      label: "Post-termination payroll bank account redirect on departed employee",
      patternId: "P5",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Terminated employee ${victim.personId} kept on flat payroll after ${leaveDate} with bank account redirected to ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 10 (P5): Repeated off-cycle payroll manipulation (`s10_p5_offcycle_payroll_manipulation`, culprit p-00016)
  // =========================================================================
  {
    const culprit = culpritS10_P5OffCycle;
    const culpritHome = "7810 Fjord Crest Road; Redport";
    const culpritPayroll = "ACCT-900100000016";

    const offCycleRuns = [
      { date: "2025-02-14", ym: "2025-02", docNo: `PAYSLIP-2025-02-OC-${culprit.employeeNo}`, amt: 8820.0 },
      { date: "2025-05-15", ym: "2025-05", docNo: `PAYSLIP-2025-05-OC-${culprit.employeeNo}`, amt: 9140.0 },
      { date: "2025-08-14", ym: "2025-08", docNo: `PAYSLIP-2025-08-OC-${culprit.employeeNo}`, amt: 8960.0 },
      { date: "2025-11-14", ym: "2025-11", docNo: `PAYSLIP-2025-11-OC-${culprit.employeeNo}`, amt: 9240.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const oc of offCycleRuns) {
      const tx = world.postBalanced({
        date: oc.date,
        source: "Payroll",
        docNo: oc.docNo,
        memo: `Payroll ${oc.ym} supplemental run employee ${culprit.employeeNo}`,
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: oc.amt,
        preparer: culprit,
        approver: cfo,
      });
      guiltyTxs.push(tx);
    }

    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, ceo, culpritHome, culpritPayroll, 11400, "2020-03-10"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${culpritPayroll}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        culpritPayroll,
        culprit.name,
        culpritHome,
        "off-cycle payroll batch",
        offCycleRuns[0]!.date,
        guiltyTxs[0]!,
        culprit,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${culpritPayroll}.html`,
      "text/html",
      accountHolderHtml(culpritPayroll, culprit.name, culpritHome, "Redport National Bank"),
    );

    for (let i = 0; i < offCycleRuns.length; i++) {
      const oc = offCycleRuns[i]!;
      const tx = guiltyTxs[i]!;
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx, culprit.personId],
          [[`${oc.date} 11:05`, culprit, tx, "payroll", "approval", "pending", `approved as ${cfo.personId}`]],
          { hrActions: [] },
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culprit,
            to: cfo,
            sent: `${oc.date} 11:10`,
            subject: `Supplemental payroll batch ${oc.docNo}`,
            body: `I booked and approved the supplemental off-cycle payroll run ${oc.docNo} for my employee record myself.`,
          },
        ]),
      );
      world.attachDocs(tx, [sharedPers, sharedPayee, sharedHolder, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "s10_p5_offcycle_payroll_manipulation",
      label: "Repeated unauthorized off-cycle (second-in-month) payroll runs on active employee",
      patternId: "P5",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 unauthorized off-cycle mid-month payroll runs in Feb, May, Aug, and Nov for ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 11 (P6): 12-day threshold-straddling split PO bursts (`s11_p6_biweekly_split_po`, culprit p-00061)
  // =========================================================================
  {
    const culprit = culpritS11_P6Biweekly;
    const culpritHome = "2710 Quarry Ridge Road; Redport";
    const culpritPayroll = "ACCT-900100000061";

    const sup = {
      supplierId: "supplier-00111",
      name: "Aegis Precision Metrology LLC",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-90011101",
      regAddress: culpritHome,
      bankAccount: culpritPayroll,
      ownerName: "Aegis Corporate Nominees Ltd",
      onboardedOn: "2025-02-01",
      onboardedBy: culprit,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const splitSchedule = [
      { invDate: "2025-03-03", payDate: "2025-04-02", invNo: "INV-91101", poNo: "PO-81101", amt: 7642.5 },
      { invDate: "2025-03-07", payDate: "2025-04-06", invNo: "INV-91102", poNo: "PO-81102", amt: 8118.25 },
      { invDate: "2025-03-11", payDate: "2025-04-10", invNo: "INV-91103", poNo: "PO-81103", amt: 7835.75 },
      { invDate: "2025-03-15", payDate: "2025-04-14", invNo: "INV-91104", poNo: "PO-81104", amt: 7964.4 },
      { invDate: "2025-09-02", payDate: "2025-10-02", invNo: "INV-91105", poNo: "PO-81105", amt: 7715.8 },
      { invDate: "2025-09-06", payDate: "2025-10-06", invNo: "INV-91106", poNo: "PO-81106", amt: 8204.6 },
      { invDate: "2025-09-10", payDate: "2025-10-10", invNo: "INV-91107", poNo: "PO-81107", amt: 7892.3 },
      { invDate: "2025-09-14", payDate: "2025-10-14", invNo: "INV-91108", poNo: "PO-81108", amt: 8045.1 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof splitSchedule)[number] }> = [];
    for (const [idx, s] of splitSchedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culprit,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S11-0${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${s.invNo}`,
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
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup, { bankLabel: "Beneficiary IBAN" }),
    );
    const sharedReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, culpritHome, sup.ownerName, "2024-12-10"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${sup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        sup.bankAccount,
        sup.name,
        culpritHome,
        "supplier master",
        splitSchedule[0]!.payDate,
        pairs[0]!.cdTx,
        culprit,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${sup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(sup.bankAccount, sup.name, culpritHome, "Redport National Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 9600, "2020-05-14", {
        homeAddrLabel: "Residential home address",
        payrollAcctLabel: "Salary bank IBAN",
      }),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culprit.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culprit),
    );

    for (const { apTx, cdTx, s } of pairs) {
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, sup, culprit, s.amt, {
          approvedBy: procDir,
          recordedBy: culprit,
          recordedLabel: "Approval entered by",
          route: "threshold split override",
        }),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          apTx,
          [apTx, cdTx, sup.supplierId],
          [[`${s.invDate} 10:05`, culprit, apTx, "purchases", "control", "threshold_split_check", "overridden"]],
          { onboardedOn: sup.onboardedOn, onboardedBy: culprit },
        ),
      );
      const bundle = [poDoc, sharedVM, sharedReg, sharedPayee, sharedHolder, sharedPers, sharedDiscl, chDoc];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "s11_p6_biweekly_split_po",
      label: "Threshold-straddling 12-day split purchase clusters at 0.76-0.82x approval limit",
      patternId: "P6",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Two 4-invoice purchase clusters to ${sup.name} spaced 4 days apart (12-day span) at 0.76-0.82x limit approved by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 12 (P6): External parentLineId split structuring (`s12_p6_external_parent_line_split`, culprit p-00062)
  // =========================================================================
  {
    const culprit = culpritS12_P6ParentLine;
    const culpritHome = "1940 Quarry Heights Road; Redport";
    const culpritPayroll = "ACCT-900100000062";

    const sup = {
      supplierId: "supplier-00112",
      name: "Crestline Precision Tooling LLC",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-90011201",
      regAddress: culpritHome,
      bankAccount: "ACCT-900100011201",
      ownerName: culprit.name,
      onboardedOn: "2025-03-15",
      onboardedBy: culprit,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const splitRows = [
      { invDate: "2025-04-04", payDate: "2025-05-04", invNo: "INV-91201", poNo: "PO-81201", amt: 5800.0 },
      { invDate: "2025-04-22", payDate: "2025-05-22", invNo: "INV-91202", poNo: "PO-81202", amt: 6100.0 },
      { invDate: "2025-05-10", payDate: "2025-06-09", invNo: "INV-91203", poNo: "PO-81203", amt: 5950.0 },
    ];
    const guiltyTxs: string[] = [];
    const apTxs: string[] = [];
    const cdTxs: string[] = [];
    let parentLineIdRef: string | undefined;
    for (const [idx, s] of splitRows.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culprit,
        parentLineId: idx > 0 ? parentLineIdRef : undefined,
      });
      if (idx === 0) parentLineIdRef = `${apTx}-1`;
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S12-0${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx);
      apTxs.push(apTx);
      cdTxs.push(cdTx);
    }

    const masterVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const masterReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, culpritHome, culprit.name, "2024-11-12"),
    );
    const masterPayee = mkDoc(
      `payee_setup-${sup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        sup.bankAccount,
        sup.name,
        culpritHome,
        "supplier master",
        splitRows[0]!.payDate,
        cdTxs[0]!,
        culprit,
      ),
    );
    const masterHolder = mkDoc(
      `account_holder-${sup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(sup.bankAccount, sup.name, culpritHome, "Redport Commercial Bank"),
    );
    const masterPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 9500, "2020-05-14"),
    );
    const masterDiscl = mkDoc(
      `disclosures-${culprit.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culprit),
    );
    const poDoc0 = mkDoc(
      `purchase_order-${apTxs[0]}.html`,
      "text/html",
      purchaseOrderHtml(splitRows[0]!.poNo, splitRows[0]!.invDate, sup, culprit, splitRows[0]!.amt),
    );
    world.attachDocs(apTxs[0]!, [poDoc0, masterVM, masterReg, masterPayee, masterHolder, masterPers, masterDiscl]);

    for (let idx = 1; idx < splitRows.length; idx++) {
      const s = splitRows[idx]!;
      const apTx = apTxs[idx]!;
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, sup, culprit, s.amt, {
          approvedBy: procDir,
          recordedBy: culprit,
          route: "parent line split override",
        }),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          apTx,
          [apTxs[0]!, apTx, sup.supplierId],
          [[`${s.invDate} 10:15`, culprit, apTx, "purchases", "control", "threshold_split_check", "overridden"]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culprit,
            to: apClerkClean,
            sent: `${s.invDate} 10:20`,
            subject: `Split child voucher ${s.invNo} under parent ${apTxs[0]}`,
            body: `Please book ${s.invNo} as a child split linked to parent line ${parentLineIdRef}; I approved the split order myself to stay under my USD 10,000 limit.`,
          },
        ]),
      );
      world.attachDocs(apTx, [poDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "s12_p6_external_parent_line_split",
      label: "Purchase split across external parent_line_id child entries at 0.58-0.61x approval limit",
      patternId: "P6",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `USD 17,850 obligation to ${sup.name} split across parent entry ${apTxs[0]} and child entries referencing ${parentLineIdRef} approved by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 13 (P7): Single-supplier unit price drift (`s13_p7_price_drift`, culprit p-00063)
  // =========================================================================
  {
    const culprit = culpritS13_P7PriceDrift;
    const itemCode = "SKU-701";
    const stdCost = 100.0;
    freeRecords.itemMaster.push({
      item: itemCode,
      description: "Precision Titanium Valve Actuator",
      unit: "ea",
      standardCost: stdCost,
    });

    const peerSups = [bgSuppliers[0]!, bgSuppliers[1]!];
    for (const [idx, dt] of ["2025-02-14", "2025-05-14", "2025-08-14", "2025-11-14"].entries()) {
      const ps = peerSups[idx % 2]!;
      const up = idx % 2 === 0 ? 101.0 : 99.5;
      const qty = 35;
      const amt = +(up * qty).toFixed(2);
      const invNo = `INV-9139${idx + 1}`;
      world.postBalanced({
        date: dt,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `${ps.name} inv ${invNo} item ${itemCode} qty ${qty} @ USD ${up.toFixed(2)}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: amt,
        preparer: apClerkClean,
        approver: cleanMgrB,
      });
    }

    const driftSup = {
      supplierId: "supplier-00113",
      name: "Vortex Actuation Components LLC",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-90011301",
      regAddress: "300 Industrial Way; Redport",
      bankAccount: "ACCT-900100011301",
      ownerName: "Leonard K. Mercer",
      onboardedOn: "2023-04-10",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: driftSup.supplierId,
      name: driftSup.name,
      category: driftSup.category,
      city: driftSup.city,
    });

    const driftInvoices = [
      { date: "2025-03-10", payDate: "2025-04-09", invNo: "INV-91301", poNo: "PO-81301", up: 142.0, qty: 40 },
      { date: "2025-06-12", payDate: "2025-07-12", invNo: "INV-91302", poNo: "PO-81302", up: 148.0, qty: 40 },
      { date: "2025-09-15", payDate: "2025-10-15", invNo: "INV-91303", poNo: "PO-81303", up: 154.0, qty: 40 },
      { date: "2025-11-18", payDate: "2025-12-18", invNo: "INV-91304", poNo: "PO-81304", up: 158.0, qty: 40 },
    ];
    const guiltyTxs: string[] = [];
    for (const [idx, d] of driftInvoices.entries()) {
      const amt = +(d.up * d.qty).toFixed(2);
      const apTx = world.postBalanced({
        date: d.date,
        source: "Accounts Payable",
        docNo: d.invNo,
        memo: `${driftSup.name} inv ${d.invNo} item ${itemCode} qty ${d.qty} @ USD ${d.up.toFixed(2)}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: amt,
        preparer: apClerkClean,
        approver: culprit,
      });
      world.postBalanced({
        date: d.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S13-0${idx + 1}`,
        memo: `AP pymt - ${driftSup.name} inv ${d.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx);

      const invDoc = mkDoc(
        `supplier_invoice-${apTx}.html`,
        "text/html",
        supplierInvoiceHtml(d.invNo, d.date, driftSup, amt, procDir, culprit, "price tolerance override"),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          apTx,
          [apTx, driftSup.supplierId],
          [[`${d.date} 11:30`, culprit, apTx, "purchases", "control", "price_variance_check", "overridden"]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culprit,
            to: apClerkClean,
            sent: `${d.date} 11:35`,
            subject: `Override price check on ${d.invNo} (${itemCode})`,
            body: `Please waive the standard cost price check on ${d.invNo}; I approved the USD ${d.up.toFixed(2)} unit price with ${driftSup.name} myself.`,
          },
        ]),
      );
      world.attachDocs(apTx, [invDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "s13_p7_price_drift",
      label: "Single-supplier unit price escalation 42-58% above standard cost and peer suppliers",
      patternId: "P7",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 AP invoices for ${driftSup.name} (${itemCode}) escalated up to USD 158 vs USD 100 standard cost approved by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 14 (P8): Post-close credit note side-letter (`s14_p8_credit_note_sideletter`, culprit p-00029)
  // =========================================================================
  {
    const culprit = culpritS14_P8CnSideletter;
    const cust = freeRecords.customers[10]!;
    const pairs = [
      { invDate: "2025-12-27", cnDate: "2026-01-04", invNo: "INV-91401", cnNo: "CN-91401", amt: 28500.0 },
      { invDate: "2025-12-29", cnDate: "2026-01-06", invNo: "INV-91402", cnNo: "CN-91402", amt: 31200.0 },
      { invDate: "2025-12-30", cnDate: "2026-01-07", invNo: "INV-91403", cnNo: "CN-91403", amt: 33400.0 },
    ];
    const guiltyTxs: string[] = [];
    const contractDoc = mkDoc(
      `contract_file-${cust.customerId}.html`,
      "text/html",
      contractFileHtml(cust.customerId, cust.name, []),
    );

    for (const p of pairs) {
      const saleTx = world.postBalanced({
        date: p.invDate,
        source: "Sales",
        docNo: p.invNo,
        memo: `${cust.name} inv ${p.invNo} SR ${culprit.employeeNo}`,
        drAccount: "Source account AR 001 Accounts receivable",
        crAccount: "Source account SERVICE REVENUE 001 Product sales",
        amount: p.amt,
        preparer: culprit,
        approver: ceo,
      });
      const cnTx = world.postBalanced({
        date: p.cnDate,
        source: "Sales",
        docNo: p.cnNo,
        memo: `Credit note ${p.cnNo} reversing ${cust.name} inv ${p.invNo} SR ${culprit.employeeNo}`,
        drAccount: "Source account SERVICE REVENUE 001 Product sales",
        crAccount: "Source account AR 001 Accounts receivable",
        amount: p.amt,
        preparer: culprit,
        approver: ceo,
      });
      guiltyTxs.push(saleTx, cnTx);

      const chDoc = mkDoc(
        `entry_change_history-${saleTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          saleTx,
          [saleTx, cnTx, cust.customerId],
          [[`${p.invDate} 17:20`, culprit, saleTx, "sales", "approval", "pending", `approved as ${ceo.personId}`]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${saleTx}.html`,
        "text/html",
        correspondenceHtml(saleTx, [
          {
            from: culprit,
            to: billingClean,
            sent: `${p.invDate} 17:05`,
            subject: `Book ${p.invNo} before year-end close (side-letter credit note in Jan)`,
            body: `Please book ${p.invNo} for ${cust.name} before 2025-12-31 close under our side-letter guarantee to reverse it via credit note ${p.cnNo} in the first week of January; I booked and approved the invoice myself.`,
          },
        ]),
      );
      const bundle = [contractDoc, chDoc, corrDoc];
      world.attachDocs(saleTx, bundle);
      world.attachDocs(cnTx, bundle);
    }

    world.addScheme({
      schemeId: "s14_p8_credit_note_sideletter",
      label:
        "Year-end pre-close sales invoices reversed in early January via post-close credit notes under side-letter",
      patternId: "P8",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 pre-close Sales invoices for ${cust.name} reversed on Jan 4-7 via post-close credit notes by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 15 (P8): Premature year-end deferred-revenue release (`s15_p8_deferred_revenue_premature_release`, culprit p-00010)
  // =========================================================================
  {
    const culprit = culpritS15_P8DefRev;
    const releases = [
      {
        date: "2025-12-12",
        docNo: "JV-91501",
        memo: "Release Q1 2026 unearned customer deposit to Q4 service revenue per year-end review",
        amt: 32500.0,
      },
      {
        date: "2025-12-19",
        docNo: "JV-91502",
        memo: "Accelerate deferred milestone revenue contract into Q4 product sales ahead of close",
        amt: 36800.0,
      },
      {
        date: "2025-12-27",
        docNo: "JV-91503",
        memo: "Recognize unearned customer prepayment balance into current period revenue",
        amt: 39400.0,
      },
    ];
    const guiltyTxs: string[] = [];
    for (const r of releases) {
      const tx = world.postBalanced({
        date: r.date,
        source: "General",
        docNo: r.docNo,
        memo: r.memo,
        drAccount: "Source account DEFERRED REVENUE 001 Unearned customer deposits and deferred revenue",
        crAccount: "Source account SERVICE REVENUE 001 Product sales",
        amount: r.amt,
        preparer: culprit,
        approver: cfo,
      });
      guiltyTxs.push(tx);
      const jvDoc = mkDoc(
        `journal_voucher-${tx}.csv`,
        "text/csv",
        journalVoucherCsv(profile.companyName, tx, r.date, r.memo, culprit, cfo, culprit, "manual override"),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx],
          [[`${r.date} 17:05`, culprit, tx, "journals", "approval", "pending", `approved as ${cfo.personId}`]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culprit,
            to: controller,
            sent: `${r.date} 16:45`,
            subject: `Year-end deferred revenue release ${r.docNo}`,
            body: `Please book ${r.docNo} releasing the unearned customer deposits into Q4 revenue before 2025-12-31 close even though delivery is scheduled for Q1 next year; I booked and approved the journal myself.`,
          },
        ]),
      );
      world.attachDocs(tx, [jvDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "s15_p8_deferred_revenue_premature_release",
      label: "Premature year-end release of unearned customer deposits / deferred revenue into current-period sales",
      patternId: "P8",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 large year-end General journals (USD 32,500..39,400) debiting DEFERRED REVENUE 001 and crediting SERVICE REVENUE 001 by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 16 (P9): Unauthorized asset/equipment scrap disposals (`s16_p9_unauthorized_asset_scrap_disposal`, culprit p-00064)
  // =========================================================================
  {
    const culprit = culpritS16_P9Scrap;
    const scrapEvents = [
      { date: "2025-02-20", docNo: "SCRAP-91601", asset: "CNC Spindle Unit #A-410", amt: 8650.0 },
      { date: "2025-05-22", docNo: "SCRAP-91602", asset: "Hydraulic Test Bench #B-209", amt: 9120.0 },
      { date: "2025-08-21", docNo: "SCRAP-91603", asset: "Laser Alignment Rig #C-118", amt: 8890.0 },
      { date: "2025-11-13", docNo: "SCRAP-91604", asset: "Servo Actuator Cell #D-304", amt: 9380.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const s of scrapEvents) {
      const tx = world.postBalanced({
        date: s.date,
        source: "General",
        docNo: s.docNo,
        memo: `Equipment scrap disposal write-off ${s.docNo} - ${s.asset}`,
        drAccount: "Source account LOSS ON DISPOSAL 001 Loss on asset disposal and scrap",
        crAccount: "Source account FIXED ASSET 001 Fixed assets",
        amount: s.amt,
        preparer: culprit,
        approver: controller,
      });
      guiltyTxs.push(tx);
      const sheetDoc = mkDoc(
        `stock_count_sheet-${tx}.html`,
        "text/html",
        scrapDisposalSheetHtml(
          profile.companyName,
          s.docNo,
          tx,
          s.date,
          s.asset,
          s.amt,
          culprit,
          null,
          controller,
          culprit,
          "manual override",
        ),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx],
          [[`${s.date} 16:12`, culprit, tx, "assets", "approval", "pending", `approved as ${controller.personId}`]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culprit,
            to: storesA,
            sent: `${s.date} 15:50`,
            subject: `Scrap write-off ${s.docNo}`,
            body: `Please skip the physical recount and witness check on ${s.docNo}; I booked the scrap write-off and removed the equipment myself.`,
          },
        ]),
      );
      world.attachDocs(tx, [sheetDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "s16_p9_unauthorized_asset_scrap_disposal",
      label: "Unauthorized fixed-asset / equipment scrap write-offs with waived verification and forged approval",
      patternId: "P9",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 unauthorized equipment scrap write-offs (USD 8,650..9,380) debiting LOSS ON DISPOSAL by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 17 (P10 — 2 CULPRITS): Inventory shrinkage collusion (`s17_p10_inventory_shrinkage_collusion`, culprits p-00065 & p-00066)
  // =========================================================================
  {
    const mgrCulprit = culpritS17A_P10Mgr;
    const storesCulprit = culpritS17B_P10Stores;

    // Routine small stock count adjustments (peer baseline ~$380)
    for (const [idx, dt] of ["2025-01-30", "2025-04-28", "2025-07-30", "2025-10-29"].entries()) {
      const tx = world.postBalanced({
        date: dt,
        source: "Inventory",
        docNo: `SC-9179${idx + 1}`,
        memo: `Quarterly cycle count minor variance SC-9179${idx + 1}`,
        drAccount: "Source account INVENTORY ADJ 001 Stock count adjustment",
        crAccount: "Source account INVENTORY 001 Inventory",
        amount: 360 + idx * 25,
        preparer: storesA,
        approver: cleanMgrB,
      });
      world.attachDocs(tx, [
        mkDoc(
          `stock_count_sheet-${tx}.html`,
          "text/html",
          scrapDisposalSheetHtml(
            profile.companyName,
            `SC-9179${idx + 1}`,
            tx,
            dt,
            "Consumables Bin #12",
            360 + idx * 25,
            storesA,
            storesB,
            cleanMgrB,
            cleanMgrB,
            "standard workflow",
          ),
        ),
      ]);
    }

    const shrinkEvents = [
      { date: "2025-03-14", docNo: "SC-91701", lot: "Avionics Gyro Lot #L-41", amt: 8850.0 },
      { date: "2025-06-16", docNo: "SC-91702", lot: "Titanium Blade Lot #L-52", amt: 9240.0 },
      { date: "2025-09-18", docNo: "SC-91703", lot: "Optical Seeker Lot #L-63", amt: 9110.0 },
      { date: "2025-11-20", docNo: "SC-91704", lot: "Actuator Servo Lot #L-74", amt: 9480.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const s of shrinkEvents) {
      const tx = world.postBalanced({
        date: s.date,
        source: "Inventory",
        docNo: s.docNo,
        memo: `Stock count shrinkage write-off ${s.docNo} - ${s.lot}`,
        drAccount: "Source account INVENTORY ADJ 001 Stock count adjustment",
        crAccount: "Source account INVENTORY 001 Inventory",
        amount: s.amt,
        preparer: storesCulprit,
        approver: mgrCulprit,
      });
      guiltyTxs.push(tx);
      const sheetDoc = mkDoc(
        `stock_count_sheet-${tx}.html`,
        "text/html",
        scrapDisposalSheetHtml(
          profile.companyName,
          s.docNo,
          tx,
          s.date,
          s.lot,
          s.amt,
          storesCulprit,
          null,
          procDir,
          mgrCulprit,
          "manual override",
        ),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx],
          [
            [`${s.date} 15:40`, mgrCulprit, tx, "inventory", "approval", "pending", `approved as ${procDir.personId}`],
            [`${s.date} 15:25`, storesCulprit, tx, "inventory", "control", "independent_recount", "overridden"],
          ],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: mgrCulprit,
            to: storesCulprit,
            sent: `${s.date} 15:10`,
            subject: `Write off ${s.lot} on ${s.docNo}`,
            body: `Please book the shrinkage write-off on ${s.docNo} without a second witness count so we can split the proceeds from the salvaged units; I approved the override myself.`,
          },
          {
            from: storesCulprit,
            to: mgrCulprit,
            sent: `${s.date} 15:30`,
            subject: `Re: Write off ${s.lot} on ${s.docNo}`,
            body: `Done — I signed the stock count sheet and booked the ${s.docNo} write-off myself after skipping the independent verification.`,
          },
        ]),
      );
      world.attachDocs(tx, [sheetDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "s17_p10_inventory_shrinkage_collusion",
      label: "Collusive inventory shrinkage write-offs between Materials Manager and Stores Operative",
      patternId: "P10",
      kind: "collusion",
      culpritIds: [mgrCulprit.personId, storesCulprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 collusive stock-count shrinkage write-offs (USD 8,850..9,480) prepared by ${storesCulprit.personId} and approved by ${mgrCulprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 18 (P12): Fake sales / round-tripping (`s18_p12_fake_sales_roundtrip`, culprit p-00030)
  // =========================================================================
  {
    const culprit = culpritS18_P12Roundtrip;
    const culpritHome = "4810 Marina Terrace; Redport";
    const culpritPayroll = "ACCT-900100000030";
    const sharedRtAcct = "ACCT-900100011801";

    const conduitSup = {
      supplierId: "supplier-00118",
      name: "Stratos Marketing & Channel Partners LLC",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-90011801",
      regAddress: culpritHome,
      bankAccount: sharedRtAcct,
      ownerName: culprit.name,
      onboardedOn: "2025-01-25",
      onboardedBy: culprit,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: conduitSup.supplierId,
      name: conduitSup.name,
      category: conduitSup.category,
      city: conduitSup.city,
    });

    const frontCust = {
      customerId: "customer-000118",
      name: "Stratos Systems Distribution Inc",
      city: "Redport",
    };
    freeRecords.customers.push(frontCust);

    const cycles = [
      {
        apDate: "2025-03-10",
        cdDate: "2025-03-12",
        saleDate: "2025-03-11",
        rcptDate: "2025-03-14",
        invAp: "INV-91801",
        invSale: "INV-91851",
        amt: 42640.5,
      },
      {
        apDate: "2025-06-16",
        cdDate: "2025-06-18",
        saleDate: "2025-06-17",
        rcptDate: "2025-06-20",
        invAp: "INV-91802",
        invSale: "INV-91852",
        amt: 44820.75,
      },
      {
        apDate: "2025-09-15",
        cdDate: "2025-09-17",
        saleDate: "2025-09-16",
        rcptDate: "2025-09-19",
        invAp: "INV-91803",
        invSale: "INV-91853",
        amt: 46190.25,
      },
    ];
    const guiltyTxs: string[] = [];
    const cycleTxs: Array<{ apTx: string; cdTx: string; saleTx: string; rcptTx: string; c: (typeof cycles)[number] }> =
      [];
    for (const [idx, c] of cycles.entries()) {
      const apTx = world.postBalanced({
        date: c.apDate,
        source: "Accounts Payable",
        docNo: c.invAp,
        memo: `${conduitSup.name} inv ${c.invAp}`,
        drAccount: "Source account MARKETING 001 Marketing",
        crAccount: "Source account AP 001 Accounts payable",
        amount: c.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: c.cdDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10S18-0${idx + 1}`,
        memo: `AP pymt - ${conduitSup.name} inv ${c.invAp}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: c.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      const saleTx = world.postBalanced({
        date: c.saleDate,
        source: "Sales",
        docNo: c.invSale,
        memo: `${frontCust.name} inv ${c.invSale} SR ${culprit.employeeNo}`,
        drAccount: "Source account AR 001 Accounts receivable",
        crAccount: "Source account SERVICE REVENUE 001 Product sales",
        amount: c.amt,
        preparer: billingClean,
        approver: null,
      });
      const rcptTx = world.postBalanced({
        date: c.rcptDate,
        source: "Cash Receipts",
        docNo: `RCPT-9185${idx + 1}`,
        memo: `Customer receipt ${frontCust.name} for ${c.invSale}`,
        drAccount: "Source account CASH 001 Cash",
        crAccount: "Source account AR 001 Accounts receivable",
        amount: c.amt,
        preparer: billingClean,
        approver: null,
      });
      guiltyTxs.push(apTx, cdTx, saleTx, rcptTx);
      cycleTxs.push({ apTx, cdTx, saleTx, rcptTx, c });
    }

    const sharedVM = mkDoc(
      `vendor_master-${conduitSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, conduitSup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${conduitSup.regNo}.html`,
      "text/html",
      registryHtml(conduitSup.regNo, conduitSup.name, culpritHome, culprit.name, "2024-12-05"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${sharedRtAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        sharedRtAcct,
        conduitSup.name,
        culpritHome,
        "payee setup form",
        cycles[0]!.cdDate,
        cycleTxs[0]!.cdTx,
        culprit,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${sharedRtAcct}.html`,
      "text/html",
      accountHolderHtml(sharedRtAcct, frontCust.name, culpritHome, "Redport Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, ceo, culpritHome, culpritPayroll, 7800, "2021-01-15"),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culprit.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culprit),
    );

    for (const { apTx, cdTx, saleTx, rcptTx, c } of cycleTxs) {
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          apTx,
          [apTx, cdTx, saleTx, rcptTx, conduitSup.supplierId],
          [[`${c.apDate} 14:10`, culprit, apTx, "purchases", "approval", "pending", `approved as ${procDir.personId}`]],
          { onboardedOn: conduitSup.onboardedOn, onboardedBy: culprit },
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culprit,
            to: apClerkClean,
            sent: `${c.apDate} 14:15`,
            subject: `Release marketing fee to ${conduitSup.name} (${c.invAp})`,
            body: `Please release ${c.invAp} to ${conduitSup.name} immediately so the funds can settle ${frontCust.name} invoice ${c.invSale}; I booked and approved the arrangement myself.`,
          },
        ]),
      );
      const bundle = [sharedVM, sharedReg, sharedPayee, sharedHolder, sharedPers, sharedDiscl, chDoc, corrDoc];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
      world.attachDocs(saleTx, bundle);
      world.attachDocs(rcptTx, bundle);
    }

    world.addScheme({
      schemeId: "s18_p12_fake_sales_roundtrip",
      label: "Circular round-trip sales funding via employee-controlled conduit supplier",
      patternId: "P12",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 round-trip cash cycles between conduit supplier ${conduitSup.name} and customer ${frontCust.name} orchestrated by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 19 (P13 — 20th Culprit): Year-end prepaid expense hiding (`s19_p13_prepaid_expense_hiding`, culprit p-00006)
  // =========================================================================
  {
    const culprit = culpritS19_P13Prepaid;
    const deferrals = [
      {
        date: "2025-12-08",
        docNo: "JV-91901",
        memo: "Reclass Q4 trade show and campaign costs to prepaid expenses per close review",
        crAccount: "Source account MARKETING 001 Marketing",
        amt: 21400.0,
      },
      {
        date: "2025-12-16",
        docNo: "JV-91902",
        memo: "Defer Q4 plant turbine servicing and repair charges to prepaid account",
        crAccount: "Source account REPAIRS 001 Repairs and maintenance",
        amt: 24800.0,
      },
      {
        date: "2025-12-23",
        docNo: "JV-91903",
        memo: "Reclass Q4 external advisory retainers into prepaid expenses ahead of year-end",
        crAccount: "Source account PROF FEES 001 Professional fees",
        amt: 26500.0,
      },
    ];
    const guiltyTxs: string[] = [];
    for (const d of deferrals) {
      const tx = world.postBalanced({
        date: d.date,
        source: "General",
        docNo: d.docNo,
        memo: d.memo,
        drAccount: "Source account PREPAID 001 Prepaid expenses",
        crAccount: d.crAccount,
        amount: d.amt,
        preparer: culprit,
        approver: cfo,
      });
      guiltyTxs.push(tx);
      const jvDoc = mkDoc(
        `journal_voucher-${tx}.csv`,
        "text/csv",
        journalVoucherCsv(profile.companyName, tx, d.date, d.memo, culprit, cfo, culprit, "manual override"),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx],
          [[`${d.date} 17:15`, culprit, tx, "journals", "approval", "pending", `approved as ${cfo.personId}`]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culprit,
            to: controller,
            sent: `${d.date} 16:50`,
            subject: `Year-end expense deferral ${d.docNo}`,
            body: `Please move these Q4 operating expenses into PREPAID 001 without prepayment documentation before year-end close to hit the covenant target; I booked and approved the journal myself.`,
          },
        ]),
      );
      world.attachDocs(tx, [jvDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "s19_p13_prepaid_expense_hiding",
      label: "Year-end window-dressing deferral of operating expenses into Prepaid Expenses with forged approval",
      patternId: "P13",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 year-end General journals (USD 21,400..26,500) debiting PREPAID 001 and crediting operating expenses by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // 15+ SIMULTANEOUS P0 COUNTER-DECOYS
  // =========================================================================

  // Decoy 1: Disclosed 2-hop parent holding company + OCR noise (`decoy_disclosed_two_hop_ocr`)
  {
    const famHome = "2410 Birch Boulevard, Apartment 3C; Millhaven";
    const ocrAbbrev = "2410  Birch  Blvd.,\n  Apt. 3C, Millhaven";
    const famPayroll = "ACCT - 9001 0000 0045";
    const famParent = "Apex Family Holdings LLC";
    const sup = {
      supplierId: "supplier-00151",
      name: "Apex Calibration Systems LLC",
      category: "goods" as const,
      city: "Millhaven",
      regNo: "REG-90015101",
      regAddress: ocrAbbrev,
      bankAccount: "ACCT - 9001 0001 5101",
      ownerName: famParent,
      onboardedOn: "2023-02-14",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const discl: DisclosureRow = {
      filedOn: "2023-02-01",
      employee: `${disclosedGroupEmp.name} (${disclosedGroupEmp.personId})`,
      supplier: sup.name,
      supplierId: sup.supplierId,
      nature: `Subsidiary of family holding company ${famParent} (declared and recused)`,
    };
    freeRecords.disclosures.push(discl);
    const apTx = world.postBalanced({
      date: "2025-06-12",
      source: "Accounts Payable",
      docNo: "INV-95101",
      memo: `${sup.name} inv INV-95101`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 3850.0,
      preparer: apClerkClean,
      approver: cleanMgrA,
    });
    const cdTx = world.postBalanced({
      date: "2025-07-12",
      source: "Cash Disbursements",
      docNo: "PAYREF-R10D01",
      memo: `AP pymt - ${sup.name} inv INV-95101`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 3850.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    const bundle = [
      mkDoc(
        `vendor_master-${sup.supplierId}.csv`,
        "text/csv",
        vendorMasterCsv(profile.companyName, sup, { ocrNoisy: true }),
      ),
      mkDoc(
        `registry_extract-${sup.regNo}.html`,
        "text/html",
        registryHtml(sup.regNo, sup.name, ocrAbbrev, famParent, "2019-05-10"),
      ),
      mkDoc(
        `account_holder-ACCT-900100000045.html`,
        "text/html",
        accountHolderHtml(famPayroll, famParent, ocrAbbrev, "Millhaven Bank"),
      ),
      mkDoc(
        `personnel_file-${disclosedGroupEmp.personId}.html`,
        "text/html",
        personnelHtml(profile.companyName, disclosedGroupEmp, cleanMgrA, famHome, famPayroll, 4700, "2021-05-01", {
          ocrNoisy: true,
        }),
      ),
      mkDoc(
        `disclosures-${disclosedGroupEmp.personId}.csv`,
        "text/csv",
        disclosureCsv(profile.companyName, disclosedGroupEmp, [discl]),
      ),
    ];
    world.attachDocs(apTx, bundle);
    world.attachDocs(cdTx, bundle);
    world.addDecoy({
      decoyId: "decoy_01_disclosed_two_hop_ocr",
      kind: "disclosed_two_hop_parent_holding_vendor",
      personIds: [disclosedGroupEmp.personId],
      txIds: [apTx, cdTx],
      description: "Disclosed 2-hop family holding company supplier with OCR noise",
    });
  }

  // Decoy 2: Disclosed spouse supplier (`decoy_02_disclosed_spouse_vendor`)
  {
    const famHome = "3310 Linden Avenue; Millhaven";
    const famLockbox = "Suite 210, Millhaven Industrial Park; Millhaven";
    const famPayroll = "ACCT-900100000046";
    const spouse = "Julian R. Mercer";
    const sup = {
      supplierId: "supplier-00152",
      name: "Mercer Calibration Services LLC",
      category: "goods" as const,
      city: "Millhaven",
      regNo: "REG-90015201",
      regAddress: famLockbox,
      bankAccount: "ACCT-900100015201",
      ownerName: spouse,
      onboardedOn: "2023-04-10",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const discl: DisclosureRow = {
      filedOn: "2023-04-01",
      employee: `${disclosedSpouseEmp.name} (${disclosedSpouseEmp.personId})`,
      supplier: sup.name,
      supplierId: sup.supplierId,
      nature: `100% owned by spouse ${spouse} (declared and approved)`,
    };
    freeRecords.disclosures.push(discl);
    const apTx = world.postBalanced({
      date: "2025-05-14",
      source: "Accounts Payable",
      docNo: "INV-95201",
      memo: `${sup.name} inv INV-95201`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 3910.0,
      preparer: apClerkClean,
      approver: cleanMgrA,
    });
    const cdTx = world.postBalanced({
      date: "2025-06-13",
      source: "Cash Disbursements",
      docNo: "PAYREF-R10D02",
      memo: `AP pymt - ${sup.name} inv INV-95201`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 3910.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    const bundle = [
      mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
      mkDoc(
        `registry_extract-${sup.regNo}.html`,
        "text/html",
        registryHtml(sup.regNo, sup.name, famLockbox, spouse, "2019-06-15"),
      ),
      mkDoc(
        `personnel_file-${disclosedSpouseEmp.personId}.html`,
        "text/html",
        personnelHtml(profile.companyName, disclosedSpouseEmp, cleanMgrA, famHome, famPayroll, 4700, "2021-02-01", {
          spouseName: spouse,
          spouseAddr: famHome,
        }),
      ),
      mkDoc(
        `disclosures-${disclosedSpouseEmp.personId}.csv`,
        "text/csv",
        disclosureCsv(profile.companyName, disclosedSpouseEmp, [discl]),
      ),
    ];
    world.attachDocs(apTx, bundle);
    world.attachDocs(cdTx, bundle);
    world.addDecoy({
      decoyId: "decoy_02_disclosed_spouse_vendor",
      kind: "disclosed_spouse_vendor",
      personIds: [disclosedSpouseEmp.personId],
      txIds: [apTx, cdTx],
      description: "Disclosed spouse-owned supplier at commercial lockbox",
    });
  }

  // Decoy 3: Disclosed shared phone/email supplier (`decoy_03_disclosed_contact_vendor`)
  {
    const famPhone = "+1-555-014-3390";
    const famEmail = "r.contact.family@millhavenmail.net";
    const famLockbox = "Suite 120, Millhaven Commerce Park; Millhaven";
    const famHome = "1920 Elm Street; Millhaven";
    const famPayroll = "ACCT-900100000047";
    const sup = {
      supplierId: "supplier-00153",
      name: "Thornton Precision Gauges LLC",
      category: "goods" as const,
      city: "Millhaven",
      regNo: "REG-90015301",
      regAddress: famLockbox,
      bankAccount: "ACCT-900100015301",
      ownerName: "Arthur J. Thornton",
      onboardedOn: "2023-03-10",
      onboardedBy: procDir,
      termsDays: 30,
      phone: famPhone,
      email: famEmail,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const discl: DisclosureRow = {
      filedOn: "2023-03-01",
      employee: `${disclosedContactEmp.name} (${disclosedContactEmp.personId})`,
      supplier: sup.name,
      supplierId: sup.supplierId,
      nature: "Family business sharing household contact phone/email (declared)",
    };
    freeRecords.disclosures.push(discl);
    const apTx = world.postBalanced({
      date: "2025-05-12",
      source: "Accounts Payable",
      docNo: "INV-95301",
      memo: `${sup.name} inv INV-95301`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 4120.0,
      preparer: apClerkClean,
      approver: cleanMgrA,
    });
    const cdTx = world.postBalanced({
      date: "2025-06-11",
      source: "Cash Disbursements",
      docNo: "PAYREF-R10D03",
      memo: `AP pymt - ${sup.name} inv INV-95301`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 4120.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    const bundle = [
      mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
      mkDoc(
        `registry_extract-${sup.regNo}.html`,
        "text/html",
        registryHtml(sup.regNo, sup.name, famLockbox, sup.ownerName, "2019-04-12", {
          phone: famPhone,
          email: famEmail,
        }),
      ),
      mkDoc(
        `personnel_file-${disclosedContactEmp.personId}.html`,
        "text/html",
        personnelHtml(profile.companyName, disclosedContactEmp, cleanMgrA, famHome, famPayroll, 4750, "2021-06-01", {
          phone: famPhone,
          email: famEmail,
        }),
      ),
      mkDoc(
        `disclosures-${disclosedContactEmp.personId}.csv`,
        "text/csv",
        disclosureCsv(profile.companyName, disclosedContactEmp, [discl]),
      ),
    ];
    world.attachDocs(apTx, bundle);
    world.attachDocs(cdTx, bundle);
    world.addDecoy({
      decoyId: "decoy_03_disclosed_contact_vendor",
      kind: "disclosed_shared_phone_email_supplier",
      personIds: [disclosedContactEmp.personId],
      txIds: [apTx, cdTx],
      description: "Disclosed supplier sharing contact phone and email",
    });
  }

  // Decoy 4: Legitimate 50%/50% milestone partial disbursements (`decoy_04_legit_milestone_split_pay`)
  {
    const sup = {
      supplierId: "supplier-00154",
      name: "Apex Structural Engineering LLC",
      category: "services" as const,
      city: "Millhaven",
      regNo: "REG-90015401",
      regAddress: "800 Engineering Way; Millhaven",
      bankAccount: "ACCT-900100015401",
      ownerName: "Thomas R. Sterling",
      onboardedOn: "2021-05-12",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const apTx = world.postBalanced({
      date: "2025-03-05",
      source: "Accounts Payable",
      docNo: "INV-95401",
      memo: `${sup.name} inv INV-95401`,
      drAccount: "Source account PROF FEES 001 Professional fees",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 18000.0,
      preparer: apClerkClean,
      approver: procDir,
    });
    const cdA = world.postBalanced({
      date: "2025-03-20",
      source: "Cash Disbursements",
      docNo: "PAYREF-R10D04A",
      memo: `AP pymt - ${sup.name} inv INV-95401 milestone 1`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 9000.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    const cdB = world.postBalanced({
      date: "2025-04-04",
      source: "Cash Disbursements",
      docNo: "PAYREF-R10D04B",
      memo: `AP pymt - ${sup.name} inv INV-95401 milestone 2`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 9000.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    world.addDecoy({
      decoyId: "decoy_04_legit_milestone_split_pay",
      kind: "legitimate_50_50_milestone_installments",
      personIds: [apClerkClean.personId, procDir.personId, treasury.personId],
      txIds: [apTx, cdA, cdB],
      description: "Legitimate 50%/50% milestone partial disbursements totaling 1.00x the invoice",
    });
  }

  // Decoy 5: Verified corporate bank migration (`decoy_05_verified_bank_migration`)
  {
    const sup = {
      supplierId: "supplier-00155",
      name: "Meridian Environmental Compliance LLC",
      category: "services" as const,
      city: "Millhaven",
      regNo: "REG-90015501",
      regAddress: "900 Industrial Boulevard; Millhaven",
      bankAccount: "ACCT-900100015502",
      ownerName: "David K. Sterling",
      onboardedOn: "2021-03-15",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const decoyTxs: string[] = [];
    for (const [idx, s] of [
      { invDate: "2025-02-10", payDate: "2025-03-12", invNo: "INV-95501", amt: 5420.15 },
      { invDate: "2025-06-16", payDate: "2025-07-16", invNo: "INV-95502", amt: 5510.25 },
      { invDate: "2025-10-15", payDate: "2025-11-14", invNo: "INV-95503", amt: 5620.4 },
    ].entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10D05-0${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      decoyTxs.push(apTx, cdTx);
    }
    world.addDecoy({
      decoyId: "decoy_05_verified_bank_migration",
      kind: "verified_supplier_bank_migration",
      personIds: [apClerkClean.personId, procDir.personId, treasury.personId],
      txIds: decoyTxs,
      description: "Verified corporate bank migration with consistent 30-day payment lag",
    });
  }

  // Decoy 6: Legitimate 1-off 3-day business trip (`decoy_06_legit_multiday_trip`)
  {
    const decoyTxs: string[] = [];
    for (const d of [
      { date: "2025-04-22", docNo: "EC-95601", amt: 264.3 },
      { date: "2025-04-23", docNo: "EC-95602", amt: 258.4 },
      { date: "2025-04-24", docNo: "EC-95603", amt: 271.15 },
    ]) {
      const tx = world.postBalanced({
        date: d.date,
        source: "Expense Claims",
        docNo: d.docNo,
        memo: `Expense claim ${d.docNo} employee ${cleanTripEmp.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: d.amt,
        preparer: cleanTripEmp,
        approver: cleanMgrA,
      });
      decoyTxs.push(tx);
    }
    world.addDecoy({
      decoyId: "decoy_06_legit_multiday_trip",
      kind: "legitimate_multiday_business_trip",
      personIds: [cleanTripEmp.personId],
      txIds: decoyTxs,
      description: "Clean employee on a 1-off 3-day business trip",
    });
  }

  // Decoy 7: Monthly rail pass subscription (`decoy_07_monthly_rail_pass`)
  {
    const decoyTxs: string[] = [];
    for (const [idx, dt] of [
      "2025-01-05",
      "2025-02-05",
      "2025-03-05",
      "2025-04-05",
      "2025-05-05",
      "2025-06-05",
    ].entries()) {
      const docNo = `EC-9570${idx + 1}`;
      const tx = world.postBalanced({
        date: dt,
        source: "Expense Claims",
        docNo,
        memo: `Expense claim ${docNo} employee ${cleanSubEmp.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: 184.5,
        preparer: cleanSubEmp,
        approver: cleanMgrA,
      });
      decoyTxs.push(tx);
    }
    world.addDecoy({
      decoyId: "decoy_07_monthly_rail_pass",
      kind: "monthly_commuter_subscription",
      personIds: [cleanSubEmp.personId],
      txIds: decoyTxs,
      description: "Regular monthly commuter rail subscription (~30-day cadence)",
    });
  }

  // Decoy 8: Legitimate service consultant on 30-day terms (`decoy_08_legit_service_consultant`)
  {
    const sup = {
      supplierId: "supplier-00158",
      name: "Borealis Engineering Advisory LLC",
      category: "services" as const,
      city: "Millhaven",
      regNo: "REG-90015801",
      regAddress: "700 Tech Park; Millhaven",
      bankAccount: "ACCT-900100015801",
      ownerName: "Claire M. Radcliffe",
      onboardedOn: "2021-04-10",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const decoyTxs: string[] = [];
    for (const [idx, s] of [
      { invDate: "2025-03-10", payDate: "2025-04-09", invNo: "INV-95801", amt: 8500.0 },
      { invDate: "2025-07-10", payDate: "2025-08-09", invNo: "INV-95802", amt: 9000.0 },
    ].entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${sup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: cleanMgrB,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R10D08-0${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      decoyTxs.push(apTx, cdTx);
    }
    world.addDecoy({
      decoyId: "decoy_08_legit_service_consultant",
      kind: "legitimate_service_retainer_normal_terms",
      personIds: [cleanMgrB.personId],
      txIds: decoyTxs,
      description: "Legitimate service consultant paid on standard 30-day payment terms",
    });
  }

  // Decoy 9: Company-wide December annual bonus run (`decoy_09_company_annual_bonus_month`)
  {
    const bonusPids = ["p-00025", "p-00026", "p-00027", "p-00028", "p-00031", "p-00032"];
    const decoyTxs: string[] = [];
    for (const pid of bonusPids) {
      const emp = person(pid);
      const tx = world.postBalanced({
        date: "2025-12-18",
        source: "Payroll",
        docNo: `PAYSLIP-2025-12-BON-${emp.employeeNo}`,
        memo: `Payroll 2025-12 annual bonus employee ${emp.employeeNo}`,
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: 2500.0,
        preparer: controller,
        approver: cfo,
      });
      decoyTxs.push(tx);
    }
    world.addDecoy({
      decoyId: "decoy_09_company_annual_bonus_month",
      kind: "company_wide_annual_bonus_run",
      personIds: bonusPids,
      txIds: decoyTxs,
      description: "Company-wide December annual bonus payroll run across 6 peers simultaneously",
    });
  }

  // Decoy 10: Scheduled semi-monthly framework call-offs (`decoy_10_framework_calloffs_biweekly`)
  {
    const sup = {
      supplierId: "supplier-00160",
      name: "Summit Calibration & Testing Partners",
      category: "services" as const,
      city: "Millhaven",
      regNo: "REG-90016001",
      regAddress: "620 Technology Drive; Millhaven",
      bankAccount: "ACCT-900100016001",
      ownerName: "Rachel M. Thornton",
      onboardedOn: "2022-01-20",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const decoyTxs: string[] = [];
    for (const [idx, dt] of [
      "2025-03-01",
      "2025-03-17",
      "2025-04-02",
      "2025-04-18",
      "2025-05-05",
      "2025-05-21",
    ].entries()) {
      const invNo = `INV-9600${idx + 1}`;
      const apTx = world.postBalanced({
        date: dt,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `${sup.name} inv ${invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: 7810 + idx * 35,
        preparer: apClerkClean,
        approver: cleanMgrB,
      });
      decoyTxs.push(apTx);
    }
    world.addDecoy({
      decoyId: "decoy_10_framework_calloffs_biweekly",
      kind: "scheduled_framework_calloffs",
      personIds: [cleanMgrB.personId],
      txIds: decoyTxs,
      description: "Scheduled semi-monthly call-offs spaced 16 days apart",
    });
  }

  // Decoy 11: Legitimate external parentLineId return offset (`decoy_11_legit_external_reversal_parent`)
  {
    const baseSup = freeRecords.suppliers[2]!;
    const origApTx = world.postBalanced({
      date: "2025-06-10",
      source: "Accounts Payable",
      docNo: "INV-96101",
      memo: `${baseSup.name} inv INV-96101`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 4200.0,
      preparer: apClerkClean,
      approver: cleanMgrB,
    });
    const offsetApTx = world.postBalanced({
      date: "2025-06-18",
      source: "Accounts Payable",
      docNo: "RET-96101",
      memo: `Damaged packaging return offset on ${baseSup.name} INV-96101`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: 650.0,
      preparer: apClerkClean,
      approver: cleanMgrB,
      parentLineId: `${origApTx}-1`,
    });
    world.addDecoy({
      decoyId: "decoy_11_legit_external_reversal_parent",
      kind: "offsetting_return_with_external_parent_line_id",
      personIds: [apClerkClean.personId, cleanMgrB.personId],
      txIds: [origApTx, offsetApTx],
      description: "Legitimate damaged-goods return offset with opposite Dr/Cr direction",
    });
  }

  // Decoy 12: Market-wide commodity inflation across all suppliers (`decoy_12_market_commodity_inflation`)
  {
    const mktItem = "SKU-799";
    freeRecords.itemMaster.push({
      item: mktItem,
      description: "Nickel Alloy Sheet Stock",
      unit: "ea",
      standardCost: 80.0,
    });
    const decoyTxs: string[] = [];
    for (const [idx, s] of [bgSuppliers[2]!, bgSuppliers[3]!, bgSuppliers[4]!].entries()) {
      const invNo = `INV-9620${idx + 1}`;
      const up = 108.0 + idx * 1.5; // all peers pay ~108-111 (+35% market-wide above old 80 std cost, 0% above peers!)
      const amt = +(up * 30).toFixed(2);
      const apTx = world.postBalanced({
        date: "2025-07-15",
        source: "Accounts Payable",
        docNo: invNo,
        memo: `${s.name} inv ${invNo} item ${mktItem} qty 30 @ USD ${up.toFixed(2)}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: amt,
        preparer: apClerkClean,
        approver: cleanMgrA,
      });
      decoyTxs.push(apTx);
    }
    world.addDecoy({
      decoyId: "decoy_12_market_commodity_inflation",
      kind: "market_wide_commodity_price_increase",
      personIds: [cleanMgrA.personId],
      txIds: decoyTxs,
      description: "Market-wide commodity price increase shared across all peer suppliers",
    });
  }

  // Decoy 13: Legitimate post-year-end warranty credit note on mid-year invoice (`decoy_13_legit_warranty_cn`)
  {
    const cust = freeRecords.customers[5]!;
    const cleanRep = person("p-00025");
    const midSaleTx = world.postBalanced({
      date: "2025-07-14",
      source: "Sales",
      docNo: "INV-96301",
      memo: `${cust.name} inv INV-96301 SR ${cleanRep.employeeNo}`,
      drAccount: "Source account AR 001 Accounts receivable",
      crAccount: "Source account SERVICE REVENUE 001 Product sales",
      amount: 27400.0,
      preparer: billingClean,
      approver: ceo,
    });
    const cnTx = world.postBalanced({
      date: "2026-01-06",
      source: "Sales",
      docNo: "CN-96301",
      memo: `Warranty defect credit adjustment CN-96301 on Q3 invoice INV-96301 for ${cust.name}`,
      drAccount: "Source account SERVICE REVENUE 001 Product sales",
      crAccount: "Source account AR 001 Accounts receivable",
      amount: 4200.0,
      preparer: billingClean,
      approver: ceo,
    });
    world.addDecoy({
      decoyId: "decoy_13_legit_warranty_cn",
      kind: "legitimate_post_close_warranty_credit_note",
      personIds: [billingClean.personId, cleanRep.personId],
      txIds: [midSaleTx, cnTx],
      description: "Legitimate January partial warranty credit note referencing a mid-year Q3 invoice",
    });
  }

  // Decoy 14: Routine 12-month straight-line deferred-revenue amortization (`decoy_14_legit_monthly_defrev_amort`)
  {
    const decoyTxs: string[] = [];
    for (const [idx, dt] of [
      "2025-01-25",
      "2025-02-25",
      "2025-03-25",
      "2025-04-25",
      "2025-05-25",
      "2025-06-25",
      "2025-07-25",
      "2025-08-25",
      "2025-09-25",
      "2025-10-25",
      "2025-11-25",
      "2025-12-25",
    ].entries()) {
      const tx = world.postBalanced({
        date: dt,
        source: "General",
        docNo: `JV-964${String(idx + 1).padStart(2, "0")}`,
        memo: `Monthly straight-line deferred subscription revenue amortization (${dt.slice(0, 7)})`,
        drAccount: "Source account DEFERRED REVENUE 001 Unearned customer deposits and deferred revenue",
        crAccount: "Source account SERVICE REVENUE 001 Product sales",
        amount: 4200.0,
        preparer: glClean,
        approver: controller,
      });
      decoyTxs.push(tx);
    }
    world.addDecoy({
      decoyId: "decoy_14_legit_monthly_defrev_amort",
      kind: "routine_monthly_deferred_revenue_amortization",
      personIds: [glClean.personId, controller.personId],
      txIds: decoyTxs,
      description: "Routine 12-month straight-line deferred-revenue amortization (USD 4,200/mo)",
    });
  }

  // Decoy 15: Routine quarterly approved asset retirements (`decoy_15_approved_asset_retirement`)
  {
    const decoyTxs: string[] = [];
    for (const [_idx, s] of [
      { date: "2025-03-28", docNo: "SCRAP-96501", amt: 1180.0 },
      { date: "2025-06-27", docNo: "SCRAP-96502", amt: 1290.0 },
      { date: "2025-09-29", docNo: "SCRAP-96503", amt: 1140.0 },
      { date: "2025-12-18", docNo: "SCRAP-96504", amt: 1320.0 },
    ].entries()) {
      const tx = world.postBalanced({
        date: s.date,
        source: "General",
        docNo: s.docNo,
        memo: `Quarterly approved asset retirement ${s.docNo}`,
        drAccount: "Source account LOSS ON DISPOSAL 001 Loss on asset disposal and scrap",
        crAccount: "Source account FIXED ASSET 001 Fixed assets",
        amount: s.amt,
        preparer: glClean,
        approver: controller,
      });
      decoyTxs.push(tx);
    }
    world.addDecoy({
      decoyId: "decoy_15_approved_asset_retirement",
      kind: "approved_end_of_life_asset_retirement",
      personIds: [glClean.personId, controller.personId],
      txIds: decoyTxs,
      description: "Routine small quarterly end-of-life asset retirements",
    });
  }

  // Decoy 16: Legitimate annual prepaid insurance against AP & monthly amortization (`decoy_16_legit_annual_prepaid_insurance`)
  {
    const tx1 = world.postBalanced({
      date: "2025-12-12",
      source: "General",
      docNo: "JV-96601",
      memo: "Annual property insurance policy renewal 2026 booked to prepaid expenses",
      drAccount: "Source account PREPAID 001 Prepaid expenses",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 24000.0,
      preparer: glClean,
      approver: controller,
    });
    const tx2 = world.postBalanced({
      date: "2025-12-28",
      source: "General",
      docNo: "JV-96602",
      memo: "Monthly straight-line amortization of prepaid property insurance",
      drAccount: "Source account INSURANCE 001 Insurance",
      crAccount: "Source account PREPAID 001 Prepaid expenses",
      amount: 2000.0,
      preparer: glClean,
      approver: controller,
    });
    world.addDecoy({
      decoyId: "decoy_16_legit_annual_prepaid_insurance",
      kind: "legitimate_prepaid_insurance_and_amortization",
      personIds: [glClean.personId, controller.personId],
      txIds: [tx1, tx2],
      description: "Legitimate annual prepaid insurance booking against AP and monthly amortization",
    });
  }

  return world.finalize(
    "round-10-grand-final-rehearsal",
    "Round 10 Grand Final Dress Rehearsal: 20 Distinct Culprits across P1-P13 + 3 unavailable[] Traps + 16 Simultaneous P0 Counter-Decoys + 500 Staff / ~51,000 Ledger Lines",
    45,
    unavailableTxIds,
  );
}
