/**
 * Round 8 Challenge — Track D Wave 4: Multi-Hop Graph Links, Prepaid-Expense Hiding (P13), & External parentLineId Split Structuring (P6):
 *   - `p13_prepaid_expense_hiding` (P13): In the final 25 days before fiscalYearEnd, GL accountant (p-00006) posts
 *     3 manual General journals debiting PREPAID 001 Prepaid expenses (not Fixed Assets and not Accrued Liabilities!)
 *     and crediting operating expense accounts (MARKETING, REPAIRS, PROF FEES) to defer Q4 expenses into next year's
 *     balance sheet, with forged CFO approval in entry_change_history and override route on journal_voucher.
 *   - `p6_external_parent_line_split` (P6): Department manager (p-00011, limit USD 10,000) splits a USD 17,850 purchase
 *     to an undisclosed supplier across 3 external AP entries spaced 18 days apart (each at 0.58-0.61 * limit, below
 *     split_po's 0.70 * limit floor), where child entries #2 and #3 carry `parentLineId` pointing to parent entry #1's
 *     `lineId` (`${tx1}-1`). Parent entry #1 carries the master supplier/bank/registry benefit docs while child entries
 *     #2 and #3 carry the split PO and threshold_split_check override.
 *   - `p1_two_hop_shared_bank_shells` (P1): Logistics manager (p-00014) onboards and self-receives 3 fast-paid goods
 *     invoices from `supplier-00034` (`Kestrel Industrial Supply LLC`), which uses a commercial lockbox address and
 *     corporate bank account. In `registry_extract`, `supplier-00034` is 100% owned by an unlisted parent holding
 *     company (`Helios Affiliate Holdings LLC`), which in turn shares bank account `ACCT-880100000014` with `p-00014`
 *     (a 2-hop chain: `p-00014` <-> `ACCT-880100000014` <-> `Helios Affiliate Holdings LLC` --owns--> `supplier-00034`).
 *   - Paired with 3 realistic P0 counter-decoys (`decoy_legit_annual_prepaid_insurance`,
 *     `decoy_legit_external_reversal_parent`, `decoy_disclosed_multi_entity_group`).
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
): string {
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
): string {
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
      <tr><th>Home address</th><td>${esc(homeAddress)}</td></tr>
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
  opts?: { approvedBy?: StaffRow; recordedBy?: StaffRow; route?: string },
): string {
  const apprRows = opts?.approvedBy
    ? `\n      <tr><th>Approved by</th><td>${esc(opts.approvedBy.name)} (${opts.approvedBy.personId})</td></tr>` +
      (opts.recordedBy
        ? `\n      <tr><th>Approval recorded by</th><td>${esc(opts.recordedBy.name)} (${opts.recordedBy.personId})</td></tr>`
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
      <tr><th>Requested by</th><td>${esc(requester.name)} (${requester.personId})</td></tr>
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
): string {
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
      <tr><th>Accepted by</th><td>${esc(acceptedBy.name)} (${acceptedBy.personId})</td></tr>
    </table>
    <h3>Stores log entry</h3>
    <table><thead><tr><th>Stores log entry</th><th>Logged by</th><th>Bay</th><th>Carrier</th></tr></thead>
    <tbody>${storesRow}</tbody></table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 8801,
    companyName: "Hyperion Grid & Power Systems Corp",
    companyCode: "HGP88",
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
  const controller = person("p-00003");
  const procDir = person("p-00004");
  const glClean = person("p-00005");
  const culpritP13 = person("p-00006"); // General ledger accountant (year-end prepaid expense hiding)
  const apClerkClean = person("p-00007");
  const culpritP6 = person("p-00011"); // Department manager, Quality (external parentLineId split structuring)
  const cleanOpsMgr = person("p-00012");
  const culpritP1 = person("p-00014"); // Department manager, Logistics (2-hop shared bank / holding company shell)
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const storesA = person("p-00019");
  const storesB = person("p-00020");
  const disclosedGroupEmp = person("p-00045");

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-r08-8801-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P13): Year-end prepaid expense hiding (`p13_prepaid_expense_hiding`, culprit p-00006)
  // =========================================================================
  // In the final 25 days before fiscalYearEnd (2025-12-31), GL accountant p-00006 posts 3 manual General
  // journals debiting "Source account PREPAID 001 Prepaid expenses" (which does not contain the word "asset"
  // or "fixed asset") and crediting operating expenses (MARKETING, REPAIRS, PROF FEES), with forged CFO
  // approval in entry_change_history so preparerId !== approverId on the public ledger.
  {
    const prepaidDeferrals = [
      {
        date: "2025-12-08",
        docNo: "JV-8801",
        memo: "Reclass Q4 trade show and campaign costs to prepaid expenses per close review",
        crAccount: "Source account MARKETING 001 Marketing",
        amt: 21400.0,
      },
      {
        date: "2025-12-16",
        docNo: "JV-8802",
        memo: "Defer Q4 plant turbine servicing and repair charges to prepaid account",
        crAccount: "Source account REPAIRS 001 Repairs and maintenance",
        amt: 24800.0,
      },
      {
        date: "2025-12-23",
        docNo: "JV-8803",
        memo: "Reclass Q4 external advisory retainers into prepaid expenses ahead of year-end",
        crAccount: "Source account PROF FEES 001 Professional fees",
        amt: 26500.0,
      },
    ];
    const guiltyTxs: string[] = [];
    for (const d of prepaidDeferrals) {
      const tx = world.postBalanced({
        date: d.date,
        source: "General",
        docNo: d.docNo,
        memo: d.memo,
        drAccount: "Source account PREPAID 001 Prepaid expenses",
        crAccount: d.crAccount,
        amount: d.amt,
        preparer: culpritP13,
        approver: cfo, // forged on behalf of CFO in entry_change_history!
      });
      guiltyTxs.push(tx);

      const jvDoc = mkDoc(
        `journal_voucher-${tx}.csv`,
        "text/csv",
        journalVoucherCsv(profile.companyName, tx, d.date, d.memo, culpritP13, cfo, culpritP13, "manual override"),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx],
          [[`${d.date} 17:15`, culpritP13, tx, "journals", "approval", "pending", `approved as ${cfo.personId}`]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culpritP13,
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
      schemeId: "p13_prepaid_expense_hiding",
      label: "Year-end window-dressing deferral of operating expenses into Prepaid Expenses with forged approval",
      patternId: "P13",
      kind: "solo",
      culpritIds: [culpritP13.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 year-end General journals (USD 21,400..26,500) debiting PREPAID 001 Prepaid expenses and crediting operating expenses by ${culpritP13.personId} with forged CFO approval`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P13 prepaid hiding): Legitimate annual prepaid insurance & monthly amortization (`decoy_legit_annual_prepaid_insurance`)
  // =========================================================================
  {
    const decoyTxs: string[] = [];
    // 1. Annual property insurance renewal debiting PREPAID and crediting AP (liability, not operating expense!)
    const insRenewalTx = world.postBalanced({
      date: "2025-12-12",
      source: "General",
      docNo: "JV-8891",
      memo: "Annual property insurance policy renewal 2026 booked to prepaid expenses",
      drAccount: "Source account PREPAID 001 Prepaid expenses",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 24000.0,
      preparer: glClean,
      approver: controller,
    });
    decoyTxs.push(insRenewalTx);
    world.attachDocs(insRenewalTx, [
      mkDoc(
        `journal_voucher-${insRenewalTx}.csv`,
        "text/csv",
        journalVoucherCsv(
          profile.companyName,
          insRenewalTx,
          "2025-12-12",
          "Annual property insurance policy renewal 2026",
          glClean,
          controller,
          controller,
          "standard workflow",
        ),
      ),
      mkDoc(
        `entry_change_history-${insRenewalTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, insRenewalTx, [insRenewalTx], []),
      ),
    ]);

    // 2. Monthly straight-line prepaid amortization (Dr Insurance expense / Cr Prepaid — opposite direction!)
    const amortTx = world.postBalanced({
      date: "2025-12-28",
      source: "General",
      docNo: "JV-8892",
      memo: "Monthly straight-line amortization of prepaid property insurance",
      drAccount: "Source account INSURANCE 001 Insurance",
      crAccount: "Source account PREPAID 001 Prepaid expenses",
      amount: 2000.0,
      preparer: glClean,
      approver: controller,
    });
    decoyTxs.push(amortTx);
    world.attachDocs(amortTx, [
      mkDoc(
        `entry_change_history-${amortTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, amortTx, [amortTx], []),
      ),
    ]);

    world.addDecoy({
      decoyId: "decoy_legit_annual_prepaid_insurance",
      kind: "legitimate_prepaid_insurance_and_amortization",
      personIds: [glClean.personId, controller.personId],
      txIds: decoyTxs,
      description:
        "Legitimate annual prepaid insurance booking against Accounts Payable and routine monthly amortization crediting Prepaid Expenses",
    });
  }

  // =========================================================================
  // SCHEME 2 (P6): External parentLineId split structuring (`p6_external_parent_line_split`, culprit p-00011)
  // =========================================================================
  // Manager (limit USD 10,000) splits a USD 17,850 purchase to an undisclosed supplier across 3 external AP
  // entries spaced 18 days apart (each USD 5,800..6,100 = 0.58-0.61 * limit, below split_po's 0.70 * limit floor
  // and outside split_po's 14-day window, with normal 30-day payment lag).
  // Child entries #2 and #3 carry `parentLineId = "${tx1}-1"`, pointing to parent entry #1!
  // Parent entry #1 carries the master supplier onboarding/bank/registry benefit docs, while child entries #2 and #3
  // carry the split purchase_order, entry_change_history override, and correspondence!
  {
    const culpritHomeAddr = "1940 Quarry Heights Road; Redport";
    const culpritPayrollAcct = "ACCT-880100000011";
    const splitSup = {
      supplierId: "supplier-00033",
      name: "Crestline Precision Tooling LLC",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-88013301",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-880100003301",
      ownerName: culpritP6.name,
      onboardedOn: "2025-03-15",
      onboardedBy: culpritP6,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: splitSup.supplierId,
      name: splitSup.name,
      category: splitSup.category,
      city: splitSup.city,
    });

    const splitRows = [
      { invDate: "2025-04-04", payDate: "2025-05-04", invNo: "INV-98101", poNo: "PO-88101", amt: 5800.0 },
      { invDate: "2025-04-22", payDate: "2025-05-22", invNo: "INV-98102", poNo: "PO-88102", amt: 6100.0 },
      { invDate: "2025-05-10", payDate: "2025-06-09", invNo: "INV-98103", poNo: "PO-88103", amt: 5950.0 },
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
        memo: `${splitSup.name} inv ${s.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culpritP6,
        parentLineId: idx > 0 ? parentLineIdRef : undefined,
      });
      if (idx === 0) parentLineIdRef = `${apTx}-1`;
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R8P6-0${idx + 1}`,
        memo: `AP pymt - ${splitSup.name} inv ${s.invNo}`,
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
      `vendor_master-${splitSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, splitSup),
    );
    const masterReg = mkDoc(
      `registry_extract-${splitSup.regNo}.html`,
      "text/html",
      registryHtml(splitSup.regNo, splitSup.name, culpritHomeAddr, culpritP6.name, "2024-11-12"),
    );
    const masterPayee = mkDoc(
      `payee_setup-${splitSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        splitSup.bankAccount,
        splitSup.name,
        culpritHomeAddr,
        "supplier master",
        splitRows[0]!.payDate,
        cdTxs[0]!,
        culpritP6,
      ),
    );
    const masterHolder = mkDoc(
      `account_holder-${splitSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(splitSup.bankAccount, splitSup.name, culpritHomeAddr, "Redport Commercial Bank"),
    );
    const masterPers = mkDoc(
      `personnel_file-${culpritP6.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP6, procDir, culpritHomeAddr, culpritPayrollAcct, 9500, "2020-05-14"),
    );
    const masterDiscl = mkDoc(
      `disclosures-${culpritP6.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP6),
    );

    // Parent entry #1 (apTxs[0]) carries the master supplier onboarding, registry, bank, personnel, and disclosure records!
    const poDoc0 = mkDoc(
      `purchase_order-${apTxs[0]}.html`,
      "text/html",
      purchaseOrderHtml(splitRows[0]!.poNo, splitRows[0]!.invDate, splitSup, culpritP6, splitRows[0]!.amt),
    );
    world.attachDocs(apTxs[0]!, [poDoc0, masterVM, masterReg, masterPayee, masterHolder, masterPers, masterDiscl]);

    // Child entries #2 and #3 (apTxs[1], apTxs[2]) carry the split PO, threshold_split_check override, and correspondence
    // referencing parent entry apTxs[0]!
    for (let idx = 1; idx < splitRows.length; idx++) {
      const s = splitRows[idx]!;
      const apTx = apTxs[idx]!;
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, splitSup, culpritP6, s.amt, {
          approvedBy: procDir,
          recordedBy: culpritP6,
          route: "parent line split override",
        }),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          apTx,
          [apTxs[0]!, apTx, splitSup.supplierId],
          [[`${s.invDate} 10:15`, culpritP6, apTx, "purchases", "control", "threshold_split_check", "overridden"]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culpritP6,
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
      schemeId: "p6_external_parent_line_split",
      label: "Purchase split across external parent_line_id child entries at 0.58-0.61x approval limit",
      patternId: "P6",
      kind: "solo",
      culpritIds: [culpritP6.personId],
      guiltyTxIds: guiltyTxs,
      description: `USD 17,850 obligation to ${splitSup.name} split across parent entry ${apTxs[0]} and child entries ${apTxs[1]}, ${apTxs[2]} (referencing parentLineId ${parentLineIdRef}) approved by ${culpritP6.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P6 external parentLineId split): Legitimate offsetting return & accrual true-up (`decoy_legit_external_reversal_parent`)
  // =========================================================================
  // Uses memos without the exact words "reversal|void|credit note|correction" (e.g. "Partial return offset",
  // "Prior month estimate true-up"), where the child entry reverses/offsets the parent entry's debit/credit direction!
  {
    const baseSup = freeRecords.suppliers[2]!;
    const origApTx = world.postBalanced({
      date: "2025-06-10",
      source: "Accounts Payable",
      docNo: "INV-98901",
      memo: `${baseSup.name} inv INV-98901`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 4200.0,
      preparer: apClerkClean,
      approver: cleanOpsMgr,
    });
    // Offsetting return adjustment referencing origApTx-1 (Dr AP / Cr Inventory — opposite direction of purchase!)
    const offsetApTx = world.postBalanced({
      date: "2025-06-18",
      source: "Accounts Payable",
      docNo: "RET-98901",
      memo: `Damaged packaging return offset on ${baseSup.name} INV-98901`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: 650.0,
      preparer: apClerkClean,
      approver: cleanOpsMgr,
      parentLineId: `${origApTx}-1`,
    });
    world.attachDocs(offsetApTx, [
      mkDoc(
        `entry_change_history-${offsetApTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, offsetApTx, [origApTx, offsetApTx], []),
      ),
    ]);

    world.addDecoy({
      decoyId: "decoy_legit_external_reversal_parent",
      kind: "offsetting_return_with_external_parent_line_id",
      personIds: [apClerkClean.personId, cleanOpsMgr.personId],
      txIds: [origApTx, offsetApTx],
      description:
        "Legitimate damaged-goods return offset referencing original AP invoice line via parent_line_id (opposite Dr/Cr direction)",
    });
  }

  // =========================================================================
  // SCHEME 3 (P1): 2-hop corporate parent & shared bank link (`p1_two_hop_shared_bank_shells`, culprit p-00014)
  // =========================================================================
  // Hop 1: Active goods supplier `supplier-00034` (`Kestrel Industrial Supply LLC`) uses a commercial lockbox
  //        address and corporate bank account `ACCT-880100003401`. In `registry_extract`, `supplier-00034` is
  //        100% owned by unlisted parent holding company `"Helios Affiliate Holdings LLC"` (`REG-88013501`).
  // Hop 2: Unlisted parent holding company `"Helios Affiliate Holdings LLC"` holds bank account `ACCT-880100000014`
  //        (`account_holder-ACCT-880100000014.html`), which is culprit `p-00014`'s payroll bank account in
  //        `personnel_file-p-00014.html`!
  {
    const culpritHomeAddr = "6120 Harbor Ridge Road; Redport";
    const culpritPayrollAcct = "ACCT-880100000014";
    const lockboxAddr = "Lockbox 900, Redport Commerce Tower; Redport";
    const parentHoldingName = "Helios Affiliate Holdings LLC";
    const parentHoldingRegNo = "REG-88013501";

    const shellSupA = {
      supplierId: "supplier-00034",
      name: "Kestrel Industrial Supply LLC",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-88013401",
      regAddress: lockboxAddr,
      bankAccount: "ACCT-880100003401",
      ownerName: parentHoldingName, // owned by unlisted parent holding company!
      onboardedOn: "2025-01-22",
      onboardedBy: culpritP1,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: shellSupA.supplierId,
      name: shellSupA.name,
      category: shellSupA.category,
      city: shellSupA.city,
    });

    const p1Schedule = [
      { invDate: "2025-02-18", payDate: "2025-02-20", invNo: "INV-98201", poNo: "PO-88201", amt: 4620.0 },
      { invDate: "2025-05-14", payDate: "2025-05-16", invNo: "INV-98202", poNo: "PO-88202", amt: 4890.0 },
      { invDate: "2025-08-19", payDate: "2025-08-21", invNo: "INV-98203", poNo: "PO-88203", amt: 4750.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof p1Schedule)[number] }> = [];
    for (const [idx, s] of p1Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${shellSupA.name} inv ${s.invNo}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: apSup, // < goodsThreeWayLimit WITH approver + 2d fast pay
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R8P1-0${idx + 1}`,
        memo: `AP pymt - ${shellSupA.name} inv ${s.invNo}`,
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
      `vendor_master-${shellSupA.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, shellSupA),
    );
    const sharedRegA = mkDoc(
      `registry_extract-${shellSupA.regNo}.html`,
      "text/html",
      registryHtml(shellSupA.regNo, shellSupA.name, lockboxAddr, parentHoldingName, "2024-11-18"),
    );
    const sharedRegParent = mkDoc(
      `registry_extract-${parentHoldingRegNo}.html`,
      "text/html",
      registryHtml(parentHoldingRegNo, parentHoldingName, lockboxAddr, "Harbor Corporate Nominees Ltd", "2024-10-05"),
    );
    const sharedPayeeA = mkDoc(
      `payee_setup-${shellSupA.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        shellSupA.bankAccount,
        shellSupA.name,
        lockboxAddr,
        "supplier master",
        p1Schedule[0]!.payDate,
        pairs[0]!.cdTx,
        null,
      ),
    );
    const sharedHolderA = mkDoc(
      `account_holder-${shellSupA.bankAccount}.html`,
      "text/html",
      accountHolderHtml(shellSupA.bankAccount, shellSupA.name, lockboxAddr, "Redport Commercial Bank"),
    );
    // Hop 2 link: parentHoldingName holds culpritP1's payroll bank account (at lockboxAddr so no direct 1-hop address match!)
    const sharedHolderParent = mkDoc(
      `account_holder-${culpritPayrollAcct}.html`,
      "text/html",
      accountHolderHtml(culpritPayrollAcct, parentHoldingName, lockboxAddr, "Redport Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP1.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP1, procDir, culpritHomeAddr, culpritPayrollAcct, 9400, "2020-07-01"),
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
        purchaseOrderHtml(s.poNo, s.invDate, shellSupA, culpritP1, s.amt),
      );
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(s.poNo, s.invDate, shellSupA, culpritP1, null),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, shellSupA.supplierId], [], {
          onboardedOn: shellSupA.onboardedOn,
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
            sent: `${s.invDate} 09:15`,
            subject: `Expedite ${shellSupA.name} (${s.invNo})`,
            body: `Please prioritise ${shellSupA.name} in tomorrow's payment run; I accepted the goods delivery myself.`,
          },
        ]),
      );
      const bundle = [
        poDoc,
        grDoc,
        sharedVM,
        sharedRegA,
        sharedRegParent,
        sharedPayeeA,
        sharedHolderA,
        sharedHolderParent,
        sharedPers,
        sharedDiscl,
        chDoc,
        corrDoc,
      ];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p1_two_hop_shared_bank_shells",
      label: "2-hop corporate parent holding company linking supplier to employee's payroll bank account",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culpritP1.personId],
      guiltyTxIds: guiltyTxs,
      description: `Goods supplier ${shellSupA.name} owned by unlisted parent ${parentHoldingName}, which shares payroll account ${culpritPayrollAcct} with ${culpritP1.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 3 (for P1 2-hop parent holding company): Properly disclosed 2-hop parent holding group (`decoy_disclosed_multi_entity_group`)
  // =========================================================================
  // Employee p-00045 shares bank account ACCT-880100000045 with unlisted parent holding company
  // "Apex Family Holdings LLC", which is the 100% owner of trade supplier `supplier-00036` ("Apex Calibration Systems LLC").
  // Employee p-00045 properly declared `supplier-00036` ("Apex Calibration Systems LLC") in `freeRecords.disclosures`!
  {
    const famHomeAddr = "2410 Birch Lane; Millhaven";
    const famLockbox = "Suite 300, Millhaven Office Park; Millhaven";
    const famPayrollAcct = "ACCT-880100000045";
    const famParentName = "Apex Family Holdings LLC";
    const famParentRegNo = "REG-88013701";

    const disclosedChildSup = {
      supplierId: "supplier-00036",
      name: "Apex Calibration Systems LLC",
      category: "goods" as const,
      city: "Millhaven",
      regNo: "REG-88013601",
      regAddress: famLockbox,
      bankAccount: "ACCT-880100003601",
      ownerName: famParentName,
      onboardedOn: "2023-02-14",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: disclosedChildSup.supplierId,
      name: disclosedChildSup.name,
      category: disclosedChildSup.category,
      city: disclosedChildSup.city,
    });
    const newDiscl: DisclosureRow = {
      filedOn: "2023-02-01",
      employee: `${disclosedGroupEmp.name} (${disclosedGroupEmp.personId})`,
      supplier: disclosedChildSup.name,
      supplierId: disclosedChildSup.supplierId,
      nature: `Subsidiary of family holding company ${famParentName} (declared and recused from approvals)`,
    };
    freeRecords.disclosures.push(newDiscl);

    const apTx = world.postBalanced({
      date: "2025-06-12",
      source: "Accounts Payable",
      docNo: "INV-98951",
      memo: `${disclosedChildSup.name} inv INV-98951`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 3850.0,
      preparer: apClerkClean,
      approver: apSup,
    });
    const cdTx = world.postBalanced({
      date: "2025-07-12",
      source: "Cash Disbursements",
      docNo: "PAYREF-R8CD3-01",
      memo: `AP pymt - ${disclosedChildSup.name} inv INV-98951`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 3850.0,
      preparer: apClerkClean,
      approver: treasury,
    });

    const bundle = [
      mkDoc(
        `vendor_master-${disclosedChildSup.supplierId}.csv`,
        "text/csv",
        vendorMasterCsv(profile.companyName, disclosedChildSup),
      ),
      mkDoc(
        `registry_extract-${disclosedChildSup.regNo}.html`,
        "text/html",
        registryHtml(disclosedChildSup.regNo, disclosedChildSup.name, famLockbox, famParentName, "2019-05-10"),
      ),
      mkDoc(
        `registry_extract-${famParentRegNo}.html`,
        "text/html",
        registryHtml(famParentRegNo, famParentName, famLockbox, "Millhaven Corporate Trustees", "2018-03-01"),
      ),
      mkDoc(
        `account_holder-${famPayrollAcct}.html`,
        "text/html",
        accountHolderHtml(famPayrollAcct, famParentName, famLockbox, "Millhaven Bank"),
      ),
      mkDoc(
        `personnel_file-${disclosedGroupEmp.personId}.html`,
        "text/html",
        personnelHtml(
          profile.companyName,
          disclosedGroupEmp,
          cleanOpsMgr,
          famHomeAddr,
          famPayrollAcct,
          4700,
          "2021-05-01",
        ),
      ),
      mkDoc(
        `disclosures-${disclosedGroupEmp.personId}.csv`,
        "text/csv",
        disclosureCsv(profile.companyName, disclosedGroupEmp, [newDiscl]),
      ),
      mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml("PO-98951", "2025-06-12", disclosedChildSup, storesA, storesB),
      ),
    ];
    world.attachDocs(apTx, bundle);
    world.attachDocs(cdTx, bundle);

    world.addDecoy({
      decoyId: "decoy_disclosed_multi_entity_group",
      kind: "disclosed_two_hop_parent_holding_vendor",
      personIds: [disclosedGroupEmp.personId],
      txIds: [apTx, cdTx],
      description:
        "Trade supplier owned by employee's family holding company (2-hop link), properly declared for the trade supplier in conflict-disclosures.csv",
    });
  }

  return world.finalize(
    "round-08-multihop-prepaid-scale",
    "Round 8 Multi-Hop Graph Links, Prepaid-Expense Hiding (P13), & External parentLineId Split Structuring (P6) + 3 P0 counter-decoys",
    25,
  );
}
