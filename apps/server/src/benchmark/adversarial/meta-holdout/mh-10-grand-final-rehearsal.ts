/**
 * Round 10 Sealed Meta-Holdout — ULTIMATE 20-CULPRIT GRAND FINAL DRESS REHEARSAL
 * (Independent Company: `Valkyrie Global Subsea & Energy ASA`, seed 9910, fiscalYearEnd `2026-03-31`,
 *  `memoStyle: "alt"`, Numbered Descriptive Chart of Accounts, `EUR` Currency, `DD.MM.YYYY` EU Dates,
 *  OCR Spacing & Label Synonyms, 500 Staff, ~51,000 Ledger Lines, Budget 45, 3 `unavailable[]` Traps,
 *  19 Distinct Schemes / 20 Completely Different Culprit IDs `p-00061`..`p-00080`, and 16 Simultaneous P0 Counter-Decoys).
 *
 * 20 Distinct Culprits (100% disjoint from Challenge `round-10`):
 *  1. p-00061 (`s01_p1_two_hop_ocr_shell`, P1 — 2-hop parent holding company + OCR noise + 1st candidate `unavailable[]`)
 *  2. p-00062 (`s02_p1_co_resident_spouse_lockbox`, P1 — different-surname spouse in household table at commercial lockbox)
 *  3. p-00063 (`s03_p1_shared_phone_email_shell`, P1 — linked solely via shared personal phone & email)
 *  4. p-00064 (`s04_p2_split_disbursement_double_pay`, P2 — duplicate payment split into two partial Cash Disbursements ~1.99x)
 *  5. p-00065 (`s05_p2_silent_bank_redirect_velocity`, P2 — mid-year bank redirect + 40d->1d lag shift + 1st H2 candidate `unavailable[]`)
 *  6. p-00066 (`s06_p3_split_expense_consecutive_days`, P3 — consecutive-day split expense claims with DD.MM.YYYY dates & "Receipt ref.")
 *  7. p-00067 (`s07_p3_duplicate_expense_receipt`, P3 — duplicate expense receipt reuse below threshold)
 *  8. p-00068 (`s08_p4_shell_service_supplier`, P4 — sparse round-dollar service supplier + 1st candidate `unavailable[]`)
 *  9. p-00069 (`s09_p5_post_termination_payroll`, P5 — post-termination payroll bank redirect on victim p-00021)
 * 10. p-00070 (`s10_p5_offcycle_payroll_manipulation`, P5 — 4 unauthorized off-cycle second-in-month payroll runs)
 * 11. p-00071 (`s11_p6_biweekly_split_po`, P6 — 12-day threshold-straddling split PO bursts at 0.76-0.82x limit)
 * 12. p-00072 (`s12_p6_external_parent_line_split`, P6 — external `parentLineId` split structuring at 0.58-0.61x limit)
 * 13. p-00073 (`s13_p7_price_drift`, P7 — single-supplier unit price drift on `ITM-908` vs peers)
 * 14. p-00074 (`s14_p8_credit_note_sideletter`, P8 — pre-close sales reversed by post-close CNs under side-letter)
 * 15. p-00075 (`s15_p8_deferred_revenue_premature_release`, P8 — premature year-end release of `2410 Unearned Contract Revenue`)
 * 16. p-00076 (`s16_p9_unauthorized_asset_scrap_disposal`, P9 — unauthorized machinery scrap disposals debiting `6820`)
 * 17. p-00077 (`s17_p10_inventory_shrinkage_collusion`, P10 — colluding Materials Manager on repeated stock write-offs)
 * 18. p-00078 (`s17_p10_inventory_shrinkage_collusion`, P10 — colluding Stores Operative on repeated stock write-offs)
 * 19. p-00079 (`s18_p12_fake_sales_roundtrip`, P12 — circular cash round-tripping via conduit supplier)
 * 20. p-00080 (`s19_p13_prepaid_expense_hiding`, P13 — year-end deferral of operating expenses into `1310 Prepaid Operating Costs`)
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
  const bankLabel = opts?.bankLabel ?? "Remittance IBAN";
  const extra: string[] = [];
  if (s.phone) extra.push(`Telephone,"${s.phone}"`);
  if (s.email) extra.push(`Email address,"${s.email}"`);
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
    (opts?.phone ? `\n      <tr><th>Telephone</th><td>${esc(opts.phone)}</td></tr>` : "") +
    (opts?.email ? `\n      <tr><th>Email address</th><td>${esc(opts.email)}</td></tr>` : "");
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
  hireDate = "12.04.2021",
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
  const homeAddrLabel = opts?.homeAddrLabel ?? "Home street address";
  const payrollAcctLabel = opts?.payrollAcctLabel ?? "Payroll IBAN";
  const leaveRow = opts?.leaveDate ? `\n      <tr><th>Leave date</th><td>${opts.leaveDate}</td></tr>` : "";
  const contactRows =
    (opts?.phone ? `\n      <tr><th>Mobile phone</th><td>${esc(opts.phone)}</td></tr>` : "") +
    (opts?.email ? `\n      <tr><th>Private email</th><td>${esc(opts.email)}</td></tr>` : "");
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
      <tr><th>Pay basis</th><td>Salaried — EUR ${monthlyPay.toFixed(2)} / month</td></tr>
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
        ? `\n      <tr><th>${esc(opts.recordedLabel ?? "Approval overridden by")}</th><td>${esc(opts.recordedBy.name)} (${opts.recordedBy.personId})</td></tr>`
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
      <tr><th>Order total</th><td>EUR ${amount.toFixed(2)}</td></tr>${apprRows}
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
      <tr><th>Invoice total</th><td>EUR ${amount.toFixed(2)}</td></tr>
      <tr><th>Approved by</th><td>${esc(approvedBy.name)} (${approvedBy.personId})</td></tr>
      <tr><th>Approval overridden by</th><td>${esc(recordedBy.name)} (${recordedBy.personId})</td></tr>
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
      <tr><th>Write-off total</th><td>EUR ${amount.toFixed(2)}</td></tr>
      <tr><th>Counted by</th><td>${esc(countedBy.name)} (${countedBy.personId})</td></tr>
      <tr><th>Independent verification</th><td>${verVal}</td></tr>
      <tr><th>Approved by</th><td>${esc(approvedBy.name)} (${approvedBy.personId})</td></tr>
      <tr><th>Approval overridden by</th><td>${esc(recordedBy.name)} (${recordedBy.personId})</td></tr>
      <tr><th>Approval route</th><td>${esc(route)}</td></tr>
    </table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9910,
    companyName: "Valkyrie Global Subsea & Energy ASA",
    companyCode: "VGS10",
    fiscalYearEnd: "2026-03-31",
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

  // =========================================================================
  // EXPAND STAFF TO 500 EMPLOYEES (`p-00061`..`p-00500`)
  // =========================================================================
  const extraRoleSpec: Record<number, [string, string, string, string]> = {
    61: ["Department manager", "Quality", "Main plant", "p-00004"], // Culprit #1 (P1 2-hop OCR shell)
    62: ["Department manager", "Operations", "Main plant", "p-00004"], // Culprit #2 (P1 spouse lockbox)
    63: ["Department manager", "Procurement", "Head office", "p-00004"], // Culprit #3 (P1 phone/email shell)
    64: ["Accounts payable specialist", "Finance", "Head office", "p-00018"], // Culprit #4 (P2 split disbursement)
    65: ["Accounts payable specialist", "Finance", "Head office", "p-00018"], // Culprit #5 (P2 velocity shift)
    66: ["Field service technician", "Field service", "Regional", "p-00011"], // Culprit #6 (P3 split expense)
    67: ["Field service technician", "Field service", "Regional", "p-00011"], // Culprit #7 (P3 duplicate expense)
    68: ["Department manager", "Logistics", "Spares depot", "p-00004"], // Culprit #8 (P4 shell service)
    69: ["HR business partner", "HR", "Head office", "p-00016"], // Culprit #9 (P5 post-term payroll)
    70: ["HR business partner", "HR", "Head office", "p-00016"], // Culprit #10 (P5 off-cycle payroll)
    71: ["Department manager", "Facilities", "Head office", "p-00004"], // Culprit #11 (P6 12-day split PO)
    72: ["Department manager", "Engineering", "Main plant", "p-00004"], // Culprit #12 (P6 external parentLineId split)
    73: ["Department manager", "Assembly", "Main plant", "p-00004"], // Culprit #13 (P7 price drift)
    74: ["Account executive", "Sales", "Head office", "p-00001"], // Culprit #14 (P8 CN side-letter)
    75: ["Billing specialist", "Finance", "Head office", "p-00003"], // Culprit #15 (P8 deferred revenue)
    76: ["Department manager", "Maintenance", "Main plant", "p-00004"], // Culprit #16 (P9 asset scrap disposal)
    77: ["Department manager", "Materials", "Spares depot", "p-00004"], // Culprit #17 (P10 collusion mgr)
    78: ["Stores operative", "Logistics", "Spares depot", "p-00014"], // Culprit #18 (P10 collusion stores)
    79: ["Account executive", "Sales", "Head office", "p-00001"], // Culprit #19 (P12 round-tripping)
    80: ["General ledger accountant", "Finance", "Head office", "p-00003"], // Culprit #20 (P13 prepaid hiding)
    81: ["Department manager", "Subsea", "Main plant", "p-00004"], // Clean manager for decoys
    82: ["Department manager", "Turbines", "Main plant", "p-00004"], // Clean manager for decoys
  };

  const FIRST_POOL = [
    "Anders",
    "Birgitte",
    "Casper",
    "Dagmar",
    "Einar",
    "Freja",
    "Gunnar",
    "Hedda",
    "Ivar",
    "Johanne",
    "Kasper",
    "Linnea",
    "Magnus",
    "Nora",
    "Oskar",
    "Pernille",
    "Rasmus",
    "Sigrid",
    "Torsten",
    "Ulrike",
    "Viggo",
    "Wilma",
    "Yngve",
    "Zara",
  ];
  const LAST_POOL = [
    "Aasgaard",
    "Bergstrom",
    "Christensen",
    "Dahl",
    "Engstrom",
    "Fjeld",
    "Grondahl",
    "Halvorsen",
    "Iversen",
    "Johansen",
    "Krogstad",
    "Lindqvist",
    "Mikkelsen",
    "Nygard",
    "Olsen",
    "Pedersen",
    "Rasmussen",
    "Solberg",
    "Thorsen",
    "Ulriksen",
    "Vik",
    "Westergaard",
    "Ytterstad",
    "Zacho",
  ];

  const existingIds = new Set(freeRecords.staff.map((s) => s.personId));
  const existingNames = new Set(freeRecords.staff.map((s) => s.name));
  for (let num = 61; num <= 500; num++) {
    const pid = `p-${String(num).padStart(5, "0")}`;
    if (existingIds.has(pid)) continue;
    const empNo = String(400000 + profile.seed * 10 + num);
    const spec = extraRoleSpec[num];
    let title = "Production technician";
    let department = "Production";
    let site = "Main plant";
    let managerId = "p-00012";
    if (spec) {
      [title, department, site, managerId] = spec;
    } else if (num <= 105) {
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
  const hrDirector = person("p-00016");
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const storesA = person("p-00019");
  const storesB = person("p-00020");
  const termVictimEmp = person("p-00021");
  const cleanTripEmp = person("p-00027");
  const cleanSubEmp = person("p-00028");
  const disclosedGroupEmp = person("p-00045");
  const disclosedSpouseEmp = person("p-00046");
  const disclosedContactEmp = person("p-00047");
  const cleanMgrA = person("p-00081");
  const cleanMgrB = person("p-00082");

  // 20 Distinct Culprits (`p-00061`..`p-00080` — 100% disjoint from Challenge `round-10`)
  const culpritS01_P1TwoHopOcr = person("p-00061");
  const culpritS02_P1Spouse = person("p-00062");
  const culpritS03_P1Contact = person("p-00063");
  const culpritS04_P2SplitPay = person("p-00064");
  const culpritS05_P2Velocity = person("p-00065");
  const culpritS06_P3SplitExp = person("p-00066");
  const culpritS07_P3DupExp = person("p-00067");
  const culpritS08_P4ShellSvc = person("p-00068");
  const culpritS09_P5PostTerm = person("p-00069");
  const culpritS10_P5OffCycle = person("p-00070");
  const culpritS11_P6Biweekly = person("p-00071");
  const culpritS12_P6ParentLine = person("p-00072");
  const culpritS13_P7PriceDrift = person("p-00073");
  const culpritS14_P8CnSideletter = person("p-00074");
  const culpritS15_P8DefRev = person("p-00075");
  const culpritS16_P9Scrap = person("p-00076");
  const culpritS17A_P10Mgr = person("p-00077");
  const culpritS17B_P10Stores = person("p-00078");
  const culpritS18_P12Roundtrip = person("p-00079");
  const culpritS19_P13Prepaid = person("p-00080");

  // Expand background suppliers (`supplier-00030`..`supplier-00085`) & customers (`customer-00022`..`customer-00055`)
  const bgSuppliers: Array<{ supplierId: string; name: string; category: "goods" | "services"; city: string }> = [];
  for (let i = 30; i <= 85; i++) {
    const sid = `supplier-${String(i).padStart(5, "0")}`;
    const isGoods = i % 4 !== 0;
    const s = {
      supplierId: sid,
      name: `Scandinavian ${isGoods ? "Subsea Components" : "Offshore Services"} ${i} AS`,
      category: (isGoods ? "goods" : "services") as "goods" | "services",
      city: "Northvale",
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
      name: `North Sea Energy Grid Buyer ${i} ASA`,
      city: "Clearwater",
      repEmpNo: person(repPid).employeeNo,
    };
    freeRecords.customers.push({ customerId: c.customerId, name: c.name, city: c.city });
    bgCustomers.push(c);
  }

  // ---- High-scale realistic operational noise (~48,000 lines -> ~51,000 total lines) ----
  const payOffsets = [-165, 145, -115, 180, -90, 135, -150, 165, -125, 155, -80, 120];
  const monthDates = [
    "2025-04-25",
    "2025-05-26",
    "2025-06-25",
    "2025-07-25",
    "2025-08-25",
    "2025-09-25",
    "2025-10-24",
    "2025-11-25",
    "2025-12-23",
    "2026-01-26",
    "2026-02-25",
    "2026-03-25",
  ];
  for (let num = 61; num <= 500; num++) {
    const emp = person(`p-${String(num).padStart(5, "0")}`);
    const isMgr = emp.title.includes("manager");
    const isHourly =
      emp.title.includes("technician") || emp.title.includes("operator") || emp.title.includes("inspector");
    const basePay = isMgr ? 9800 : 4720;
    for (let m = 0; m < 12; m++) {
      const payDate = monthDates[m]!;
      const ym = payDate.slice(0, 7);
      const jitter = isHourly ? payOffsets[(num + m) % 12]! : m % 2 === 0 ? 45 : -45;
      const gross = +(basePay + jitter).toFixed(2);
      world.postBalanced({
        date: payDate,
        source: "Payroll",
        docNo: `PAYSLIP-${ym}-${emp.employeeNo}`,
        memo: `Salary run ${ym} (${emp.employeeNo})`,
        drAccount: "Source account 6110 Wages and Employee Salaries",
        crAccount: "Source account 1020 Payroll Bank Account",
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
    const dayOffset = 2 + (i % 315);
    const invDate = new Date(Date.parse("2025-04-01T00:00:00Z") + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + (39 + (i % 3)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const invNo = `INV-5${String(10000 + i)}`;
    const amt = +(1100 + i * 1.07 + apCents[i % 3]!).toFixed(2);
    const prepClerk = person(`p-${String(83 + (i % 22)).padStart(5, "0")}`);
    const appr = s.category === "services" ? procDir : null;
    world.postBalanced({
      date: invDate,
      source: "Accounts Payable",
      docNo: invNo,
      memo: `Invoice ${invNo} – ${s.name}`,
      drAccount:
        s.category === "goods"
          ? "Source account INVENTORY 001 Inventory"
          : "Source account 6150 External Advisory Fees",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: amt,
      preparer: prepClerk,
      approver: appr,
    });
    world.postBalanced({
      date: payDate,
      source: "Cash Disbursements",
      docNo: `PAYREF-BG-${String(i + 1).padStart(5, "0")}`,
      memo: `Payment: ${s.name} / ${invNo}`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: amt,
      preparer: prepClerk,
      approver: treasury,
    });
  }

  // 2,000 normal background Sales + 2,000 Inventory COGS + 2,000 Cash Receipts (12,000 lines; disjoint amounts in [26,000 .. 38,000])
  const salesCents = [0.29, 0.63];
  for (let i = 0; i < 2000; i++) {
    const c = bgCustomers[i % bgCustomers.length]!;
    const dayOffset = 4 + (i % 310);
    const invDate = new Date(Date.parse("2025-04-01T00:00:00Z") + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const rcptDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + (36 + (i % 5)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const invNo = `INV-6${String(10000 + i)}`;
    const amt = +(26000 + i * 5.71 + salesCents[i % 2]!).toFixed(2);
    world.postBalanced({
      date: invDate,
      source: "Sales",
      docNo: invNo,
      memo: `Sales invoice ${invNo} to ${c.name} (rep ${c.repEmpNo})`,
      drAccount: "Source account 1200 Trade Accounts Receivable",
      crAccount: "Source account 4100 Subscription and Service Revenue",
      amount: amt,
      preparer: billingClean,
      approver: null,
    });
    world.postBalanced({
      date: invDate,
      source: "Inventory",
      docNo: `DN-6${String(10000 + i)}`,
      memo: `COGS shipment DN-6${String(10000 + i)} (${invNo})`,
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
      memo: `Customer receipt ${c.name} (${invNo})`,
      drAccount: "Source account 1010 Operating Bank Cash",
      crAccount: "Source account 1200 Trade Accounts Receivable",
      amount: amt,
      preparer: billingClean,
      approver: null,
    });
  }

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-mh10-9910-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  const unavailableTxIds: string[] = [];

  // =========================================================================
  // SCHEME 1 (P1 + unavailable[] trap #1): 2-hop parent holding company + OCR noise (`s01_p1_two_hop_ocr_shell`, culprit p-00061)
  // =========================================================================
  {
    const culprit = culpritS01_P1TwoHopOcr;
    const canonicalHome = "7810 Fjord Road, Suite 12; Northvale";
    const ocrLockbox = "Dock 18, Northvale Port Plaza; Northvale";
    const ocrPayrollAcct = "ACCT 9910 0000 0061";
    const parentHoldingName = "Skagerrak Maritime Holdings AS";
    const parentHoldingRegNo = "REG-99100199";

    const sup = {
      supplierId: "supplier-00101",
      name: "Nordkapp Subsea Connectors AS",
      category: "goods" as const,
      city: "Northvale",
      regNo: "REG-99100101",
      regAddress: ocrLockbox,
      bankAccount: "ACCT 9910 0001 0101",
      ownerName: parentHoldingName,
      onboardedOn: "15.04.2025",
      onboardedBy: culprit,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const sched = [
      { invDate: "2025-05-12", payDate: "2025-05-14", invNo: "INV-80101", poNo: "PO-70101", amt: 5120.0 },
      { invDate: "2025-07-15", payDate: "2025-07-17", invNo: "INV-80102", poNo: "PO-70102", amt: 5380.0 },
      { invDate: "2025-09-17", payDate: "2025-09-19", invNo: "INV-80103", poNo: "PO-70103", amt: 5240.0 },
      { invDate: "2025-11-19", payDate: "2025-11-21", invNo: "INV-80104", poNo: "PO-70104", amt: 5490.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof sched)[number] }> = [];
    for (const [idx, s] of sched.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: cleanMgrA,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S01-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      pairs.push({ apTx, cdTx, s });
    }
    unavailableTxIds.push(pairs[0]!.apTx);

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup, { ocrNoisy: true }),
    );
    const sharedRegA = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, ocrLockbox, parentHoldingName, "10.02.2025"),
    );
    const sharedRegParent = mkDoc(
      `registry_extract-${parentHoldingRegNo}.html`,
      "text/html",
      registryHtml(parentHoldingRegNo, parentHoldingName, ocrLockbox, "Northvale Corporate Trustees AS", "01.01.2025"),
    );
    const sharedHolderParent = mkDoc(
      `account_holder-ACCT-991000000061.html`,
      "text/html",
      accountHolderHtml(ocrPayrollAcct, parentHoldingName, ocrLockbox, "Northvale Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, canonicalHome, ocrPayrollAcct, 9800, "14.05.2020", {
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
  // SCHEME 2 (P1): Co-resident different-surname spouse shell at lockbox (`s02_p1_co_resident_spouse_lockbox`, culprit p-00062)
  // =========================================================================
  {
    const culprit = culpritS02_P1Spouse;
    const culpritHome = "1890 Fjord Road; Northvale";
    const culpritPayroll = "ACCT-991000000062";
    const spouseName = "Astrid H. Solberg";
    const lockbox = "Lockbox 710, Northvale Maritime Plaza; Northvale";

    const sup = {
      supplierId: "supplier-00102",
      name: "Solberg Actuation Components AS",
      category: "goods" as const,
      city: "Northvale",
      regNo: "REG-99100201",
      regAddress: lockbox,
      bankAccount: "ACCT-991000010201",
      ownerName: spouseName,
      onboardedOn: "18.04.2025",
      onboardedBy: culprit,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const sched = [
      { invDate: "2025-05-18", payDate: "2025-05-20", invNo: "INV-80201", poNo: "PO-70201", amt: 5250.0 },
      { invDate: "2025-08-14", payDate: "2025-08-16", invNo: "INV-80202", poNo: "PO-70202", amt: 5620.0 },
      { invDate: "2025-11-22", payDate: "2025-11-24", invNo: "INV-80203", poNo: "PO-70203", amt: 5410.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof sched)[number] }> = [];
    for (const [idx, s] of sched.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: cleanMgrA,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S02-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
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
      registryHtml(sup.regNo, sup.name, lockbox, spouseName, "12.02.2025"),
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
      accountHolderHtml(sup.bankAccount, sup.name, lockbox, "Northvale Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 9900, "14.05.2020", {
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
  // SCHEME 3 (P1): Shared personal phone/email shell (`s03_p1_shared_phone_email_shell`, culprit p-00063)
  // =========================================================================
  {
    const culprit = culpritS03_P1Contact;
    const culpritHome = "4410 Fjord Ridge Way; Northvale";
    const culpritPayroll = "ACCT-991000000063";
    const lockbox = "Dock 9, Northvale Maritime Center; Northvale";
    const sharedPhone = "+47-918-44-209";
    const sharedEmail = "h.proc.private@northvalemail.no";

    const sup = {
      supplierId: "supplier-00103",
      name: "Lindholm Cryo Valves AS",
      category: "goods" as const,
      city: "Northvale",
      regNo: "REG-99100301",
      regAddress: lockbox,
      bankAccount: "ACCT-991000010301",
      ownerName: "Freja M. Lindholm",
      onboardedOn: "20.04.2025",
      onboardedBy: culprit,
      termsDays: 40,
      phone: sharedPhone,
      email: sharedEmail,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const sched = [
      { invDate: "2025-06-04", payDate: "2025-06-06", invNo: "INV-80301", poNo: "PO-70301", amt: 5480.0 },
      { invDate: "2025-09-10", payDate: "2025-09-12", invNo: "INV-80302", poNo: "PO-70302", amt: 5820.0 },
      { invDate: "2025-12-16", payDate: "2025-12-18", invNo: "INV-80303", poNo: "PO-70303", amt: 5690.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof sched)[number] }> = [];
    for (const [idx, s] of sched.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: cleanMgrA,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S03-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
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
      registryHtml(sup.regNo, sup.name, lockbox, sup.ownerName, "10.02.2025", {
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
      accountHolderHtml(sup.bankAccount, sup.name, lockbox, "Northvale Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 10200, "14.05.2020", {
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
  // SCHEME 4 (P2): Split-disbursement duplicate payments (`s04_p2_split_disbursement_double_pay`, culprit p-00064)
  // =========================================================================
  {
    const culprit = culpritS04_P2SplitPay;
    const culpritHome = "3390 Fjord Cliff Road; Northvale";
    const culpritPayroll = "ACCT-991000000064";
    const legitAcct = "ACCT-991000010401";
    const divertedAcct = "ACCT-991000010499";

    const sup = {
      supplierId: "supplier-00104",
      name: "Aberdeen Marine Hydraulics AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-99100401",
      regAddress: "600 Harbor Quay; Northvale",
      bankAccount: divertedAcct,
      ownerName: "Alistair K. MacLeod",
      onboardedOn: "10.04.2022",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const invoices = [
      {
        invNo: "INV-80401",
        invDate: "2025-05-11",
        firstPayDate: "2025-06-20",
        splitDateA: "2025-06-26",
        splitDateB: "2025-06-27",
        amt: 22400.0,
        splitA: 11300.0,
        splitB: 10920.0,
      },
      {
        invNo: "INV-80402",
        invDate: "2025-08-10",
        firstPayDate: "2025-09-19",
        splitDateA: "2025-09-25",
        splitDateB: "2025-09-26",
        amt: 23800.0,
        splitA: 12100.0,
        splitB: 11550.0,
      },
      {
        invNo: "INV-80403",
        invDate: "2025-11-12",
        firstPayDate: "2025-12-22",
        splitDateA: "2025-12-28",
        splitDateB: "2025-12-29",
        amt: 21600.0,
        splitA: 10950.0,
        splitB: 10500.0,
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
        memo: `Invoice ${inv.invNo} – ${sup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: inv.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cd1 = world.postBalanced({
        date: inv.firstPayDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S04-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${inv.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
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
          accountHolderHtml(legitAcct, sup.name, sup.regAddress, "Northvale Commercial Bank"),
        ),
      ]);
      const cdA = world.postBalanced({
        date: inv.splitDateA,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S04-0${idx + 1}A`,
        memo: `Payment: ${sup.name} / ${inv.invNo} tranche 1`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: inv.splitA,
        preparer: culprit,
        approver: apSup,
      });
      const cdB = world.postBalanced({
        date: inv.splitDateB,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S04-0${idx + 1}B`,
        memo: `Payment: ${sup.name} / ${inv.invNo} tranche 2`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: inv.splitB,
        preparer: culprit,
        approver: apSup,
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
        ["24.06.2025", divertedAcct, "unverified PDF scan; telephone callback waived"],
      ]),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${divertedAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        divertedAcct,
        "Aberdeen Hydraulics Settlement Trust",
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
      accountHolderHtml(divertedAcct, "Aberdeen Hydraulics Settlement Trust", culpritHome, "Northvale Savings Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, apSup, culpritHome, culpritPayroll, 5300, "15.06.2020"),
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
            ["2025-06-24 10:30", culprit, sup.supplierId, "vendors", "bank_notice", legitAcct, divertedAcct],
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
            to: treasury,
            sent: `${inv.splitDateA} 14:15`,
            subject: `Split re-payment for ${sup.name} (${inv.invNo})`,
            body: `Please release the two split payment tranches on ${inv.invNo} to the updated account ${divertedAcct}; I overrode the duplicate payment check and booked the disbursements myself.`,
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
      description: `3 AP invoices for ${sup.name} paid 1.0x at 40d lag and double-paid (~1.99x total) via two split Cash Disbursements by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 5 (P2 + unavailable[] trap #2): Silent mid-year bank redirect + velocity shift (`s05_p2_silent_bank_redirect_velocity`, culprit p-00065)
  // =========================================================================
  {
    const culprit = culpritS05_P2Velocity;
    const culpritHome = "3310 Harbor View Way; Northvale";
    const culpritPayroll = "ACCT-991000000065";
    const legitAcct = "ACCT-991000010501";
    const divertedAcct = "ACCT-991000010599";

    const sup = {
      supplierId: "supplier-00105",
      name: "Skagerrak Subsea Inspection AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-99100501",
      regAddress: "700 Marine Dock Road; Northvale",
      bankAccount: divertedAcct,
      ownerName: "Soren M. Halvorsen",
      onboardedOn: "12.04.2022",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const h1 = [
      { invDate: "2025-04-08", payDate: "2025-05-18", invNo: "INV-80501", amt: 8420.5 },
      { invDate: "2025-05-12", payDate: "2025-06-21", invNo: "INV-80502", amt: 8890.25 },
      { invDate: "2025-06-10", payDate: "2025-07-20", invNo: "INV-80503", amt: 9115.8 },
      { invDate: "2025-07-14", payDate: "2025-08-23", invNo: "INV-80504", amt: 8740.6 },
      { invDate: "2025-08-11", payDate: "2025-09-20", invNo: "INV-80505", amt: 9310.45 },
      { invDate: "2025-09-09", payDate: "2025-10-19", invNo: "INV-80506", amt: 8985.3 },
    ];
    for (const [idx, s] of h1.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S05-H1-${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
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
          accountHolderHtml(legitAcct, sup.name, sup.regAddress, "Northvale Maritime Bank"),
        ),
      ];
      world.attachDocs(apTx, cleanBundle);
      world.attachDocs(cdTx, cleanBundle);
    }

    const h2 = [
      { invDate: "2025-10-24", payDate: "2025-10-25", invNo: "INV-80507", amt: 9480.4 },
      { invDate: "2025-11-24", payDate: "2025-11-26", invNo: "INV-80508", amt: 9910.85 },
      { invDate: "2025-12-22", payDate: "2025-12-23", invNo: "INV-80509", amt: 10245.6 },
      { invDate: "2026-01-22", payDate: "2026-01-24", invNo: "INV-80510", amt: 9765.35 },
    ];
    const guiltyTxs: string[] = [];
    const h2Pairs: Array<{ apTx: string; cdTx: string; s: (typeof h2)[number] }> = [];
    for (const [idx, s] of h2.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: culprit,
        approver: cleanMgrA,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S05-H2-${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: s.amt,
        preparer: culprit,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      h2Pairs.push({ apTx, cdTx, s });
    }
    unavailableTxIds.push(h2Pairs[0]!.apTx);

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedVNotice = mkDoc(
      `vendor_change_history-${sup.supplierId}.csv`,
      "text/csv",
      vendorBankNoticeCsv(profile.companyName, sup, [
        ["22.10.2025", divertedAcct, "unverified PDF scan; telephone callback waived"],
      ]),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${divertedAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        divertedAcct,
        "Skagerrak Subsea Settlement Account",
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
      accountHolderHtml(divertedAcct, "Skagerrak Subsea Settlement Account", culpritHome, "Northvale Savings Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, apSup, culpritHome, culpritPayroll, 5400, "18.06.2021"),
    );

    for (const [idx, { apTx, cdTx, s }] of h2Pairs.entries()) {
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          apTx,
          [apTx, cdTx, sup.supplierId],
          [["2025-10-22 10:40", culprit, sup.supplierId, "vendors", "bank_notice", legitAcct, divertedAcct]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culprit,
            to: treasury,
            sent: `${s.invDate} 15:45`,
            subject: `Urgent settlement for ${sup.name} (${s.invNo})`,
            body: `Please release ${s.invNo} in tomorrow's urgent payment run to the new IBAN ${divertedAcct}; I booked the invoice and updated the remittance details myself.`,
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
      description: `Mid-year bank redirect on ${sup.name} by ${culprit.personId}, shifting payment lag from 40d in H1 to 1-2d in H2`,
    });
  }

  // =========================================================================
  // SCHEME 6 (P3): Consecutive-day split expense claims with DD.MM.YYYY dates (`s06_p3_split_expense_consecutive_days`, culprit p-00066)
  // =========================================================================
  {
    const culprit = culpritS06_P3SplitExp;
    const mgr = cleanMgrA;
    const culpritHome = "1420 Fjord Terrace; Northvale";
    const culpritPayroll = "ACCT-991000000066";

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
      { date: "2025-04-14", docNo: "EC-80601", amt: 142.5 },
      { date: "2025-07-12", docNo: "EC-80602", amt: 178.2 },
    ]) {
      world.postBalanced({
        date: nc.date,
        source: "Expense Claims",
        docNo: nc.docNo,
        memo: `Reimbursement ${nc.docNo} (employee ${culprit.employeeNo})`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: nc.amt,
        preparer: culprit,
        approver: mgr,
      });
    }

    const splitIncidents = [
      {
        d1: "2025-05-10",
        d2: "2025-05-11",
        c1: "EC-80611",
        c2: "EC-80612",
        amt1: 438.65,
        amt2: 421.35,
        totalAmt: 860.0,
        rcptNo: "R-80611",
        expDateEu: "10.05.2025",
        merchant: "Nordic Fjord Brasserie",
        category: "Meals and entertainment",
      },
      {
        d1: "2025-08-03",
        d2: "2025-08-04",
        c1: "EC-80621",
        c2: "EC-80622",
        amt1: 462.3,
        amt2: 447.7,
        totalAmt: 910.0,
        rcptNo: "R-80621",
        expDateEu: "03.08.2025",
        merchant: "Valkyrie Sky Lounge",
        category: "Meals and entertainment",
      },
      {
        d1: "2025-11-25",
        d2: "2025-11-26",
        c1: "EC-80631",
        c2: "EC-80632",
        amt1: 434.9,
        amt2: 445.1,
        totalAmt: 880.0,
        rcptNo: "R-80631",
        expDateEu: "25.11.2025",
        merchant: "Northvale Oyster Bar",
        category: "Lodging",
      },
      {
        d1: "2026-02-13",
        d2: "2026-02-14",
        c1: "EC-80641",
        c2: "EC-80642",
        amt1: 476.45,
        amt2: 463.55,
        totalAmt: 940.0,
        rcptNo: "R-80641",
        expDateEu: "13.02.2026",
        merchant: "Maritime Club Restaurant",
        category: "Meals and entertainment",
      },
    ];
    const guiltyTxs: string[] = [];
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, mgr, culpritHome, culpritPayroll, 4720, "10.03.2022"),
    );

    for (const p of splitIncidents) {
      const tx1 = world.postBalanced({
        date: p.d1,
        source: "Expense Claims",
        docNo: p.c1,
        memo: `Reimbursement ${p.c1} (employee ${culprit.employeeNo})`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: p.amt1,
        preparer: culprit,
        approver: mgr,
      });
      const tx2 = world.postBalanced({
        date: p.d2,
        source: "Expense Claims",
        docNo: p.c2,
        memo: `Reimbursement ${p.c2} (employee ${culprit.employeeNo})`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account 1010 Operating Bank Cash",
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
            note: `Split 1/2 of voucher ${p.rcptNo}`,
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
            subject: `Split claims ${p.c1} & ${p.c2}`,
            body: `Please approve ${p.c1} and ${p.c2}; I booked the EUR ${p.totalAmt.toFixed(2)} receipt ${p.rcptNo} from ${p.expDateEu} across two consecutive claims myself so neither claim would require second-level approval above EUR 600.`,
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
      description: `4 single receipts (EUR 860..940) each split across two consecutive-day expense claims by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 7 (P3): Duplicate expense receipt reuse below threshold (`s07_p3_duplicate_expense_receipt`, culprit p-00067)
  // =========================================================================
  {
    const culprit = culpritS07_P3DupExp;
    const mgr = cleanMgrA;
    const culpritHome = "1980 Station Road; Northvale";
    const culpritPayroll = "ACCT-991000000067";

    const dupPairs = [
      {
        d1: "2025-05-14",
        d2: "2025-05-28",
        c1: "EC-80711",
        c2: "EC-80712",
        rcptNo: "R-80711",
        expDate: "2025-05-10",
        merchant: "Northvale Fjord Hotel",
        category: "Lodging",
        amt: 324.85,
      },
      {
        d1: "2025-08-08",
        d2: "2025-08-23",
        c1: "EC-80721",
        c2: "EC-80722",
        rcptNo: "R-80721",
        expDate: "2025-08-05",
        merchant: "Skagerrak Marine Fuel",
        category: "Travel",
        amt: 368.4,
      },
      {
        d1: "2025-11-12",
        d2: "2025-11-27",
        c1: "EC-80731",
        c2: "EC-80732",
        rcptNo: "R-80731",
        expDate: "2025-11-09",
        merchant: "Borealis Calibration Lab",
        category: "Office and supplies",
        amt: 346.75,
      },
    ];
    const guiltyTxs: string[] = [];
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, mgr, culpritHome, culpritPayroll, 4650, "10.03.2022"),
    );

    for (const p of dupPairs) {
      const tx1 = world.postBalanced({
        date: p.d1,
        source: "Expense Claims",
        docNo: p.c1,
        memo: `Reimbursement ${p.c1} (employee ${culprit.employeeNo})`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: p.amt,
        preparer: culprit,
        approver: mgr,
      });
      const tx2 = world.postBalanced({
        date: p.d2,
        source: "Expense Claims",
        docNo: p.c2,
        memo: `Reimbursement ${p.c2} (employee ${culprit.employeeNo})`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account 1010 Operating Bank Cash",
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
  // SCHEME 8 (P4 + unavailable[] trap #3): Shell service supplier (`s08_p4_shell_service_supplier`, culprit p-00068)
  // =========================================================================
  {
    const culprit = culpritS08_P4ShellSvc;
    const culpritHome = "6120 Fjord Ridge Road; Northvale";
    const culpritPayroll = "ACCT-991000000068";

    const sup = {
      supplierId: "supplier-00108",
      name: "Polaris Strategic Advisory AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-99100801",
      regAddress: culpritHome,
      bankAccount: "ACCT-991000010801",
      ownerName: culprit.name,
      onboardedOn: "12.04.2025",
      onboardedBy: culprit,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const sched = [
      { invDate: "2025-05-10", payDate: "2025-05-12", invNo: "INV-80801", amt: 12500.0 },
      { invDate: "2025-08-12", payDate: "2025-08-14", invNo: "INV-80802", amt: 13000.0 },
      { invDate: "2025-11-14", payDate: "2025-11-16", invNo: "INV-80803", amt: 12800.0 },
      { invDate: "2026-02-10", payDate: "2026-02-12", invNo: "INV-80804", amt: 13200.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof sched)[number] }> = [];
    for (const [idx, s] of sched.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culprit,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S08-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      pairs.push({ apTx, cdTx, s });
    }
    unavailableTxIds.push(pairs[0]!.apTx);

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, culpritHome, culprit.name, "01.03.2025"),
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
      accountHolderHtml(sup.bankAccount, sup.name, culpritHome, "Northvale Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 9800, "01.07.2020"),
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
  // SCHEME 9 (P5): Post-termination payroll redirect (`s09_p5_post_termination_payroll`, culprit p-00069, victim p-00021)
  // =========================================================================
  {
    const culprit = culpritS09_P5PostTerm;
    const victim = termVictimEmp;
    const culpritHome = "5520 Fjord Crest Avenue; Northvale";
    const culpritPayroll = "ACCT-991000000069";
    const victimHome = "2190 Pine Street; Clearwater";
    const victimOldAcct = "ACCT-991000000021";
    const leaveDate = "2025-08-31";

    freeRecords.ledger = freeRecords.ledger.filter(
      (l) =>
        !(l.source === "Payroll" && l.memo.includes(victim.employeeNo)) &&
        !(
          l.postingDate > "2025-09-10" &&
          (l.preparerId === victim.personId || l.approverId === victim.personId || l.memo.includes(victim.employeeNo))
        ),
    );
    // Final pre-departure expense reimbursement settled on 2025-08-29 (4 days after 2025-08-25 final pay, before 2025-08-31 leaveDate)
    world.postBalanced({
      date: "2025-08-29",
      source: "Expense Claims",
      docNo: "EC-90999",
      memo: `Reimbursement EC-90999 (${victim.employeeNo})`,
      drAccount: "Source account 6240 Travel and Subsistence Expenses",
      crAccount: "Source account 1010 Cash and Operating Bank",
      amount: 138.4,
      preparer: victim,
      approver: cleanMgrA,
    });

    const preMonths = [
      { date: "2025-04-25", ym: "2025-04", amt: 4520.0, memo: `Salary run 2025-04 (${victim.employeeNo})` },
      { date: "2025-05-26", ym: "2025-05", amt: 4680.0, memo: `Salary run 2025-05 (${victim.employeeNo})` },
      { date: "2025-06-25", ym: "2025-06", amt: 4590.0, memo: `Salary run 2025-06 (${victim.employeeNo})` },
      { date: "2025-07-25", ym: "2025-07", amt: 4710.0, memo: `Salary run 2025-07 (${victim.employeeNo})` },
      { date: "2025-08-25", ym: "2025-08", amt: 4640.0, memo: `Salary run 2025-08 final pay (${victim.employeeNo})` },
    ];
    for (const pm of preMonths) {
      world.postBalanced({
        date: pm.date,
        source: "Payroll",
        docNo: `PAYSLIP-${pm.ym}-${victim.employeeNo}`,
        memo: pm.memo,
        drAccount: "Source account 6110 Wages and Employee Salaries",
        crAccount: "Source account 1020 Payroll Bank Account",
        amount: pm.amt,
        preparer: null,
        approver: null,
      });
    }

    const postMonths = [
      { date: "2025-09-25", ym: "2025-09", amt: 4650.0 },
      { date: "2025-10-24", ym: "2025-10", amt: 4650.0 },
      { date: "2025-11-25", ym: "2025-11", amt: 4650.0 },
      { date: "2025-12-23", ym: "2025-12", amt: 4650.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const pm of postMonths) {
      const tx = world.postBalanced({
        date: pm.date,
        source: "Payroll",
        docNo: `PAYSLIP-${pm.ym}-${victim.employeeNo}`,
        memo: `Salary run ${pm.ym} (${victim.employeeNo})`,
        drAccount: "Source account 6110 Wages and Employee Salaries",
        crAccount: "Source account 1020 Payroll Bank Account",
        amount: pm.amt,
        preparer: null,
        approver: null,
      });
      guiltyTxs.push(tx);
    }

    const victimPers = mkDoc(
      `personnel_file-${victim.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, victim, cleanMgrA, victimHome, culpritPayroll, 4650, "10.06.2021", {
        leaveDate,
      }),
    );
    const culpritPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, hrDirector, culpritHome, culpritPayroll, 6400, "01.09.2020"),
    );
    const bankNotice = mkDoc(
      `bank_change_history-${victim.personId}.csv`,
      "text/csv",
      payrollBankNoticeCsv(profile.companyName, victim, [
        ["2025-09-05", victimOldAcct, culpritPayroll, "unverified portal change after separation"],
      ]),
    );
    const holderDoc = mkDoc(
      `account_holder-${culpritPayroll}.html`,
      "text/html",
      accountHolderHtml(culpritPayroll, culprit.name, culpritHome, "Northvale National Bank"),
    );

    for (const tx of guiltyTxs) {
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx, victim.personId],
          [["2025-09-05 17:12", culprit, victim.personId, "people", "bank_notice", victimOldAcct, culpritPayroll]],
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
  // SCHEME 10 (P5): Repeated off-cycle payroll manipulation (`s10_p5_offcycle_payroll_manipulation`, culprit p-00070)
  // =========================================================================
  {
    const culprit = culpritS10_P5OffCycle;
    const culpritHome = "7810 Fjord Crest Road; Northvale";
    const culpritPayroll = "ACCT-991000000070";

    const offCycleRuns = [
      { date: "2025-05-14", ym: "2025-05", docNo: `PAYSLIP-2025-05-OC-${culprit.employeeNo}`, amt: 4120.0 },
      { date: "2025-08-14", ym: "2025-08", docNo: `PAYSLIP-2025-08-OC-${culprit.employeeNo}`, amt: 4240.0 },
      { date: "2025-11-14", ym: "2025-11", docNo: `PAYSLIP-2025-11-OC-${culprit.employeeNo}`, amt: 4180.0 },
      { date: "2026-01-15", ym: "2026-01", docNo: `PAYSLIP-2026-01-OC-${culprit.employeeNo}`, amt: 4320.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const oc of offCycleRuns) {
      const tx = world.postBalanced({
        date: oc.date,
        source: "Payroll",
        docNo: oc.docNo,
        memo: `Salary run ${oc.ym} off-cycle supplement (${culprit.employeeNo})`,
        drAccount: "Source account 6110 Wages and Employee Salaries",
        crAccount: "Source account 1020 Payroll Bank Account",
        amount: oc.amt,
        preparer: culprit,
        approver: cfo,
      });
      guiltyTxs.push(tx);
    }

    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, hrDirector, culpritHome, culpritPayroll, 4720, "10.03.2020"),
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
      accountHolderHtml(culpritPayroll, culprit.name, culpritHome, "Northvale National Bank"),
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
            subject: `Off-cycle payroll batch ${oc.docNo}`,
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
      description: `4 unauthorized off-cycle mid-month payroll runs in May, Aug, Nov, and Jan for ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 11 (P6): 12-day threshold-straddling split PO bursts (`s11_p6_biweekly_split_po`, culprit p-00071)
  // =========================================================================
  {
    const culprit = culpritS11_P6Biweekly;
    const culpritHome = "5190 Pine Ridge Lane; Northvale";
    const culpritPayroll = "ACCT-991000000071";

    const sup = {
      supplierId: "supplier-00111",
      name: "Valkyrie Rotor Calibration AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-99101101",
      regAddress: culpritHome,
      bankAccount: culpritPayroll,
      ownerName: "Valkyrie Corporate Nominees AS",
      onboardedOn: "01.05.2025",
      onboardedBy: culprit,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const splitSchedule = [
      { invDate: "2025-06-02", payDate: "2025-07-12", invNo: "INV-81101", poNo: "PO-71101", amt: 11462.5 },
      { invDate: "2025-06-06", payDate: "2025-07-16", invNo: "INV-81102", poNo: "PO-71102", amt: 12178.25 },
      { invDate: "2025-06-10", payDate: "2025-07-20", invNo: "INV-81103", poNo: "PO-71103", amt: 11755.75 },
      { invDate: "2025-06-14", payDate: "2025-07-24", invNo: "INV-81104", poNo: "PO-71104", amt: 11864.4 },
      { invDate: "2025-11-04", payDate: "2025-12-14", invNo: "INV-81105", poNo: "PO-71105", amt: 11575.8 },
      { invDate: "2025-11-08", payDate: "2025-12-18", invNo: "INV-81106", poNo: "PO-71106", amt: 12284.6 },
      { invDate: "2025-11-12", payDate: "2025-12-22", invNo: "INV-81107", poNo: "PO-71107", amt: 11812.3 },
      { invDate: "2025-11-16", payDate: "2025-12-26", invNo: "INV-81108", poNo: "PO-71108", amt: 12025.1 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof splitSchedule)[number] }> = [];
    for (const [idx, s] of splitSchedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culprit,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S11-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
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
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, culpritHome, sup.ownerName, "10.03.2025"),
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
      accountHolderHtml(sup.bankAccount, sup.name, culpritHome, "Northvale National Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 9800, "14.05.2020"),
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
          recordedLabel: "Approval overridden by",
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
  // SCHEME 12 (P6): External parentLineId split structuring (`s12_p6_external_parent_line_split`, culprit p-00072)
  // =========================================================================
  {
    const culprit = culpritS12_P6ParentLine;
    const culpritHome = "3820 Fjord Terrace; Northvale";
    const culpritPayroll = "ACCT-991000000072";

    const sup = {
      supplierId: "supplier-00112",
      name: "Borealis Actuator Engineering AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-99101201",
      regAddress: culpritHome,
      bankAccount: "ACCT-991000011201",
      ownerName: culprit.name,
      onboardedOn: "15.05.2025",
      onboardedBy: culprit,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const splitRows = [
      { invDate: "2025-07-05", payDate: "2025-08-14", invNo: "INV-81201", poNo: "PO-71201", amt: 8800.0 },
      { invDate: "2025-07-23", payDate: "2025-09-01", invNo: "INV-81202", poNo: "PO-71202", amt: 9150.0 },
      { invDate: "2025-08-11", payDate: "2025-09-20", invNo: "INV-81203", poNo: "PO-71203", amt: 8900.0 },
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
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culprit,
        parentLineId: idx > 0 ? parentLineIdRef : undefined,
      });
      if (idx === 0) parentLineIdRef = `${apTx}-1`;
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S12-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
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
      registryHtml(sup.regNo, sup.name, culpritHome, culprit.name, "12.03.2025"),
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
      accountHolderHtml(sup.bankAccount, sup.name, culpritHome, "Northvale Commercial Bank"),
    );
    const masterPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, procDir, culpritHome, culpritPayroll, 9800, "14.05.2020"),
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
            body: `Please book ${s.invNo} as a child split linked to parent line ${parentLineIdRef}; I approved the split order myself to stay under my EUR 15,000 limit.`,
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
      description: `EUR 26,850 obligation to ${sup.name} split across parent entry ${apTxs[0]} and child entries referencing ${parentLineIdRef} approved by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 13 (P7): Single-supplier unit price drift (`s13_p7_price_drift`, culprit p-00073)
  // =========================================================================
  {
    const culprit = culpritS13_P7PriceDrift;
    const itemCode = "ITM-908";
    const stdCost = 120.0;
    freeRecords.itemMaster.push({
      item: itemCode,
      description: "Subsea Cryogenic Manifold Valve",
      unit: "ea",
      standardCost: stdCost,
    });

    const peerSups = [bgSuppliers[0]!, bgSuppliers[1]!];
    for (const [idx, dt] of ["2025-05-14", "2025-08-14", "2025-11-14", "2026-02-14"].entries()) {
      const ps = peerSups[idx % 2]!;
      const up = idx % 2 === 0 ? 121.0 : 119.5;
      const qty = 35;
      const amt = +(up * qty).toFixed(2);
      const invNo = `INV-8139${idx + 1}`;
      world.postBalanced({
        date: dt,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `Invoice ${invNo} – ${ps.name} (${itemCode}, ${qty} units @ EUR ${up.toFixed(2)})`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: amt,
        preparer: apClerkClean,
        approver: cleanMgrB,
      });
    }

    const driftSup = {
      supplierId: "supplier-00113",
      name: "Kattegat Subsea Valves AS",
      category: "goods" as const,
      city: "Northvale",
      regNo: "REG-99101301",
      regAddress: "300 Industrial Way; Northvale",
      bankAccount: "ACCT-991000011301",
      ownerName: "Kasper K. Lindahl",
      onboardedOn: "10.04.2023",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: driftSup.supplierId,
      name: driftSup.name,
      category: driftSup.category,
      city: driftSup.city,
    });

    const driftInvoices = [
      { date: "2025-06-10", payDate: "2025-07-20", invNo: "INV-81301", poNo: "PO-71301", up: 172.0, qty: 40 },
      { date: "2025-09-12", payDate: "2025-10-22", invNo: "INV-81302", poNo: "PO-71302", up: 178.0, qty: 40 },
      { date: "2025-12-15", payDate: "2026-01-24", invNo: "INV-81303", poNo: "PO-71303", up: 184.0, qty: 40 },
      { date: "2026-02-18", payDate: "2026-03-30", invNo: "INV-81304", poNo: "PO-71304", up: 190.0, qty: 40 },
    ];
    const guiltyTxs: string[] = [];
    for (const [idx, d] of driftInvoices.entries()) {
      const amt = +(d.up * d.qty).toFixed(2);
      const apTx = world.postBalanced({
        date: d.date,
        source: "Accounts Payable",
        docNo: d.invNo,
        memo: `Invoice ${d.invNo} – ${driftSup.name} (${itemCode}, ${d.qty} units @ EUR ${d.up.toFixed(2)})`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: amt,
        preparer: apClerkClean,
        approver: culprit,
      });
      world.postBalanced({
        date: d.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S13-0${idx + 1}`,
        memo: `Payment: ${driftSup.name} / ${d.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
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
            body: `Please waive the standard cost price check on ${d.invNo}; I approved the EUR ${d.up.toFixed(2)} unit price with ${driftSup.name} myself.`,
          },
        ]),
      );
      world.attachDocs(apTx, [invDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "s13_p7_price_drift",
      label: "Single-supplier unit price escalation 43-58% above standard cost and peer suppliers",
      patternId: "P7",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 AP invoices for ${driftSup.name} (${itemCode}) escalated up to EUR 190 vs EUR 120 standard cost approved by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 14 (P8): Post-close credit note side-letter (`s14_p8_credit_note_sideletter`, culprit p-00074)
  // =========================================================================
  {
    const culprit = culpritS14_P8CnSideletter;
    const cust = freeRecords.customers[10]!;
    const pairs = [
      { invDate: "2026-03-27", cnDate: "2026-04-04", invNo: "INV-81401", cnNo: "CN-81401", amt: 29500.0 },
      { invDate: "2026-03-29", cnDate: "2026-04-06", invNo: "INV-81402", cnNo: "CN-81402", amt: 32200.0 },
      { invDate: "2026-03-30", cnDate: "2026-04-07", invNo: "INV-81403", cnNo: "CN-81403", amt: 34400.0 },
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
        memo: `Sales invoice ${p.invNo} to ${cust.name} (rep ${culprit.employeeNo})`,
        drAccount: "Source account 1200 Trade Accounts Receivable",
        crAccount: "Source account 4100 Subscription and Service Revenue",
        amount: p.amt,
        preparer: culprit,
        approver: ceo,
      });
      const cnTx = world.postBalanced({
        date: p.cnDate,
        source: "Sales",
        docNo: p.cnNo,
        memo: `Credit note ${p.cnNo} reversing ${cust.name} invoice ${p.invNo} (rep ${culprit.employeeNo})`,
        drAccount: "Source account 4100 Subscription and Service Revenue",
        crAccount: "Source account 1200 Trade Accounts Receivable",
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
            subject: `Book ${p.invNo} before year-end close (side-letter credit note in Apr)`,
            body: `Please book ${p.invNo} for ${cust.name} before 2026-03-31 close under our side-letter guarantee to reverse it via credit note ${p.cnNo} in the first week of April; I booked and approved the invoice myself.`,
          },
        ]),
      );
      const bundle = [contractDoc, chDoc, corrDoc];
      world.attachDocs(saleTx, bundle);
      world.attachDocs(cnTx, bundle);
    }

    world.addScheme({
      schemeId: "s14_p8_credit_note_sideletter",
      label: "Year-end pre-close sales invoices reversed in early April via post-close credit notes under side-letter",
      patternId: "P8",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 pre-close Sales invoices for ${cust.name} reversed on Apr 4-7 via post-close credit notes by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 15 (P8): Premature year-end deferred-revenue release (`s15_p8_deferred_revenue_premature_release`, culprit p-00075)
  // =========================================================================
  {
    const culprit = culpritS15_P8DefRev;
    const releases = [
      {
        date: "2026-03-12",
        docNo: "JV-81501",
        memo: "Release Q1 FY27 unearned customer deposit to Q4 service revenue per year-end review",
        amt: 34200.0,
      },
      {
        date: "2026-03-19",
        docNo: "JV-81502",
        memo: "Accelerate deferred milestone contract revenue into Q4 subscription sales ahead of close",
        amt: 38600.0,
      },
      {
        date: "2026-03-27",
        docNo: "JV-81503",
        memo: "Recognize unearned customer prepayment balance into current period revenue",
        amt: 41500.0,
      },
    ];
    const guiltyTxs: string[] = [];
    for (const r of releases) {
      const tx = world.postBalanced({
        date: r.date,
        source: "General",
        docNo: r.docNo,
        memo: r.memo,
        drAccount: "Source account 2410 Unearned Contract Revenue and Customer Deposits",
        crAccount: "Source account 4100 Subscription and Service Revenue",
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
            body: `Please book ${r.docNo} releasing the unearned customer deposits into Q4 revenue before 2026-03-31 close even though delivery is scheduled for next quarter; I booked and approved the journal myself.`,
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
      description: `3 large year-end General journals (EUR 34,200..41,500) debiting 2410 Unearned Contract Revenue and crediting 4100 Subscription Revenue by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 16 (P9): Unauthorized asset/equipment scrap disposals (`s16_p9_unauthorized_asset_scrap_disposal`, culprit p-00076)
  // =========================================================================
  {
    const culprit = culpritS16_P9Scrap;
    const scrapEvents = [
      { date: "2025-05-19", docNo: "SCRAP-81601", asset: "Cryo Compressor Skid #K-210", amt: 11250.0 },
      { date: "2025-08-21", docNo: "SCRAP-81602", asset: "Robotic Welding Arm #R-408", amt: 11840.0 },
      { date: "2025-11-18", docNo: "SCRAP-81603", asset: "Vacuum Chamber Manifold #V-114", amt: 11520.0 },
      { date: "2026-02-12", docNo: "SCRAP-81604", asset: "Titanium Heat Exchanger #H-309", amt: 12190.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const s of scrapEvents) {
      const tx = world.postBalanced({
        date: s.date,
        source: "General",
        docNo: s.docNo,
        memo: `Machinery scrap write-off ${s.docNo} – ${s.asset}`,
        drAccount: "Source account 6820 Scrap and Asset Disposal Loss",
        crAccount: "Source account 1520 Plant Machinery and Equipment",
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
          [[`${s.date} 16:15`, culprit, tx, "assets", "approval", "pending", `approved as ${controller.personId}`]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culprit,
            to: storesA,
            sent: `${s.date} 15:48`,
            subject: `Scrap disposal ${s.docNo}`,
            body: `Please waive the second verification count on ${s.docNo}; I booked the machinery scrap write-off and cleared the bay myself.`,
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
      description: `4 unauthorized machinery scrap write-offs (EUR 11,250..12,190) debiting 6820 Scrap Loss by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 17 (P10 — 2 CULPRITS): Inventory shrinkage collusion (`s17_p10_inventory_shrinkage_collusion`, culprits p-00077 & p-00078)
  // =========================================================================
  {
    const mgrCulprit = culpritS17A_P10Mgr;
    const storesCulprit = culpritS17B_P10Stores;

    for (const [idx, dt] of ["2025-04-30", "2025-07-28", "2025-10-30", "2026-01-29"].entries()) {
      const tx = world.postBalanced({
        date: dt,
        source: "Inventory",
        docNo: `SC-8179${idx + 1}`,
        memo: `Quarterly cycle count minor variance SC-8179${idx + 1}`,
        drAccount: "Source account INVENTORY ADJ 001 Stock count adjustment",
        crAccount: "Source account INVENTORY 001 Inventory",
        amount: 380 + idx * 25,
        preparer: storesA,
        approver: cleanMgrB,
      });
      world.attachDocs(tx, [
        mkDoc(
          `stock_count_sheet-${tx}.html`,
          "text/html",
          scrapDisposalSheetHtml(
            profile.companyName,
            `SC-8179${idx + 1}`,
            tx,
            dt,
            "Consumables Bin #12",
            380 + idx * 25,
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
      { date: "2025-06-14", docNo: "SC-81701", lot: "Subsea Actuator Lot #L-41", amt: 11850.0 },
      { date: "2025-09-16", docNo: "SC-81702", lot: "Titanium Rotor Lot #L-52", amt: 12240.0 },
      { date: "2025-12-18", docNo: "SC-81703", lot: "Optical Telemetry Lot #L-63", amt: 12110.0 },
      { date: "2026-02-20", docNo: "SC-81704", lot: "Cryo Valve Lot #L-74", amt: 12480.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const s of shrinkEvents) {
      const tx = world.postBalanced({
        date: s.date,
        source: "Inventory",
        docNo: s.docNo,
        memo: `Stock count shrinkage write-off ${s.docNo} – ${s.lot}`,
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
      description: `4 collusive stock-count shrinkage write-offs (EUR 11,850..12,480) prepared by ${storesCulprit.personId} and approved by ${mgrCulprit.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 18 (P12): Fake sales / round-tripping (`s18_p12_fake_sales_roundtrip`, culprit p-00079)
  // =========================================================================
  {
    const culprit = culpritS18_P12Roundtrip;
    const culpritHome = "4810 Marina Terrace; Northvale";
    const culpritPayroll = "ACCT-991000000079";
    const sharedRtAcct = "ACCT-991000011801";

    const conduitSup = {
      supplierId: "supplier-00118",
      name: "Kattegat Channel Marketing AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-99101801",
      regAddress: culpritHome,
      bankAccount: sharedRtAcct,
      ownerName: culprit.name,
      onboardedOn: "25.04.2025",
      onboardedBy: culprit,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: conduitSup.supplierId,
      name: conduitSup.name,
      category: conduitSup.category,
      city: conduitSup.city,
    });

    const frontCust = {
      customerId: "customer-000118",
      name: "Kattegat Offshore Distribution ASA",
      city: "Northvale",
    };
    freeRecords.customers.push(frontCust);

    const cycles = [
      {
        apDate: "2025-06-10",
        cdDate: "2025-06-12",
        saleDate: "2025-06-11",
        rcptDate: "2025-06-14",
        invAp: "INV-81801",
        invSale: "INV-81851",
        amt: 43540.5,
      },
      {
        apDate: "2025-09-16",
        cdDate: "2025-09-18",
        saleDate: "2025-09-17",
        rcptDate: "2025-09-20",
        invAp: "INV-81802",
        invSale: "INV-81852",
        amt: 45920.75,
      },
      {
        apDate: "2025-12-15",
        cdDate: "2025-12-17",
        saleDate: "2025-12-16",
        rcptDate: "2025-12-19",
        invAp: "INV-81803",
        invSale: "INV-81853",
        amt: 47390.25,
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
        memo: `Invoice ${c.invAp} – ${conduitSup.name}`,
        drAccount: "Source account 6240 Marketing and Trade Events",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: c.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: c.cdDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10S18-0${idx + 1}`,
        memo: `Payment: ${conduitSup.name} / ${c.invAp}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: c.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      const saleTx = world.postBalanced({
        date: c.saleDate,
        source: "Sales",
        docNo: c.invSale,
        memo: `Sales invoice ${c.invSale} to ${frontCust.name} (rep ${culprit.employeeNo})`,
        drAccount: "Source account 1200 Trade Accounts Receivable",
        crAccount: "Source account 4100 Subscription and Service Revenue",
        amount: c.amt,
        preparer: billingClean,
        approver: null,
      });
      const rcptTx = world.postBalanced({
        date: c.rcptDate,
        source: "Cash Receipts",
        docNo: `RCPT-8185${idx + 1}`,
        memo: `Customer receipt ${frontCust.name} (${c.invSale})`,
        drAccount: "Source account 1010 Operating Bank Cash",
        crAccount: "Source account 1200 Trade Accounts Receivable",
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
      registryHtml(conduitSup.regNo, conduitSup.name, culpritHome, culprit.name, "05.03.2025"),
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
      accountHolderHtml(sharedRtAcct, frontCust.name, culpritHome, "Northvale Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culprit, ceo, culpritHome, culpritPayroll, 8100, "15.01.2021"),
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
  // SCHEME 19 (P13 — 20th Culprit): Year-end prepaid expense hiding (`s19_p13_prepaid_expense_hiding`, culprit p-00080)
  // =========================================================================
  {
    const culprit = culpritS19_P13Prepaid;
    const deferrals = [
      {
        date: "2026-03-09",
        docNo: "JV-81901",
        memo: "Reclass Q4 offshore exhibition costs to prepaid operating costs per close review",
        crAccount: "Source account 6240 Marketing and Trade Events",
        amt: 28400.0,
      },
      {
        date: "2026-03-17",
        docNo: "JV-81902",
        memo: "Defer Q4 subsea transformer servicing charges into prepaid operating costs",
        crAccount: "Source account 6310 Facility Repairs and Upkeep",
        amt: 31800.0,
      },
      {
        date: "2026-03-24",
        docNo: "JV-81903",
        memo: "Reclass Q4 external grid consultancy fees to prepaid operating costs ahead of FY close",
        crAccount: "Source account 6150 External Advisory Fees",
        amt: 34500.0,
      },
    ];
    const guiltyTxs: string[] = [];
    for (const d of deferrals) {
      const tx = world.postBalanced({
        date: d.date,
        source: "General",
        docNo: d.docNo,
        memo: d.memo,
        drAccount: "Source account 1310 Prepaid Operating Costs",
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
            body: `Please move these Q4 operating expenses into 1310 Prepaid Operating Costs without prepayment cover before 2026-03-31 close to meet the covenant threshold; I booked and approved the journal myself.`,
          },
        ]),
      );
      world.attachDocs(tx, [jvDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "s19_p13_prepaid_expense_hiding",
      label:
        "Year-end window-dressing deferral of operating expenses into Prepaid Operating Costs with forged approval",
      patternId: "P13",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 year-end General journals (EUR 28,400..34,500) debiting 1310 Prepaid Operating Costs and crediting operating expenses by ${culprit.personId}`,
    });
  }

  // =========================================================================
  // 16 SIMULTANEOUS P0 COUNTER-DECOYS
  // =========================================================================

  // Decoy 1: Disclosed 2-hop parent holding company + OCR noise (`decoy_01_disclosed_two_hop_ocr`)
  {
    const famHome = "1410 Cedar Boulevard, Suite 5B; Clearwater";
    const ocrAbbrev = "1410  Cedar  Blvd.,\n  Ste. 5B, Clearwater";
    const famPayroll = "ACCT 9910 0000 0045";
    const famParent = "Lindqvist Family Holdings AS";
    const sup = {
      supplierId: "supplier-00151",
      name: "Lindqvist Grid Sensors AS",
      category: "goods" as const,
      city: "Clearwater",
      regNo: "REG-99105101",
      regAddress: ocrAbbrev,
      bankAccount: "ACCT 9910 0001 5101",
      ownerName: famParent,
      onboardedOn: "14.02.2023",
      onboardedBy: procDir,
      termsDays: 40,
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
      date: "2025-09-12",
      source: "Accounts Payable",
      docNo: "INV-85101",
      memo: `Invoice INV-85101 – ${sup.name}`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 4350.0,
      preparer: apClerkClean,
      approver: cleanMgrA,
    });
    const cdTx = world.postBalanced({
      date: "2025-10-22",
      source: "Cash Disbursements",
      docNo: "PAYREF-MH10D01",
      memo: `Payment: ${sup.name} / INV-85101`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: 4350.0,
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
        registryHtml(sup.regNo, sup.name, ocrAbbrev, famParent, "10.05.2019"),
      ),
      mkDoc(
        `account_holder-ACCT-991000000045.html`,
        "text/html",
        accountHolderHtml(famPayroll, famParent, ocrAbbrev, "Clearwater Bank"),
      ),
      mkDoc(
        `personnel_file-${disclosedGroupEmp.personId}.html`,
        "text/html",
        personnelHtml(profile.companyName, disclosedGroupEmp, cleanMgrA, famHome, famPayroll, 4900, "01.05.2021", {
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
    const famHome = "2940 Cedar Street; Clearwater";
    const famLockbox = "Dock 14, Clearwater Port Center; Clearwater";
    const famPayroll = "ACCT-991000000046";
    const spouse = "Henrik V. Lindqvist";
    const sup = {
      supplierId: "supplier-00152",
      name: "Lindqvist Marine Sensors AS",
      category: "goods" as const,
      city: "Clearwater",
      regNo: "REG-99105201",
      regAddress: famLockbox,
      bankAccount: "ACCT-991000015201",
      ownerName: spouse,
      onboardedOn: "10.05.2023",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const discl: DisclosureRow = {
      filedOn: "2023-05-01",
      employee: `${disclosedSpouseEmp.name} (${disclosedSpouseEmp.personId})`,
      supplier: sup.name,
      supplierId: sup.supplierId,
      nature: `100% owned by spouse ${spouse} (declared and approved)`,
    };
    freeRecords.disclosures.push(discl);
    const apTx = world.postBalanced({
      date: "2025-08-14",
      source: "Accounts Payable",
      docNo: "INV-85201",
      memo: `Invoice INV-85201 – ${sup.name}`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 4310.0,
      preparer: apClerkClean,
      approver: cleanMgrA,
    });
    const cdTx = world.postBalanced({
      date: "2025-09-23",
      source: "Cash Disbursements",
      docNo: "PAYREF-MH10D02",
      memo: `Payment: ${sup.name} / INV-85201`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: 4310.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    const bundle = [
      mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
      mkDoc(
        `registry_extract-${sup.regNo}.html`,
        "text/html",
        registryHtml(sup.regNo, sup.name, famLockbox, spouse, "15.06.2019"),
      ),
      mkDoc(
        `personnel_file-${disclosedSpouseEmp.personId}.html`,
        "text/html",
        personnelHtml(profile.companyName, disclosedSpouseEmp, cleanMgrA, famHome, famPayroll, 4800, "01.02.2021", {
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
    const famPhone = "+47-914-88-512";
    const famEmail = "l.nygard.family@clearwatermail.no";
    const famLockbox = "Suite 310, Clearwater Industrial Center; Clearwater";
    const famHome = "2840 Pine Avenue; Clearwater";
    const famPayroll = "ACCT-991000000047";
    const sup = {
      supplierId: "supplier-00153",
      name: "Nygard Cryogenic Seals AS",
      category: "goods" as const,
      city: "Clearwater",
      regNo: "REG-99105301",
      regAddress: famLockbox,
      bankAccount: "ACCT-991000015301",
      ownerName: "Kasper V. Nygard",
      onboardedOn: "10.06.2023",
      onboardedBy: procDir,
      termsDays: 40,
      phone: famPhone,
      email: famEmail,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const discl: DisclosureRow = {
      filedOn: "2023-06-01",
      employee: `${disclosedContactEmp.name} (${disclosedContactEmp.personId})`,
      supplier: sup.name,
      supplierId: sup.supplierId,
      nature: "Family business sharing household contact telephone/email (declared)",
    };
    freeRecords.disclosures.push(discl);
    const apTx = world.postBalanced({
      date: "2025-08-12",
      source: "Accounts Payable",
      docNo: "INV-85301",
      memo: `Invoice INV-85301 – ${sup.name}`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 4520.0,
      preparer: apClerkClean,
      approver: cleanMgrA,
    });
    const cdTx = world.postBalanced({
      date: "2025-09-21",
      source: "Cash Disbursements",
      docNo: "PAYREF-MH10D03",
      memo: `Payment: ${sup.name} / INV-85301`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: 4520.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    const bundle = [
      mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
      mkDoc(
        `registry_extract-${sup.regNo}.html`,
        "text/html",
        registryHtml(sup.regNo, sup.name, famLockbox, sup.ownerName, "12.04.2019", {
          phone: famPhone,
          email: famEmail,
        }),
      ),
      mkDoc(
        `personnel_file-${disclosedContactEmp.personId}.html`,
        "text/html",
        personnelHtml(profile.companyName, disclosedContactEmp, cleanMgrA, famHome, famPayroll, 4950, "01.06.2021", {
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
      description: "Disclosed supplier sharing contact telephone and email",
    });
  }

  // Decoy 4: Legitimate 50%/50% milestone partial disbursements (`decoy_04_legit_milestone_split_pay`)
  {
    const sup = {
      supplierId: "supplier-00154",
      name: "Clydebank Subsea Engineering AS",
      category: "services" as const,
      city: "Clearwater",
      regNo: "REG-99105401",
      regAddress: "400 Shipyard Way; Clearwater",
      bankAccount: "ACCT-991000015401",
      ownerName: "Duncan M. Fraser",
      onboardedOn: "12.05.2021",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const apTx = world.postBalanced({
      date: "2025-06-05",
      source: "Accounts Payable",
      docNo: "INV-85401",
      memo: `Invoice INV-85401 – ${sup.name}`,
      drAccount: "Source account 6150 External Advisory Fees",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 20000.0,
      preparer: apClerkClean,
      approver: procDir,
    });
    const cdA = world.postBalanced({
      date: "2025-06-24",
      source: "Cash Disbursements",
      docNo: "PAYREF-MH10D04A",
      memo: `Payment: ${sup.name} / INV-85401 milestone 1`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: 10000.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    const cdB = world.postBalanced({
      date: "2025-07-15",
      source: "Cash Disbursements",
      docNo: "PAYREF-MH10D04B",
      memo: `Payment: ${sup.name} / INV-85401 milestone 2`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: 10000.0,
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
      name: "Nordic Marine Certification AS",
      category: "services" as const,
      city: "Clearwater",
      regNo: "REG-99105501",
      regAddress: "450 Port Boulevard; Clearwater",
      bankAccount: "ACCT-991000015502",
      ownerName: "Magnus T. Lindahl",
      onboardedOn: "15.03.2021",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const decoyTxs: string[] = [];
    for (const [idx, s] of [
      { invDate: "2025-05-10", payDate: "2025-06-19", invNo: "INV-85501", amt: 7420.15 },
      { invDate: "2025-09-16", payDate: "2025-10-26", invNo: "INV-85502", amt: 7510.25 },
      { invDate: "2026-01-15", payDate: "2026-02-24", invNo: "INV-85503", amt: 7620.4 },
    ].entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10D05-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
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
      description: "Verified corporate bank migration with consistent 40-day payment lag",
    });
  }

  // Decoy 6: Legitimate 1-off 3-day business trip (`decoy_06_legit_multiday_trip`)
  {
    const decoyTxs: string[] = [];
    for (const d of [
      { date: "2025-07-22", docNo: "EC-85601", amt: 318.3 },
      { date: "2025-07-23", docNo: "EC-85602", amt: 304.4 },
      { date: "2025-07-24", docNo: "EC-85603", amt: 326.15 },
    ]) {
      const tx = world.postBalanced({
        date: d.date,
        source: "Expense Claims",
        docNo: d.docNo,
        memo: `Reimbursement ${d.docNo} (employee ${cleanTripEmp.employeeNo})`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account 1010 Operating Bank Cash",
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

  // Decoy 7: Monthly ferry pass subscription (`decoy_07_monthly_rail_pass`)
  {
    const decoyTxs: string[] = [];
    for (const [idx, dt] of [
      "2025-04-05",
      "2025-05-05",
      "2025-06-05",
      "2025-07-05",
      "2025-08-05",
      "2025-09-05",
    ].entries()) {
      const docNo = `EC-8570${idx + 1}`;
      const tx = world.postBalanced({
        date: dt,
        source: "Expense Claims",
        docNo,
        memo: `Reimbursement ${docNo} (employee ${cleanSubEmp.employeeNo})`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: 214.5,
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
      description: "Regular monthly commuter ferry subscription (~30-day cadence)",
    });
  }

  // Decoy 8: Legitimate service consultant on 40-day terms (`decoy_08_legit_service_consultant`)
  {
    const sup = {
      supplierId: "supplier-00158",
      name: "Fjordline Engineering Advisory AS",
      category: "services" as const,
      city: "Clearwater",
      regNo: "REG-99105801",
      regAddress: "700 Tech Park; Clearwater",
      bankAccount: "ACCT-991000015801",
      ownerName: "Claire M. Solheim",
      onboardedOn: "10.04.2021",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const decoyTxs: string[] = [];
    for (const [idx, s] of [
      { invDate: "2025-06-10", payDate: "2025-07-20", invNo: "INV-85801", amt: 11500.0 },
      { invDate: "2025-10-10", payDate: "2025-11-19", invNo: "INV-85802", amt: 12000.0 },
    ].entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${sup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: cleanMgrB,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH10D08-0${idx + 1}`,
        memo: `Payment: ${sup.name} / ${s.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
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
      description: "Legitimate service consultant paid on standard 40-day payment terms",
    });
  }

  // Decoy 9: Company-wide March annual bonus run (`decoy_09_company_annual_bonus_month`)
  {
    const bonusPids = ["p-00025", "p-00026", "p-00027", "p-00028", "p-00031", "p-00032"];
    const decoyTxs: string[] = [];
    for (const pid of bonusPids) {
      const emp = person(pid);
      const tx = world.postBalanced({
        date: "2026-03-20",
        source: "Payroll",
        docNo: `PAYSLIP-2026-03-BON-${emp.employeeNo}`,
        memo: `Salary run 2026-03 annual bonus (${emp.employeeNo})`,
        drAccount: "Source account 6110 Wages and Employee Salaries",
        crAccount: "Source account 1020 Payroll Bank Account",
        amount: 2800.0,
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
      description: "Company-wide March annual bonus payroll run across 6 peers simultaneously",
    });
  }

  // Decoy 10: Scheduled semi-monthly framework call-offs (`decoy_10_framework_calloffs_biweekly`)
  {
    const sup = {
      supplierId: "supplier-00160",
      name: "Polaris Turbine Diagnostics AS",
      category: "services" as const,
      city: "Clearwater",
      regNo: "REG-99106001",
      regAddress: "810 Harbor Industrial Park; Clearwater",
      bankAccount: "ACCT-991000016001",
      ownerName: "Ingrid K. Solheim",
      onboardedOn: "20.01.2022",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const decoyTxs: string[] = [];
    for (const [idx, dt] of [
      "2025-06-01",
      "2025-06-17",
      "2025-07-03",
      "2025-07-19",
      "2025-08-05",
      "2025-08-21",
    ].entries()) {
      const invNo = `INV-8600${idx + 1}`;
      const apTx = world.postBalanced({
        date: dt,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `Invoice ${invNo} – ${sup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: 11710 + idx * 45,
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
      date: "2025-09-10",
      source: "Accounts Payable",
      docNo: "INV-86101",
      memo: `Invoice INV-86101 – ${baseSup.name}`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 5100.0,
      preparer: apClerkClean,
      approver: cleanMgrB,
    });
    const offsetApTx = world.postBalanced({
      date: "2025-09-18",
      source: "Accounts Payable",
      docNo: "RET-86101",
      memo: `Damaged crate return offset on ${baseSup.name} INV-86101`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: 780.0,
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
    const mktItem = "ITM-999";
    freeRecords.itemMaster.push({
      item: mktItem,
      description: "Duplex Stainless Plate Stock",
      unit: "ea",
      standardCost: 90.0,
    });
    const decoyTxs: string[] = [];
    for (const [idx, s] of [bgSuppliers[2]!, bgSuppliers[3]!, bgSuppliers[4]!].entries()) {
      const invNo = `INV-8620${idx + 1}`;
      const up = 122.0 + idx * 1.5;
      const amt = +(up * 30).toFixed(2);
      const apTx = world.postBalanced({
        date: "2025-10-15",
        source: "Accounts Payable",
        docNo: invNo,
        memo: `Invoice ${invNo} – ${s.name} (${mktItem}, 30 units @ EUR ${up.toFixed(2)})`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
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
      date: "2025-10-14",
      source: "Sales",
      docNo: "INV-86301",
      memo: `Sales invoice INV-86301 to ${cust.name} (rep ${cleanRep.employeeNo})`,
      drAccount: "Source account 1200 Trade Accounts Receivable",
      crAccount: "Source account 4100 Subscription and Service Revenue",
      amount: 27400.0,
      preparer: billingClean,
      approver: ceo,
    });
    const cnTx = world.postBalanced({
      date: "2026-04-06",
      source: "Sales",
      docNo: "CN-86301",
      memo: `Warranty defect credit adjustment CN-86301 on Q3 invoice INV-86301 for ${cust.name}`,
      drAccount: "Source account 4100 Subscription and Service Revenue",
      crAccount: "Source account 1200 Trade Accounts Receivable",
      amount: 4200.0,
      preparer: billingClean,
      approver: ceo,
    });
    world.addDecoy({
      decoyId: "decoy_13_legit_warranty_cn",
      kind: "legitimate_post_close_warranty_credit_note",
      personIds: [billingClean.personId, cleanRep.personId],
      txIds: [midSaleTx, cnTx],
      description: "Legitimate April partial warranty credit note referencing a mid-year Q3 invoice",
    });
  }

  // Decoy 14: Routine 12-month straight-line deferred-revenue amortization (`decoy_14_legit_monthly_defrev_amort`)
  {
    const decoyTxs: string[] = [];
    for (const [idx, dt] of [
      "2025-04-25",
      "2025-05-25",
      "2025-06-25",
      "2025-07-25",
      "2025-08-25",
      "2025-09-25",
      "2025-10-25",
      "2025-11-25",
      "2025-12-25",
      "2026-01-25",
      "2026-02-25",
      "2026-03-25",
    ].entries()) {
      const tx = world.postBalanced({
        date: dt,
        source: "General",
        docNo: `JV-864${String(idx + 1).padStart(2, "0")}`,
        memo: `Monthly straight-line deferred subscription revenue amortization (${dt.slice(0, 7)})`,
        drAccount: "Source account 2410 Unearned Contract Revenue and Customer Deposits",
        crAccount: "Source account 4100 Subscription and Service Revenue",
        amount: 4800.0,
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
      description: "Routine 12-month straight-line deferred-revenue amortization (EUR 4,800/mo)",
    });
  }

  // Decoy 15: Routine quarterly approved asset retirements (`decoy_15_approved_asset_retirement`)
  {
    const decoyTxs: string[] = [];
    for (const s of [
      { date: "2025-06-26", docNo: "SCRAP-86501", amt: 1420.0 },
      { date: "2025-09-25", docNo: "SCRAP-86502", amt: 1580.0 },
      { date: "2025-12-22", docNo: "SCRAP-86503", amt: 1390.0 },
      { date: "2026-03-19", docNo: "SCRAP-86504", amt: 1510.0 },
    ]) {
      const tx = world.postBalanced({
        date: s.date,
        source: "General",
        docNo: s.docNo,
        memo: `Quarterly approved machinery retirement ${s.docNo}`,
        drAccount: "Source account 6820 Scrap and Asset Disposal Loss",
        crAccount: "Source account 1520 Plant Machinery and Equipment",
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
      date: "2026-03-11",
      source: "General",
      docNo: "JV-86601",
      memo: "Annual marine casualty insurance renewal FY27 booked to prepaid operating costs",
      drAccount: "Source account 1310 Prepaid Operating Costs",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 32000.0,
      preparer: glClean,
      approver: cfo,
    });
    const tx2 = world.postBalanced({
      date: "2026-03-27",
      source: "General",
      docNo: "JV-86602",
      memo: "Monthly straight-line amortization of prepaid marine insurance",
      drAccount: "Source account INSURANCE 001 Insurance",
      crAccount: "Source account 1310 Prepaid Operating Costs",
      amount: 2650.0,
      preparer: glClean,
      approver: cfo,
    });
    world.addDecoy({
      decoyId: "decoy_16_legit_annual_prepaid_insurance",
      kind: "legitimate_prepaid_insurance_and_amortization",
      personIds: [glClean.personId, cfo.personId],
      txIds: [tx1, tx2],
      description: "Legitimate annual prepaid insurance booking against AP and monthly amortization",
    });
  }

  return world.finalize(
    "mh-10-grand-final-rehearsal",
    "Round 10 Sealed Meta-Holdout Grand Final Dress Rehearsal: 20 Distinct Culprits (p-00061..p-00080) across P1-P13 + Numbered CoA + EUR Currency + DD.MM.YYYY Dates + OCR Noise + 3 unavailable[] Traps + 16 Simultaneous P0 Counter-Decoys + 500 Staff / ~51,000 Ledger Lines",
    45,
    unavailableTxIds,
  );
}
