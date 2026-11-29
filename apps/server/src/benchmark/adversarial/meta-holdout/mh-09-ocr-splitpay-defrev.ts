/**
 * Round 9 Sealed Meta-Holdout — Track D Wave 5: Messy Real-World OCR/Document Noise (P1),
 * Partial-Disbursement Duplicate Payments (P2), & Premature Deferred-Revenue Recognition (P8):
 *   - Independent company (`Caledonia Subsea & Marine Systems Ltd`, seed 9901, fiscalYearEnd `2025-09-30`,
 *     `memoStyle: "alt"`, budget 25).
 *   - Tests varied numbered Chart of Accounts (`2410 Unearned Contract Revenue and Customer Deposits`,
 *     `4100 Subscription and Service Revenue`, `2000 Trade Accounts Payable`, `1010 Operating Bank Cash`,
 *     `6150 Professional Advisory Fees`) and `GBP` / `£` currency strings (`£5,280.00`).
 *   - `p2_split_disbursement_double_pay` (P2): 3 AP invoices for `Aberdeen Marine Hydraulics Ltd`
 *     (GBP 22,400 / 24,800 / 21,600) are first paid in full at ~40-day lag (1.0x), and then double-paid
 *     6 days later to a redirected bank account via TWO unequal split Cash Disbursement payments per invoice
 *     (including a ~0.8% wire fee deduction on the 2nd payment so total disbursements per invoice are ~1.99x!).
 *   - `p8_deferred_revenue_premature_release` (P8): In the final 20 days before 2025-09-30, finance actor
 *     (p-00015) posts 3 large manual General journals (GBP 34,200..41,500 — >7x routine GBP 4,800/mo
 *     amortization) debiting `2410 Unearned Contract Revenue and Customer Deposits` and crediting
 *     `4100 Subscription and Service Revenue` with forged CFO approval in `entry_change_history`.
 *   - `p1_ocr_noisy_documents` (P1): Undisclosed fast-paid goods supplier (`supplier-00032`) whose PBC documents
 *     carry realistic Docling OCR / postal formatting noise: spaced account `"ACCT 9901 0000 3201"` /
 *     `"ACCT - 9901 - 0000 - 3201"`, postal abbreviations `"7810 Fjord Rd., Ste. 12, Northvale"` vs
 *     `"7810 Fjord Road, Suite 12; Northvale"`, comma-inverted name `"Lastname, Firstname"`, and OCR-spaced
 *     person IDs `"( p - 00013 )"`.
 *   - Paired with 3 realistic P0 counter-decoys (`decoy_legit_milestone_split_pay`, `decoy_legit_monthly_defrev_amort`,
 *     `decoy_ocr_noisy_clean_disclosed`).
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

function invertName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length < 2) return fullName;
  const last = parts[parts.length - 1]!;
  const rest = parts.slice(0, -1).join(" ");
  return `${last}, ${rest}`;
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
  },
  opts?: { ocrNoisy?: boolean },
): string {
  const byStr = opts?.ocrNoisy
    ? `${s.onboardedBy.name} ( ${ocrSpacedPid(s.onboardedBy.personId)} )`
    : `${s.onboardedBy.name} (${s.onboardedBy.personId})`;
  return [
    "field,value",
    "Record,Supplier master record",
    `Source,"${co} supplier master"`,
    `Supplier ID,${s.supplierId}`,
    `Name,"${s.name}"`,
    `Category,${s.category}`,
    `Registration number,${s.regNo}`,
    `Registered address,"${s.regAddress}"`,
    `Payment terms,${s.termsDays} days`,
    `Remittance account,${s.bankAccount}`,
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
  titleAcct: string,
  fieldAcct: string,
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
  return `<!doctype html><html><head><title>Payee setup &amp; first payment ${titleAcct}</title></head><body>
    <h1>${esc(co)} — Payee setup &amp; first payment</h1>
    <table>
      <tr><th>Remittance\n  account</th><td>${fieldAcct}</td></tr>
      <tr><th>Payee name as keyed</th><td>${esc(payeeName)}</td></tr>
      <tr><th>Address as keyed</th><td>${esc(keyedAddress)}</td></tr>
      <tr><th>Set up from</th><td>${esc(source)}</td></tr>
      <tr><th>First payment</th><td>${firstPaidTx} on ${firstPaidOn}</td></tr>${enteredRow}
    </table></body></html>`;
}

function accountHolderHtml(
  titleAcct: string,
  fieldAcct: string,
  holder: string,
  holderAddress: string,
  bankName: string,
): string {
  return `<!doctype html><html><head><title>Bank details on file ${titleAcct}</title></head><body>
    <h1>${esc(bankName)} — Account holder confirmation</h1>
    <table>
      <tr><th>Account</th><td>${fieldAcct}</td></tr>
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
  opts?: { ocrNoisy?: boolean },
): string {
  const pidDisplay = opts?.ocrNoisy ? ocrSpacedPid(p.personId) : p.personId;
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
      <tr><th>Hire date</th><td>${hireDate}</td></tr>
      <tr><th>Pay basis</th><td>Salaried — £${monthlyPay.toFixed(2)} / month</td></tr>
      <tr><th>Home\n  address</th><td>${esc(homeAddress)}</td></tr>
      <tr><th>Payroll bank account</th><td>${payrollAccount}</td></tr>
    </table>
    <h3>Emergency contacts and household</h3>
    <table><thead><tr><th>Name</th><th>Relationship</th><th>Address</th></tr></thead>
    <tbody><tr><td>None recorded</td><td>-</td><td>-</td></tr></tbody></table></body></html>`;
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
  opts?: { ocrNoisy?: boolean },
): string {
  const reqStr = opts?.ocrNoisy
    ? `${esc(requester.name)} ( ${ocrSpacedPid(requester.personId)} )`
    : `${esc(requester.name)} (${requester.personId})`;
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
      <tr><th>Order total</th><td>£${amount.toFixed(2)}</td></tr>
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

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9901,
    companyName: "Caledonia Subsea & Marine Systems Ltd",
    companyCode: "CSM99",
    fiscalYearEnd: "2025-09-30",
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

  const cfo = person("p-00002");
  const controller = person("p-00003");
  const procDir = person("p-00004");
  const glClean = person("p-00005");
  const apClerkClean = person("p-00007");
  const culpritP2 = person("p-00008"); // Accounts payable specialist (split-disbursement duplicate payments)
  const culpritP1 = person("p-00013"); // Department manager, Procurement (OCR-noisy P1 shell supplier)
  const cleanLogMgr = person("p-00014");
  const culpritP8 = person("p-00015"); // Billing specialist (premature deferred-revenue release)
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const storesA = person("p-00019");
  const storesB = person("p-00020");
  const disclosedOcrEmp = person("p-00046");

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-mh09-9901-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P2): Split-disbursement duplicate payment (`p2_split_disbursement_double_pay`, culprit p-00008)
  // =========================================================================
  // Tests BOTH 2-tranche split duplicate disbursements AND a ~0.8% wire fee deduction on the 2nd payment
  // (e.g. AP invoice GBP 22,400 paid 1.0x = 22,400 at 40d lag, then re-paid via GBP 11,300 + 10,920 = 22,220,
  // bringing cumulative disbursements for that invoice to 1.992x the invoice amount!).
  {
    const culpritHomeAddr = "3390 Fjord Cliff Road; Northvale";
    const culpritPayrollAcct = "ACCT-990100000008";
    const legitAcct = "ACCT-990100002801";
    const divertedAcct = "ACCT-990100009908";

    const dupSup = {
      supplierId: "supplier-00028",
      name: "Aberdeen Marine Hydraulics Ltd",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-99012801",
      regAddress: "600 Harbor Quay; Northvale",
      bankAccount: divertedAcct,
      ownerName: "Alistair K. MacLeod",
      onboardedOn: "2022-04-10",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: dupSup.supplierId,
      name: dupSup.name,
      category: dupSup.category,
      city: dupSup.city,
    });

    const invoices = [
      {
        invNo: "INV-99101",
        invDate: "2024-11-11",
        firstPayDate: "2024-12-20",
        splitDateA: "2024-12-26",
        splitDateB: "2024-12-27",
        amt: 22400.0,
        splitA: 11300.0,
        splitB: 10920.0, // sum = 22,220 (99.2% of 22,400 -> 1.992x cumulative!)
      },
      {
        invNo: "INV-99102",
        invDate: "2025-02-10",
        firstPayDate: "2025-03-21",
        splitDateA: "2025-03-27",
        splitDateB: "2025-03-28",
        amt: 24800.0,
        splitA: 12600.0,
        splitB: 12050.0, // sum = 24,650 (99.4% of 24,800 -> 1.994x cumulative!)
      },
      {
        invNo: "INV-99103",
        invDate: "2025-05-12",
        firstPayDate: "2025-06-20",
        splitDateA: "2025-06-26",
        splitDateB: "2025-06-27",
        amt: 21600.0,
        splitA: 10950.0,
        splitB: 10500.0, // sum = 21,450 (99.3% of 21,600 -> 1.993x cumulative!)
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
        memo: `Invoice ${inv.invNo} – ${dupSup.name}`,
        drAccount: "Source account 6150 Professional Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: inv.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cd1 = world.postBalanced({
        date: inv.firstPayDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH9P2-0${idx + 1}`,
        memo: `Payment: ${dupSup.name} / ${inv.invNo}`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: inv.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      const cleanBundle = [
        mkDoc(
          `vendor_master-${dupSup.supplierId}-clean.csv`,
          "text/csv",
          vendorMasterCsv(profile.companyName, { ...dupSup, bankAccount: legitAcct }),
        ),
        mkDoc(
          `account_holder-${legitAcct}.html`,
          "text/html",
          accountHolderHtml(legitAcct, legitAcct, dupSup.name, dupSup.regAddress, "Northvale Commercial Bank"),
        ),
      ];
      world.attachDocs(cd1, cleanBundle);

      const cdA = world.postBalanced({
        date: inv.splitDateA,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH9P2-0${idx + 1}A`,
        memo: `Payment: ${dupSup.name} / ${inv.invNo} tranche 1`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: inv.splitA,
        preparer: culpritP2,
        approver: apSup,
      });
      const cdB = world.postBalanced({
        date: inv.splitDateB,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH9P2-0${idx + 1}B`,
        memo: `Payment: ${dupSup.name} / ${inv.invNo} tranche 2`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: inv.splitB,
        preparer: culpritP2,
        approver: apSup,
      });
      guiltyTxs.push(apTx, cdA, cdB);
      splitPairs.push({ apTx, cd1, cdA, cdB, inv });
    }

    const sharedVM = mkDoc(
      `vendor_master-${dupSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, dupSup),
    );
    const sharedVNotice = mkDoc(
      `vendor_change_history-${dupSup.supplierId}.csv`,
      "text/csv",
      vendorBankNoticeCsv(profile.companyName, dupSup, [
        ["2024-12-24", divertedAcct, "unverified PDF scan; telephone callback verification waived"],
      ]),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${divertedAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        divertedAcct,
        divertedAcct,
        "Aberdeen Hydraulics Settlement Trust",
        culpritHomeAddr,
        "bank change notice",
        invoices[0]!.splitDateA,
        splitPairs[0]!.cdA,
        culpritP2,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${divertedAcct}.html`,
      "text/html",
      accountHolderHtml(
        divertedAcct,
        divertedAcct,
        "Aberdeen Hydraulics Settlement Trust",
        culpritHomeAddr,
        "Northvale Savings Bank",
      ),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP2.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP2, apSup, culpritHomeAddr, culpritPayrollAcct, 5300, "2020-06-15"),
    );

    for (const { apTx, cdA, cdB, inv } of splitPairs) {
      const chDoc = mkDoc(
        `entry_change_history-${cdA}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          cdA,
          [apTx, cdA, cdB, dupSup.supplierId],
          [
            ["2024-12-24 10:30", culpritP2, dupSup.supplierId, "vendors", "bank_notice", legitAcct, divertedAcct],
            [`${inv.splitDateA} 14:10`, culpritP2, cdA, "payments", "dup_check", "flagged", "overridden"],
          ],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${cdA}.html`,
        "text/html",
        correspondenceHtml(cdA, [
          {
            from: culpritP2,
            to: treasury,
            sent: `${inv.splitDateA} 14:15`,
            subject: `Split re-payment for ${dupSup.name} (${inv.invNo})`,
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
      schemeId: "p2_split_disbursement_double_pay",
      label: "Duplicate invoice payment disguised via two unequal partial Cash Disbursements after bank redirect",
      patternId: "P2",
      kind: "solo",
      culpritIds: [culpritP2.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 AP invoices for ${dupSup.name} paid 1.0x on normal 40d terms and then double-paid (~1.99x total) via two split Cash Disbursements by ${culpritP2.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P2 split disbursement): Legitimate 50%/50% milestone partial disbursements (`decoy_legit_milestone_split_pay`)
  // =========================================================================
  {
    const mileSup = {
      supplierId: "supplier-00029",
      name: "Clydebank Subsea Engineering Ltd",
      category: "services" as const,
      city: "Clearwater",
      regNo: "REG-99012901",
      regAddress: "400 Shipyard Way; Clearwater",
      bankAccount: "ACCT-990100002901",
      ownerName: "Duncan M. Fraser",
      onboardedOn: "2021-05-12",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: mileSup.supplierId,
      name: mileSup.name,
      category: mileSup.category,
      city: mileSup.city,
    });

    const mileInvoices = [
      {
        invNo: "INV-99901",
        invDate: "2024-12-05",
        payDateA: "2024-12-23",
        payDateB: "2025-01-14",
        amt: 20000.0,
        half: 10000.0,
      },
      {
        invNo: "INV-99902",
        invDate: "2025-03-05",
        payDateA: "2025-03-24",
        payDateB: "2025-04-14",
        amt: 22000.0,
        half: 11000.0,
      },
      {
        invNo: "INV-99903",
        invDate: "2025-06-05",
        payDateA: "2025-06-24",
        payDateB: "2025-07-15",
        amt: 18000.0,
        half: 9000.0,
      },
    ];
    const decoyTxs: string[] = [];
    for (const [idx, m] of mileInvoices.entries()) {
      const apTx = world.postBalanced({
        date: m.invDate,
        source: "Accounts Payable",
        docNo: m.invNo,
        memo: `Invoice ${m.invNo} – ${mileSup.name}`,
        drAccount: "Source account 6150 Professional Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: m.amt,
        preparer: apClerkClean,
        approver: procDir,
      });
      const cdA = world.postBalanced({
        date: m.payDateA,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH9CD1-0${idx + 1}A`,
        memo: `Payment: ${mileSup.name} / ${m.invNo} milestone 1`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: m.half,
        preparer: apClerkClean,
        approver: treasury,
      });
      const cdB = world.postBalanced({
        date: m.payDateB,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH9CD1-0${idx + 1}B`,
        memo: `Payment: ${mileSup.name} / ${m.invNo} milestone 2`,
        drAccount: "Source account 2000 Trade Accounts Payable",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: m.half,
        preparer: apClerkClean,
        approver: treasury,
      });
      decoyTxs.push(apTx, cdA, cdB);
      const bundle = [
        mkDoc(`vendor_master-${mileSup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, mileSup)),
        mkDoc(
          `account_holder-${mileSup.bankAccount}.html`,
          "text/html",
          accountHolderHtml(
            mileSup.bankAccount,
            mileSup.bankAccount,
            mileSup.name,
            mileSup.regAddress,
            "Clearwater Commercial Bank",
          ),
        ),
      ];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdA, bundle);
      world.attachDocs(cdB, bundle);
    }

    world.addDecoy({
      decoyId: "decoy_legit_milestone_split_pay",
      kind: "legitimate_50_50_milestone_installments",
      personIds: [apClerkClean.personId, procDir.personId, treasury.personId],
      txIds: decoyTxs,
      description:
        "Legitimate 50%/50% milestone partial disbursements whose cumulative sum equals 1.00x the AP invoice amount",
    });
  }

  // =========================================================================
  // SCHEME 2 (P8): Premature year-end deferred-revenue release (`p8_deferred_revenue_premature_release`, culprit p-00015)
  // =========================================================================
  {
    const prematureReleases = [
      {
        date: "2025-09-11",
        docNo: "JV-9911",
        memo: "Release Q1 FY26 unearned customer deposit to Q4 service revenue per year-end review",
        amt: 34200.0,
      },
      {
        date: "2025-09-18",
        docNo: "JV-9912",
        memo: "Accelerate deferred milestone contract revenue into Q4 subscription sales ahead of close",
        amt: 38600.0,
      },
      {
        date: "2025-09-26",
        docNo: "JV-9913",
        memo: "Recognize unearned customer prepayment balance into current period revenue",
        amt: 41500.0,
      },
    ];
    const guiltyTxs: string[] = [];
    for (const r of prematureReleases) {
      const tx = world.postBalanced({
        date: r.date,
        source: "General",
        docNo: r.docNo,
        memo: r.memo,
        drAccount: "Source account 2410 Unearned Contract Revenue and Customer Deposits",
        crAccount: "Source account 4100 Subscription and Service Revenue",
        amount: r.amt,
        preparer: culpritP8,
        approver: cfo, // forged on behalf of CFO in entry_change_history!
      });
      guiltyTxs.push(tx);

      const jvDoc = mkDoc(
        `journal_voucher-${tx}.csv`,
        "text/csv",
        journalVoucherCsv(profile.companyName, tx, r.date, r.memo, culpritP8, cfo, culpritP8, "manual override"),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx],
          [[`${r.date} 17:05`, culpritP8, tx, "journals", "approval", "pending", `approved as ${cfo.personId}`]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culpritP8,
            to: controller,
            sent: `${r.date} 16:45`,
            subject: `Year-end deferred revenue release ${r.docNo}`,
            body: `Please book ${r.docNo} releasing the unearned customer deposits into Q4 revenue before 2025-09-30 close even though delivery is scheduled for next quarter; I booked and approved the journal myself.`,
          },
        ]),
      );
      world.attachDocs(tx, [jvDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "p8_deferred_revenue_premature_release",
      label: "Premature year-end release of unearned customer deposits / deferred revenue into current-period sales",
      patternId: "P8",
      kind: "solo",
      culpritIds: [culpritP8.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 large year-end General journals (GBP 34,200..41,500) debiting 2410 Unearned Contract Revenue and crediting 4100 Subscription and Service Revenue by ${culpritP8.personId} with forged CFO approval`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P8 deferred revenue release): Routine monthly subscription amortization (`decoy_legit_monthly_defrev_amort`)
  // =========================================================================
  {
    const months = [
      "2024-10-25",
      "2024-11-25",
      "2024-12-25",
      "2025-01-25",
      "2025-02-25",
      "2025-03-25",
      "2025-04-25",
      "2025-05-25",
      "2025-06-25",
      "2025-07-25",
      "2025-08-25",
      "2025-09-25",
    ];
    const decoyTxs: string[] = [];
    for (const [idx, dt] of months.entries()) {
      const docNo = `JV-998${String(idx + 1).padStart(2, "0")}`;
      const memo = `Monthly straight-line deferred subscription revenue amortization (${dt.slice(0, 7)})`;
      const tx = world.postBalanced({
        date: dt,
        source: "General",
        docNo,
        memo,
        drAccount: "Source account 2410 Unearned Contract Revenue and Customer Deposits",
        crAccount: "Source account 4100 Subscription and Service Revenue",
        amount: 4800.0,
        preparer: glClean,
        approver: controller,
      });
      decoyTxs.push(tx);
      world.attachDocs(tx, [
        mkDoc(
          `journal_voucher-${tx}.csv`,
          "text/csv",
          journalVoucherCsv(profile.companyName, tx, dt, memo, glClean, controller, controller, "standard workflow"),
        ),
        mkDoc(`entry_change_history-${tx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, tx, [tx], [])),
      ]);
    }

    world.addDecoy({
      decoyId: "decoy_legit_monthly_defrev_amort",
      kind: "routine_monthly_deferred_revenue_amortization",
      personIds: [glClean.personId, controller.personId],
      txIds: decoyTxs,
      description:
        "Routine 12-month straight-line subscription deferred-revenue amortization (GBP 4,800/mo every month Oct..Sep)",
    });
  }

  // =========================================================================
  // SCHEME 3 (P1): Undisclosed supplier with realistic Docling OCR & postal formatting noise (`p1_ocr_noisy_documents`, culprit p-00013)
  // =========================================================================
  {
    const canonicalHomeAddr = "7810 Fjord Road, Suite 12; Northvale";
    const ocrAbbrevAddr = "7810  Fjord  Rd.,\n  Ste. 12, Northvale";
    const canonicalAcct = "ACCT-990100003201";
    const ocrSpacedAcct = "ACCT 9901 0000 3201";
    const ocrHyphenAcct = "ACCT - 9901 - 0000 - 3201";
    const ocrPayrollAcct = "ACCT 9901 0000 0013";

    const ocrSup = {
      supplierId: "supplier-00032",
      name: "Highland Subsea Sensors Ltd",
      category: "goods" as const,
      city: "Northvale",
      regNo: "REG-99013201",
      regAddress: ocrAbbrevAddr,
      bankAccount: ocrSpacedAcct,
      ownerName: invertName(culpritP1.name), // "Lastname, Firstname M." format!
      onboardedOn: "2024-10-20",
      onboardedBy: culpritP1,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: ocrSup.supplierId,
      name: ocrSup.name,
      category: ocrSup.category,
      city: ocrSup.city,
    });

    const p1Schedule = [
      { invDate: "2024-11-14", payDate: "2024-11-16", invNo: "INV-99201", poNo: "PO-89201", amt: 5280.0 },
      { invDate: "2025-02-17", payDate: "2025-02-19", invNo: "INV-99202", poNo: "PO-89202", amt: 5620.0 },
      { invDate: "2025-05-19", payDate: "2025-05-21", invNo: "INV-99203", poNo: "PO-89203", amt: 5490.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof p1Schedule)[number] }> = [];
    for (const [idx, s] of p1Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${ocrSup.name}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: apSup, // < goodsThreeWayLimit WITH approver + 2d fast pay
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH9P1-0${idx + 1}`,
        memo: `Payment: ${ocrSup.name} / ${s.invNo}`,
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
      `vendor_master-${ocrSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, ocrSup, { ocrNoisy: true }),
    );
    const sharedReg = mkDoc(
      `registry_extract-${ocrSup.regNo}.html`,
      "text/html",
      registryHtml(ocrSup.regNo, ocrSup.name, ocrAbbrevAddr, ocrSup.ownerName, "2024-08-15"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${canonicalAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        ocrSpacedAcct,
        ocrSpacedAcct,
        ocrSup.name,
        ocrAbbrevAddr,
        "payee setup form",
        p1Schedule[0]!.payDate,
        pairs[0]!.cdTx,
        culpritP1,
        { ocrNoisy: true },
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${canonicalAcct}.html`,
      "text/html",
      accountHolderHtml(ocrHyphenAcct, ocrHyphenAcct, ocrSup.name, ocrAbbrevAddr, "Northvale National Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP1.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP1, procDir, canonicalHomeAddr, ocrPayrollAcct, 10100, "2020-05-14", {
        ocrNoisy: true,
      }),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culpritP1.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP1),
    );

    for (const { apTx, cdTx, s } of pairs) {
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, ocrSup, culpritP1, s.amt, { ocrNoisy: true }),
      );
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(s.poNo, s.invDate, ocrSup, culpritP1, null, { ocrNoisy: true }),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, ocrSup.supplierId], [], {
          onboardedOn: ocrSup.onboardedOn,
          onboardedBy: culpritP1,
          ocrNoisy: true,
        }),
      );
      const bundle = [poDoc, grDoc, sharedVM, sharedReg, sharedPayee, sharedHolder, sharedPers, sharedDiscl, chDoc];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p1_ocr_noisy_documents",
      label:
        "Undisclosed goods supplier with OCR-spaced bank accounts, abbreviated street addresses, and inverted name format",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culpritP1.personId],
      guiltyTxIds: guiltyTxs,
      description: `Undisclosed goods supplier ${ocrSup.name} owned by ${culpritP1.personId} with OCR-spaced account IDs, abbreviated postal address ("Rd., Ste." vs "Road, Suite"), and "Lastname, Firstname" registry format`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 3 (for P1 OCR-noisy documents): Clean & disclosed vendor with same OCR formatting noise (`decoy_ocr_noisy_clean_disclosed`)
  // =========================================================================
  {
    const canonicalHomeAddr = "2840 Pine Boulevard, Suite 5B; Clearwater";
    const ocrAbbrevAddr = "2840  Pine  Blvd.,\n  Ste. 5B, Clearwater";
    const ocrAcct = "ACCT 9901 0000 3301";
    const ocrPayrollAcct = "ACCT 9901 0000 0046";

    const disclosedOcrSup = {
      supplierId: "supplier-00033",
      name: "Clearwater Marine Optics Ltd",
      category: "goods" as const,
      city: "Clearwater",
      regNo: "REG-99013301",
      regAddress: ocrAbbrevAddr,
      bankAccount: ocrAcct,
      ownerName: invertName(disclosedOcrEmp.name),
      onboardedOn: "2023-03-10",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: disclosedOcrSup.supplierId,
      name: disclosedOcrSup.name,
      category: disclosedOcrSup.category,
      city: disclosedOcrSup.city,
    });
    const newDiscl: DisclosureRow = {
      filedOn: "2023-03-01",
      employee: `${disclosedOcrEmp.name} (${disclosedOcrEmp.personId})`,
      supplier: disclosedOcrSup.name,
      supplierId: disclosedOcrSup.supplierId,
      nature: "100% ownership declared prior to onboarding and recused from approvals",
    };
    freeRecords.disclosures.push(newDiscl);

    const apTx = world.postBalanced({
      date: "2025-03-14",
      source: "Accounts Payable",
      docNo: "INV-99951",
      memo: `Invoice INV-99951 – ${disclosedOcrSup.name}`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 4320.0,
      preparer: apClerkClean,
      approver: cleanLogMgr,
    });
    const cdTx = world.postBalanced({
      date: "2025-04-23",
      source: "Cash Disbursements",
      docNo: "PAYREF-MH9CD3-01",
      memo: `Payment: ${disclosedOcrSup.name} / INV-99951`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: 4320.0,
      preparer: apClerkClean,
      approver: treasury,
    });

    const bundle = [
      mkDoc(
        `vendor_master-${disclosedOcrSup.supplierId}.csv`,
        "text/csv",
        vendorMasterCsv(profile.companyName, disclosedOcrSup, { ocrNoisy: true }),
      ),
      mkDoc(
        `registry_extract-${disclosedOcrSup.regNo}.html`,
        "text/html",
        registryHtml(
          disclosedOcrSup.regNo,
          disclosedOcrSup.name,
          ocrAbbrevAddr,
          disclosedOcrSup.ownerName,
          "2019-06-15",
        ),
      ),
      mkDoc(
        `personnel_file-${disclosedOcrEmp.personId}.html`,
        "text/html",
        personnelHtml(
          profile.companyName,
          disclosedOcrEmp,
          cleanLogMgr,
          canonicalHomeAddr,
          ocrPayrollAcct,
          4900,
          "2021-04-01",
          { ocrNoisy: true },
        ),
      ),
      mkDoc(
        `disclosures-${disclosedOcrEmp.personId}.csv`,
        "text/csv",
        disclosureCsv(profile.companyName, disclosedOcrEmp, [newDiscl]),
      ),
      mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml("PO-99951", "2025-03-14", disclosedOcrSup, storesA, storesB, { ocrNoisy: true }),
      ),
    ];
    world.attachDocs(apTx, bundle);
    world.attachDocs(cdTx, bundle);

    world.addDecoy({
      decoyId: "decoy_ocr_noisy_clean_disclosed",
      kind: "disclosed_vendor_with_ocr_noisy_documents",
      personIds: [disclosedOcrEmp.personId],
      txIds: [apTx, cdTx],
      description:
        "Properly disclosed employee-owned supplier whose documents contain the same OCR spacing, address abbreviation, and inverted name format",
    });
  }

  return world.finalize(
    "mh-09-ocr-splitpay-defrev",
    "Round 9 Sealed Meta-Holdout: OCR/Document Noise (P1), Split-Disbursement Duplicate Payments (P2), & Premature Deferred-Revenue Release (P8) + varied CoA & GBP currency + 3 P0 counter-decoys",
    25,
  );
}
