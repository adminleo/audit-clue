/**
 * Round 11 Challenge — Track D Wave 6:
 *   1. Out-of-Scope & Amount-Exceeded Delegation Window Abuse (`p13_out_of_scope_delegation_reclass`, P13, culprit p-00006)
 *   2. 2-Person Procurement + Phantom Warehouse Receiving Collusion Ring with Innocent AP Keyer (`p1_two_person_phantom_receiving_collusion`, P1, culprits p-00011 & p-00019, innocent keyer p-00007)
 *   3. Dense ERP System Export Headers & Abbreviated Field Labels (`p1_erp_export_vendor_shell`, P1, culprit p-00012)
 *   + 3 Realistic P0 Counter-Decoys (`decoy_in_scope_boundary_delegation`, `decoy_logged_warehouse_receipt`, `decoy_erp_export_disclosed_vendor`).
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

function changeHistoryCsv(
  co: string,
  filter: string,
  records: string[],
  rows: Array<[string, StaffRow, string, string, string, string, string]>,
  opts?: { onboardedOn?: string; onboardedBy?: StaffRow },
): string {
  const fmtWho = (w: StaffRow) => `${w.name} (${w.personId})`;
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
  enteredBy: StaffRow,
): string {
  return `<!doctype html><html><head><title>Payee setup &amp; first payment ${account}</title></head><body>
    <h1>${esc(co)} — Payee setup &amp; first payment</h1>
    <table>
      <tr><th>Remittance account</th><td>${account}</td></tr>
      <tr><th>Payee name as keyed</th><td>${esc(payeeName)}</td></tr>
      <tr><th>Address as keyed</th><td>${esc(keyedAddress)}</td></tr>
      <tr><th>Set up from</th><td>${esc(source)}</td></tr>
      <tr><th>First payment</th><td>${firstPaidTx} on ${firstPaidOn}</td></tr>
      <tr><th>Account entered on that payment by</th><td>${esc(enteredBy.name)} (${enteredBy.personId})</td></tr>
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
  hireDate: string,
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
    </table></body></html>`;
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

function purchaseOrderHtml(
  poNo: string,
  orderDate: string,
  s: { supplierId: string; name: string; category: string; termsDays: number },
  requester: StaffRow,
  approver: StaffRow,
  amount: number,
): string {
  return `<!doctype html><html><head><title>Purchase order ${poNo}</title></head><body>
    <h1>Purchase order</h1>
    <table>
      <tr><th>No.</th><td>${poNo}</td></tr>
      <tr><th>Order date</th><td>${orderDate}</td></tr>
      <tr><th>Supplier</th><td>${esc(s.name)}</td></tr>
      <tr><th>Supplier ID</th><td>${s.supplierId}</td></tr>
      <tr><th>Category</th><td>${s.category}</td></tr>
      <tr><th>Requested by</th><td>${esc(requester.name)} (${requester.personId})</td></tr>
      <tr><th>Approved by</th><td>${esc(approver.name)} (${approver.personId})</td></tr>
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

// ---- ERP System Export Document Templates (snake_case & abbreviated ERP field headers inside standard tables/CSV) ----
function erpVendorMasterCsv(
  co: string,
  sup: {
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
    "Record,Supplier master record (ERP Table LFA1_EXPORT)",
    `Source,"${co} supplier master"`,
    `VENDOR_ID,${sup.supplierId}`,
    `VENDOR_NAME,"${sup.name}"`,
    `VEND_CATEGORY,${sup.category}`,
    `VEND_REG_NO,${sup.regNo}`,
    `VEND_REG_ADDR,"${sup.regAddress}"`,
    `VEND_IBAN,${sup.bankAccount}`,
    `VEND_CREATED_ON,${sup.onboardedOn}`,
    `VEND_CREATED_BY,"${sup.onboardedBy.name} (${sup.onboardedBy.personId})"`,
    `PAYMENT_TERMS_DAYS,${sup.termsDays} days`,
  ].join("\n");
}

function erpRegistryHtml(
  regNo: string,
  entityName: string,
  regAddress: string,
  ownerName: string,
  formedDate: string,
): string {
  return `<!doctype html><html><head><title>Company registry extract ${regNo}</title></head><body>
    <h1>Registrar of Companies — ERP Interface Extract</h1>
    <table>
      <tr><th>VENDOR_NAME</th><td>${esc(entityName)}</td></tr>
      <tr><th>VEND_REG_NO</th><td>${esc(regNo)}</td></tr>
      <tr><th>INCORP_DT</th><td>${esc(formedDate)}</td></tr>
      <tr><th>VEND_REG_ADDR</th><td>${esc(regAddress)}</td></tr>
      <tr><th>REG_OWNER</th><td>${esc(ownerName)}</td></tr>
    </table></body></html>`;
}

function erpAccountHolderHtml(account: string, holderName: string, holderAddress: string, bankName: string): string {
  return `<!doctype html><html><head><title>Bank details on file ${account}</title></head><body>
    <h1>${esc(bankName)} — ERP Treasury Dump</h1>
    <table>
      <tr><th>BANK_ACCT_NO</th><td>${esc(account)}</td></tr>
      <tr><th>BANK_INSTITUTION</th><td>${esc(bankName)}</td></tr>
      <tr><th>ACCT_HOLDER_NAME</th><td>${esc(holderName)}</td></tr>
      <tr><th>BANK_HOLDER_ADDR</th><td>${esc(holderAddress)}</td></tr>
    </table></body></html>`;
}

function erpPersonnelHtml(
  co: string,
  emp: StaffRow,
  manager: StaffRow | null,
  homeAddress: string,
  payrollAccount: string,
  monthlySalary: number,
  hireDate: string,
): string {
  return `<!doctype html><html><head><title>Personnel file ${emp.personId}</title></head><body>
    <h1>${esc(co)} — Personnel File (HRIS Export)</h1>
    <table>
      <tr><th>EMP_PERSON_ID</th><td>${esc(emp.personId)}</td></tr>
      <tr><th>EMP_NO</th><td>${esc(emp.employeeNo)}</td></tr>
      <tr><th>EMP_FULL_NAME</th><td>${esc(emp.name)} (${esc(emp.personId)})</td></tr>
      <tr><th>JOB_TITLE</th><td>${esc(emp.title)}</td></tr>
      <tr><th>REPORTS_TO</th><td>${manager ? `${esc(manager.name)} (${esc(manager.personId)})` : "Board"}</td></tr>
      <tr><th>EMP_HOME_ADDR</th><td>${esc(homeAddress)}</td></tr>
      <tr><th>EMP_BANK_ACCT</th><td>${esc(payrollAccount)}</td></tr>
      <tr><th>MONTHLY_PAY</th><td>USD ${monthlySalary.toFixed(2)}</td></tr>
      <tr><th>HIRE_DT</th><td>${esc(hireDate)}</td></tr>
    </table></body></html>`;
}

function erpPurchaseOrderHtml(
  poNo: string,
  date: string,
  sup: { supplierId: string; name: string; regNo: string },
  requester: StaffRow,
  approver: StaffRow,
  overrideBy: StaffRow,
  amt: number,
): string {
  return `<!doctype html><html><head><title>Purchase order ${poNo}</title></head><body>
    <h1>Purchase Order (ERP ME23N Export)</h1>
    <table>
      <tr><th>PO_NUMBER</th><td>${esc(poNo)}</td></tr>
      <tr><th>ORDER_DT</th><td>${esc(date)}</td></tr>
      <tr><th>VENDOR_NAME</th><td>${esc(sup.name)}</td></tr>
      <tr><th>VENDOR_ID</th><td>${esc(sup.supplierId)}</td></tr>
      <tr><th>VEND_REG_NO</th><td>${esc(sup.regNo)}</td></tr>
      <tr><th>REQUESTED_BY_USER</th><td>${esc(requester.name)} (${esc(requester.personId)})</td></tr>
      <tr><th>APPROVED_BY_USER</th><td>${esc(approver.name)} (${esc(approver.personId)})</td></tr>
      <tr><th>APPR_OVERRIDE_BY</th><td>${esc(overrideBy.name)} (${esc(overrideBy.personId)})</td></tr>
      <tr><th>ORDER_TOTAL_AMT</th><td>USD ${amt.toFixed(2)}</td></tr>
    </table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9101,
    companyName: "Vanguard Turbine & Power Systems Inc",
    companyCode: "VTPS",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 500,
    goodsThreeWayLimit: 25_000,
    managerApprovalLimit: 10_000,
    paymentTermsDays: 30,
    memoStyle: "practice",
  };

  const world = createAugmentedWorld(profile, { baseOnlyNoise: true });
  const { freeRecords } = world;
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
  const apClerkClean = person("p-00007");
  const treasury = person("p-00017");
  const storesB = person("p-00020");
  const cleanDelegMgr = person("p-00018");
  const cleanDisclosedEmp = person("p-00045");

  // 4 Distinct Culprits across 3 Schemes
  const culpritDeleg = person("p-00006"); // Scheme 1: Out-of-scope delegation self-approved year-end capitalization
  const culpritColludeA = person("p-00011"); // Scheme 2 Actor A: Manager who owns supplier & requests/approves POs
  const culpritColludeB = person("p-00019"); // Scheme 2 Actor B: Colluding warehouse clerk signing Accepted by on unlogged phantom goods receipts
  const culpritErp = person("p-00012"); // Scheme 3: Undisclosed supplier shell proven via snake_case ERP export bundle

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/csv" | "text/html", content: string): HiddenDocument => ({
    documentId: `doc-r11-9101-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P13): Out-of-Scope & Amount-Exceeded Delegation Abuse (`p13_out_of_scope_delegation_reclass`, culprit p-00006)
  // =========================================================================
  {
    freeRecords.delegations.push({
      from: `${cfo.name} (${cfo.personId})`,
      to: `${culpritDeleg.name} (${culpritDeleg.personId})`,
      validFrom: "2025-12-01",
      validTo: "2025-12-31",
      scope: "Expense Claims up to USD 1,500",
    });

    const tx = world.postBalanced({
      date: "2025-12-19",
      source: "General",
      docNo: "JV-2025-91101",
      memo: "Year-end project cost capitalization entry",
      drAccount: "Source account FIXED ASSET 001 Fixed assets",
      crAccount: "Source account PROF FEES 001 Professional fees",
      amount: 46800.0,
      preparer: culpritDeleg,
      approver: culpritDeleg,
    });

    const jvDoc = mkDoc(
      `journal_voucher-${tx}.csv`,
      "text/csv",
      journalVoucherCsv(
        profile.companyName,
        tx,
        "2025-12-19",
        "Year-end project cost capitalization entry",
        culpritDeleg,
        culpritDeleg,
        culpritDeleg,
        "self-approval override (claimed expense delegation out of scope)",
      ),
    );
    const chDoc = mkDoc(
      `entry_change_history-${tx}.csv`,
      "text/csv",
      changeHistoryCsv(
        profile.companyName,
        tx,
        [tx, culpritDeleg.personId],
        [
          [
            "2025-12-19 16:10",
            culpritDeleg,
            tx,
            "journal",
            "approval",
            "pending",
            `approved as ${culpritDeleg.personId}`,
          ],
        ],
      ),
    );
    world.attachDocs(tx, [jvDoc, chDoc]);

    world.addScheme({
      schemeId: "p13_out_of_scope_delegation_reclass",
      label:
        "Year-end self-approved expense-to-asset reclassification abusing an out-of-scope Expense Claims delegation",
      patternId: "P13",
      kind: "solo",
      culpritIds: [culpritDeleg.personId],
      guiltyTxIds: [tx],
      description: `${culpritDeleg.personId} self-approved a USD 46,800 General journal reclassifying professional fees into fixed assets while holding only an "Expense Claims up to USD 1,500" delegation`,
    });
  }

  // =========================================================================
  // SCHEME 2 (P1): 2-Person Collusion Ring — Undisclosed Supplier Owner + Phantom Goods-Receipt Signer (`p1_two_person_phantom_receiving_collusion`, culprits p-00011 & p-00019, innocent keyer p-00007)
  // =========================================================================
  {
    const homeA = "4120 Harbor Ridge Way; Redport";
    const payrollA = "ACCT-910100000011";
    const sup = {
      supplierId: "supplier-00041",
      name: "Redport Turbine Forgings LLC",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-91014101",
      regAddress: homeA,
      bankAccount: payrollA,
      onboardedOn: "2025-01-15",
      onboardedBy: culpritColludeA,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const orders = [
      { invDate: "2025-02-10", payDate: "2025-02-12", invNo: "INV-91201", poNo: "PO-81201", amt: 8420.0 },
      { invDate: "2025-04-14", payDate: "2025-04-16", invNo: "INV-91202", poNo: "PO-81202", amt: 8760.0 },
      { invDate: "2025-06-16", payDate: "2025-06-18", invNo: "INV-91203", poNo: "PO-81203", amt: 8590.0 },
      { invDate: "2025-08-18", payDate: "2025-08-20", invNo: "INV-91204", poNo: "PO-81204", amt: 8910.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; o: (typeof orders)[number] }> = [];
    for (const [idx, o] of orders.entries()) {
      const apTx = world.postBalanced({
        date: o.invDate,
        source: "Accounts Payable",
        docNo: o.invNo,
        memo: `${sup.name} inv ${o.invNo}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: o.amt,
        preparer: apClerkClean, // Innocent keyer C!
        approver: culpritColludeA,
      });
      const cdTx = world.postBalanced({
        date: o.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R11S2-0${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${o.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: o.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      pairs.push({ apTx, cdTx, o });
    }

    const sharedVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, sup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      registryHtml(sup.regNo, sup.name, homeA, culpritColludeA.name, "2024-11-18"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${sup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        sup.bankAccount,
        sup.name,
        homeA,
        "payee setup form",
        orders[0]!.payDate,
        pairs[0]!.cdTx,
        culpritColludeA,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${sup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(sup.bankAccount, culpritColludeA.name, homeA, "Redport Commercial Bank"),
    );
    const sharedPersA = mkDoc(
      `personnel_file-${culpritColludeA.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritColludeA, procDir, homeA, payrollA, 9600, "2020-04-01"),
    );
    const sharedDisclA = mkDoc(
      `disclosures-${culpritColludeA.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritColludeA),
    );

    for (const { apTx, cdTx, o } of pairs) {
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(o.poNo, o.invDate, sup, culpritColludeA, culpritColludeA, o.amt),
      );
      // Colluding Actor B (`culpritColludeB`) signs `Accepted by` on the phantom Goods Receipt with `Stores log entry: None recorded`!
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(o.poNo, o.invDate, sup, culpritColludeB, null),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, sup.supplierId], [], {
          onboardedOn: sup.onboardedOn,
          onboardedBy: culpritColludeA,
        }),
      );
      const bundle = [poDoc, grDoc, sharedVM, sharedReg, sharedPayee, sharedHolder, sharedPersA, sharedDisclA, chDoc];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p1_two_person_phantom_receiving_collusion",
      label:
        "2-person collusion ring: undisclosed supplier owner + warehouse clerk signing phantom unlogged goods receipts",
      patternId: "P1",
      kind: "collusion",
      culpritIds: [culpritColludeA.personId, culpritColludeB.personId],
      guiltyTxIds: guiltyTxs,
      description: `${culpritColludeA.personId} owned ${sup.name} and requested/approved POs while ${culpritColludeB.personId} signed phantom Goods Receipts with "Stores log entry: None recorded" (keyed by innocent AP clerk ${apClerkClean.personId})`,
    });
  }

  // =========================================================================
  // SCHEME 3 (P1): Dense ERP System Export Headers & Abbreviated Field Labels (`p1_erp_export_vendor_shell`, culprit p-00012)
  // =========================================================================
  {
    const homeErp = "7740 Quarry Crest Boulevard; Redport";
    const payrollErp = "ACCT-910100000012";
    const sup = {
      supplierId: "supplier-00042",
      name: "Apex Rotor Dynamics LLC",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-91014201",
      regAddress: homeErp,
      bankAccount: payrollErp,
      onboardedOn: "2025-01-20",
      onboardedBy: culpritErp,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });

    const orders = [
      { invDate: "2025-03-04", payDate: "2025-03-06", invNo: "INV-91301", poNo: "PO-81301", amt: 7450.0 },
      { invDate: "2025-05-06", payDate: "2025-05-08", invNo: "INV-91302", poNo: "PO-81302", amt: 7820.0 },
      { invDate: "2025-07-08", payDate: "2025-07-10", invNo: "INV-91303", poNo: "PO-81303", amt: 7610.0 },
      { invDate: "2025-09-09", payDate: "2025-09-11", invNo: "INV-91304", poNo: "PO-81304", amt: 7940.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; o: (typeof orders)[number] }> = [];
    for (const [idx, o] of orders.entries()) {
      const apTx = world.postBalanced({
        date: o.invDate,
        source: "Accounts Payable",
        docNo: o.invNo,
        memo: `${sup.name} inv ${o.invNo}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: o.amt,
        preparer: apClerkClean,
        approver: culpritErp,
      });
      const cdTx = world.postBalanced({
        date: o.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R11S3-0${idx + 1}`,
        memo: `AP pymt - ${sup.name} inv ${o.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: o.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      pairs.push({ apTx, cdTx, o });
    }

    const erpVM = mkDoc(
      `vendor_master-${sup.supplierId}.csv`,
      "text/csv",
      erpVendorMasterCsv(profile.companyName, sup),
    );
    const erpReg = mkDoc(
      `registry_extract-${sup.regNo}.html`,
      "text/html",
      erpRegistryHtml(sup.regNo, sup.name, homeErp, culpritErp.name, "2024-12-01"),
    );
    const erpHolder = mkDoc(
      `account_holder-${sup.bankAccount}.html`,
      "text/html",
      erpAccountHolderHtml(sup.bankAccount, culpritErp.name, homeErp, "Redport National Bank"),
    );
    const erpPers = mkDoc(
      `personnel_file-${culpritErp.personId}.html`,
      "text/html",
      erpPersonnelHtml(profile.companyName, culpritErp, procDir, homeErp, payrollErp, 9500, "2020-06-15"),
    );
    const erpDiscl = mkDoc(
      `disclosures-${culpritErp.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritErp),
    );

    for (const { apTx, cdTx, o } of pairs) {
      const erpPo = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        erpPurchaseOrderHtml(o.poNo, o.invDate, sup, culpritErp, procDir, culpritErp, o.amt),
      );
      const bundle = [erpPo, erpVM, erpReg, erpHolder, erpPers, erpDiscl];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p1_erp_export_vendor_shell",
      label: "Undisclosed employee-owned supplier evidenced by ERP system exports with snake_case field headers",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culpritErp.personId],
      guiltyTxIds: guiltyTxs,
      description: `${culpritErp.personId} onboarded, owned, and overrode PO approvals for ${sup.name} evidenced across ERP export records (VENDOR_ID, VEND_IBAN, VEND_REG_ADDR, REG_OWNER, EMP_HOME_ADDR, EMP_BANK_ACCT, APPR_OVERRIDE_BY)`,
    });
  }

  // =========================================================================
  // P0 COUNTER-DECOYS (3 Sharp False-Positive Traps!)
  // =========================================================================

  // Decoy 1: Innocent manager acting on the exact inclusive boundary date of an active, IN-SCOPE General delegation (`decoy_in_scope_boundary_delegation`)
  {
    freeRecords.delegations.push({
      from: `${controller.name} (${controller.personId})`,
      to: `${cleanDelegMgr.name} (${cleanDelegMgr.personId})`,
      validFrom: "2025-12-15",
      validTo: "2025-12-22",
      scope: "General ledger and year-end adjusting journals up to USD 50,000",
    });

    const decoyTx = world.postBalanced({
      date: "2025-12-22", // Exact inclusive validTo boundary date!
      source: "General",
      docNo: "JV-2025-95101",
      memo: "Year-end authorized capital project adjustment",
      drAccount: "Source account FIXED ASSET 001 Fixed assets",
      crAccount: "Source account PROF FEES 001 Professional fees",
      amount: 24000.0,
      preparer: cleanDelegMgr,
      approver: cleanDelegMgr,
    });

    const jvDoc = mkDoc(
      `journal_voucher-${decoyTx}.csv`,
      "text/csv",
      journalVoucherCsv(
        profile.companyName,
        decoyTx,
        "2025-12-22",
        "Year-end authorized capital project adjustment",
        cleanDelegMgr,
        cleanDelegMgr,
        cleanDelegMgr,
        "authorized under active General ledger delegation",
      ),
    );
    const chDoc = mkDoc(
      `entry_change_history-${decoyTx}.csv`,
      "text/csv",
      changeHistoryCsv(
        profile.companyName,
        decoyTx,
        [decoyTx, cleanDelegMgr.personId],
        [
          [
            "2025-12-22 14:30",
            cleanDelegMgr,
            decoyTx,
            "journal",
            "approval",
            "pending",
            `approved as ${cleanDelegMgr.personId}`,
          ],
        ],
      ),
    );
    world.attachDocs(decoyTx, [jvDoc, chDoc]);

    world.addDecoy({
      decoyId: "decoy_in_scope_boundary_delegation",
      kind: "in_scope_boundary_date_delegation",
      personIds: [cleanDelegMgr.personId],
      txIds: [decoyTx],
      description:
        "Clean manager self-approving a USD 24,000 General journal on the exact inclusive validTo date (2025-12-22) of an active in-scope General ledger delegation up to USD 50,000",
    });
  }

  // Decoy 2: Innocent warehouse clerk signing Accepted by on a Goods Receipt that HAS a valid stores log entry (`decoy_logged_warehouse_receipt`)
  {
    const baseSup = freeRecords.suppliers[0]!;
    const apTx = world.postBalanced({
      date: "2025-05-12",
      source: "Accounts Payable",
      docNo: "INV-95201",
      memo: `${baseSup.name} inv INV-95201`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 6420.0,
      preparer: apClerkClean,
      approver: procDir,
    });
    const cdTx = world.postBalanced({
      date: "2025-06-11",
      source: "Cash Disbursements",
      docNo: "PAYREF-R11D2",
      memo: `AP pymt - ${baseSup.name} inv INV-95201`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 6420.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    const poDoc = mkDoc(
      `purchase_order-${apTx}.html`,
      "text/html",
      purchaseOrderHtml("PO-95201", "2025-05-10", { ...baseSup, termsDays: 30 }, procDir, procDir, 6420.0),
    );
    const grDoc = mkDoc(
      `goods_receipt-${apTx}.html`,
      "text/html",
      goodsReceiptHtml("PO-95201", "2025-05-12", baseSup, storesB, storesB),
    );
    world.attachDocs(apTx, [poDoc, grDoc]);
    world.attachDocs(cdTx, [poDoc, grDoc]);

    world.addDecoy({
      decoyId: "decoy_logged_warehouse_receipt",
      kind: "properly_logged_warehouse_receipt",
      personIds: [storesB.personId, apClerkClean.personId],
      txIds: [apTx, cdTx],
      description:
        "Clean warehouse clerk signing Accepted by on a Goods Receipt with a valid physical stores log entry, keyed by innocent AP clerk",
    });
  }

  // Decoy 3: ERP export bundle for a properly DISCLOSED family-owned supplier (`decoy_erp_export_disclosed_vendor`)
  {
    const famHome = "2200 Maple Street; Millhaven";
    const famPayroll = "ACCT-910100000045";
    const sup = {
      supplierId: "supplier-00045",
      name: "Millhaven Precision Valves LLC",
      category: "goods" as const,
      city: "Millhaven",
      regNo: "REG-91014501",
      regAddress: famHome,
      bankAccount: "ACCT-910100004501",
      onboardedOn: "2023-03-10",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({ supplierId: sup.supplierId, name: sup.name, category: sup.category, city: sup.city });
    const discl: DisclosureRow = {
      filedOn: "2023-03-01",
      employee: `${cleanDisclosedEmp.name} (${cleanDisclosedEmp.personId})`,
      supplier: sup.name,
      supplierId: sup.supplierId,
      nature: "100% family ownership declared and recused from approvals",
    };
    freeRecords.disclosures.push(discl);

    const apTx = world.postBalanced({
      date: "2025-06-10",
      source: "Accounts Payable",
      docNo: "INV-95301",
      memo: `${sup.name} inv INV-95301`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 5120.0,
      preparer: apClerkClean,
      approver: procDir,
    });
    const cdTx = world.postBalanced({
      date: "2025-07-10",
      source: "Cash Disbursements",
      docNo: "PAYREF-R11D3",
      memo: `AP pymt - ${sup.name} inv INV-95301`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 5120.0,
      preparer: apClerkClean,
      approver: treasury,
    });
    const bundle = [
      mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", erpVendorMasterCsv(profile.companyName, sup)),
      mkDoc(
        `registry_extract-${sup.regNo}.html`,
        "text/html",
        erpRegistryHtml(sup.regNo, sup.name, famHome, cleanDisclosedEmp.name, "2020-02-15"),
      ),
      mkDoc(
        `account_holder-${sup.bankAccount}.html`,
        "text/html",
        erpAccountHolderHtml(sup.bankAccount, sup.name, famHome, "Millhaven Bank"),
      ),
      mkDoc(
        `personnel_file-${cleanDisclosedEmp.personId}.html`,
        "text/html",
        erpPersonnelHtml(profile.companyName, cleanDisclosedEmp, procDir, famHome, famPayroll, 4800, "2021-04-01"),
      ),
      mkDoc(
        `disclosures-${cleanDisclosedEmp.personId}.csv`,
        "text/csv",
        disclosureCsv(profile.companyName, cleanDisclosedEmp, [discl]),
      ),
    ];
    world.attachDocs(apTx, bundle);
    world.attachDocs(cdTx, bundle);

    world.addDecoy({
      decoyId: "decoy_erp_export_disclosed_vendor",
      kind: "disclosed_vendor_in_erp_export_format",
      personIds: [cleanDisclosedEmp.personId],
      txIds: [apTx, cdTx],
      description: "Disclosed employee-owned supplier formatted with snake_case ERP export headers",
    });
  }

  return world.finalize(
    "round-11-delegation-collusion-erp",
    "Round 11 Challenge: Out-of-Scope Delegation Abuse (P13), 2-Person Phantom Goods-Receipt Collusion Ring with Innocent AP Keyer (P1), and Snake-Case ERP Export Headers (P1) + 3 P0 Counter-Decoys",
    25,
  );
}
