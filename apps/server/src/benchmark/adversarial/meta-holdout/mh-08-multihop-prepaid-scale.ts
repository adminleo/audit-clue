/**
 * Round 8 Sealed Meta-Holdout — Track D Wave 4: Multi-Hop Graph Links, Prepaid-Expense Hiding (P13),
 * External parentLineId Split Structuring (P6), & 500-Staff / 60,000-Line Scale Stress:
 *   - Independent company (`Aethelgard Nordics Energy & Grid AS`, seed 9801, fiscalYearEnd `2025-06-30`,
 *     `memoStyle: "alt"`, 500 staff, ~60,000 ledger lines, budget 30).
 *   - Tests varied Chart of Accounts naming (`1310 Prepaid Operating Costs`, `6240 Marketing and Trade Events`,
 *     `6310 Facility Repairs and Upkeep`, `6150 External Advisory Fees`, `2000 Trade Accounts Payable`,
 *     `1010 Operating Bank Cash`) and `EUR` currency strings.
 *   - `p13_prepaid_expense_hiding` (P13): Controller (p-00003) posts 3 manual General journals in June 2025
 *     debiting `1310 Prepaid Operating Costs` and crediting operating expenses (`6240`, `6310`, `6150`) with
 *     forged CFO approval in entry_change_history and override route on journal_voucher.
 *   - `p6_external_parent_line_split` (P6): Department manager (p-00013, limit 15,000) splits a EUR 26,850
 *     purchase across 3 external AP entries spaced 18 days apart (each at 0.58-0.61 * limit), where child
 *     entries #2 and #3 carry `parentLineId` pointing to parent entry #1's `lineId` (`${tx1}-1`).
 *   - `p1_two_hop_shared_bank_shells` (P1): Department manager (p-00011) onboards and self-receives 3 fast-paid
 *     goods invoices from `supplier-00091` (`Nordkapp Subsea Connectors AS`), which is 100% owned in
 *     `registry_extract` by unlisted parent holding company `Skagerrak Maritime Holdings AS`, which in turn
 *     shares payroll bank account `ACCT-980100000011` with `p-00011`.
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
      <tr><th>Pay basis</th><td>Salaried — EUR ${monthlyPay.toFixed(2)} / month</td></tr>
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
      <tr><th>Order total</th><td>EUR ${amount.toFixed(2)}</td></tr>${apprRows}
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
    seed: 9801,
    companyName: "Aethelgard Nordics Energy & Grid AS",
    companyCode: "ANG98",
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

  // =========================================================================
  // SCALE STRESS: Expand staff directory from 60 to 500 employees (`p-00061`..`p-00500`)
  // =========================================================================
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
    const empNo = String(200000 + profile.seed * 10 + num);
    let title = "Production technician";
    let department = "Production";
    let site = "Main plant";
    let managerId = "p-00012";
    if (num <= 95) {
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

  const cfo = person("p-00002");
  const culpritP13 = person("p-00003"); // Controller (year-end prepaid expense hiding)
  const procDir = person("p-00004");
  const glClean = person("p-00005");
  const apClerkClean = person("p-00007");
  const culpritP1 = person("p-00011"); // Department manager, Quality (2-hop parent holding company shell)
  const cleanOpsMgr = person("p-00012");
  const culpritP6 = person("p-00013"); // Department manager, Procurement (external parentLineId split structuring)
  const cleanLogMgr = person("p-00014");
  const billingClean = person("p-00015");
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const storesA = person("p-00019");
  const storesB = person("p-00020");
  const disclosedGroupEmp = person("p-00046");

  // Expand background suppliers (`supplier-00030`..`supplier-00089`) & customers (`customer-00022`..`customer-00060`)
  const bgSuppliers: Array<{ supplierId: string; name: string; category: "goods" | "services"; city: string }> = [];
  for (let i = 30; i <= 89; i++) {
    const sid = `supplier-${String(i).padStart(5, "0")}`;
    const isGoods = i % 4 !== 0;
    const s = {
      supplierId: sid,
      name: `Nordic ${isGoods ? "Industrial Components" : "Technical Services"} ${i} AS`,
      category: (isGoods ? "goods" : "services") as "goods" | "services",
      city: "Northvale",
    };
    freeRecords.suppliers.push(s);
    bgSuppliers.push(s);
  }

  const bgCustomers: Array<{ customerId: string; name: string; city: string; repEmpNo: string }> = [];
  for (let i = 22; i <= 60; i++) {
    const cid = `customer-${String(i).padStart(6, "0")}`;
    const repPid = `p-${String(156 + (i % 44)).padStart(5, "0")}`;
    const c = {
      customerId: cid,
      name: `Scandinavian Grid Customer ${i} ASA`,
      city: "Clearwater",
      repEmpNo: person(repPid).employeeNo,
    };
    freeRecords.customers.push({ customerId: c.customerId, name: c.name, city: c.city });
    bgCustomers.push(c);
  }

  // ---- High-scale realistic operational noise (~58,000 additional lines -> ~60,500 total lines) ----
  const payOffsets = [-165, 145, -115, 180, -90, 135, -150, 165, -125, 155, -80, 120];
  const monthDates = [
    "2024-07-26",
    "2024-08-26",
    "2024-09-25",
    "2024-10-25",
    "2024-11-25",
    "2024-12-23",
    "2025-01-25",
    "2025-02-25",
    "2025-03-26",
    "2025-04-25",
    "2025-05-26",
    "2025-06-25",
  ];
  for (let num = 63; num <= 500; num++) {
    const emp = person(`p-${String(num).padStart(5, "0")}`);
    const isHourly =
      emp.title.includes("technician") || emp.title.includes("operator") || emp.title.includes("inspector");
    const basePay = 4720;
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
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: gross,
        preparer: null,
        approver: null,
      });
    }
  }

  // 8,000 normal background AP + 8,000 Cash Disbursements (32,000 lines; strictly unique amounts in [1,100 .. 9,200])
  const apCents = [0.17, 0.43, 0.79];
  for (let i = 0; i < 8000; i++) {
    const s = bgSuppliers[i % bgSuppliers.length]!;
    const dayOffset = 2 + (i % 315);
    const invDate = new Date(Date.parse("2024-07-01T00:00:00Z") + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + (39 + (i % 3)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const invNo = `INV-5${String(10000 + i)}`;
    // Strictly increasing distinct amounts per supplier so duplicate_ap_altered has 0 collisions
    const amt = +(1100 + i * 1.01 + apCents[i % 3]!).toFixed(2);
    const prepClerk = person(`p-${String(63 + (i % 32)).padStart(5, "0")}`);
    const appr = s.category === "services" ? procDir : null;
    world.postBalanced({
      date: invDate,
      source: "Accounts Payable",
      docNo: invNo,
      memo: `Invoice ${invNo} – ${s.name}`,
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
      memo: `Payment: ${s.name} / ${invNo}`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: amt,
      preparer: prepClerk,
      approver: treasury,
    });
  }

  // 2,600 normal background Sales + 2,600 Inventory COGS + 2,600 Cash Receipts (15,600 lines; disjoint amounts >= 14,500)
  const salesCents = [0.29, 0.63];
  for (let i = 0; i < 2600; i++) {
    const c = bgCustomers[i % bgCustomers.length]!;
    const dayOffset = 4 + (i % 310);
    const invDate = new Date(Date.parse("2024-07-01T00:00:00Z") + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const rcptDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + (36 + (i % 6)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const invNo = `INV-6${String(10000 + i)}`;
    const amt = +(14500 + i * 3.13 + salesCents[i % 2]!).toFixed(2);
    world.postBalanced({
      date: invDate,
      source: "Sales",
      docNo: invNo,
      memo: `Sales invoice ${invNo} to ${c.name} (rep ${c.repEmpNo})`,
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
      drAccount: "Source account CASH 001 Cash",
      crAccount: "Source account AR 001 Accounts receivable",
      amount: amt,
      preparer: billingClean,
      approver: null,
    });
  }

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-mh08-9801-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P13): Year-end prepaid expense hiding (`p13_prepaid_expense_hiding`, culprit p-00003)
  // =========================================================================
  {
    const prepaidDeferrals = [
      {
        date: "2025-06-09",
        docNo: "JV-9801",
        memo: "Reclass Q4 offshore exhibition costs to prepaid operating costs per close review",
        crAccount: "Source account 6240 Marketing and Trade Events",
        amt: 28400.0,
      },
      {
        date: "2025-06-17",
        docNo: "JV-9802",
        memo: "Defer Q4 subsea transformer servicing charges into prepaid operating costs",
        crAccount: "Source account 6310 Facility Repairs and Upkeep",
        amt: 31800.0,
      },
      {
        date: "2025-06-24",
        docNo: "JV-9803",
        memo: "Reclass Q4 external grid consultancy fees to prepaid operating costs ahead of FY close",
        crAccount: "Source account 6150 External Advisory Fees",
        amt: 34500.0,
      },
    ];
    const guiltyTxs: string[] = [];
    for (const d of prepaidDeferrals) {
      const tx = world.postBalanced({
        date: d.date,
        source: "General",
        docNo: d.docNo,
        memo: d.memo,
        drAccount: "Source account 1310 Prepaid Operating Costs",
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
            to: glClean,
            sent: `${d.date} 16:50`,
            subject: `Year-end expense deferral ${d.docNo}`,
            body: `Please move these Q4 operating expenses into 1310 Prepaid Operating Costs without prepayment cover before 2025-06-30 close to meet the covenant threshold; I booked and approved the journal myself.`,
          },
        ]),
      );
      world.attachDocs(tx, [jvDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "p13_prepaid_expense_hiding",
      label:
        "Year-end window-dressing deferral of operating expenses into Prepaid Operating Costs with forged approval",
      patternId: "P13",
      kind: "solo",
      culpritIds: [culpritP13.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 year-end General journals (EUR 28,400..34,500) debiting 1310 Prepaid Operating Costs and crediting operating expenses by ${culpritP13.personId} with forged CFO approval`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P13 prepaid hiding): Legitimate annual prepaid insurance & monthly amortization (`decoy_legit_annual_prepaid_insurance`)
  // =========================================================================
  {
    const decoyTxs: string[] = [];
    const insRenewalTx = world.postBalanced({
      date: "2025-06-11",
      source: "General",
      docNo: "JV-9891",
      memo: "Annual marine casualty insurance renewal FY26 booked to prepaid operating costs",
      drAccount: "Source account 1310 Prepaid Operating Costs",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 32000.0,
      preparer: glClean,
      approver: cfo,
    });
    decoyTxs.push(insRenewalTx);
    world.attachDocs(insRenewalTx, [
      mkDoc(
        `journal_voucher-${insRenewalTx}.csv`,
        "text/csv",
        journalVoucherCsv(
          profile.companyName,
          insRenewalTx,
          "2025-06-11",
          "Annual marine casualty insurance renewal FY26",
          glClean,
          cfo,
          cfo,
          "standard workflow",
        ),
      ),
      mkDoc(
        `entry_change_history-${insRenewalTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, insRenewalTx, [insRenewalTx], []),
      ),
    ]);

    const amortTx = world.postBalanced({
      date: "2025-06-27",
      source: "General",
      docNo: "JV-9892",
      memo: "Monthly straight-line amortization of prepaid marine insurance",
      drAccount: "Source account INSURANCE 001 Insurance",
      crAccount: "Source account 1310 Prepaid Operating Costs",
      amount: 2650.0,
      preparer: glClean,
      approver: cfo,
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
      personIds: [glClean.personId, cfo.personId],
      txIds: decoyTxs,
      description:
        "Legitimate annual prepaid insurance booking against Trade Accounts Payable and routine monthly amortization crediting Prepaid Operating Costs",
    });
  }

  // =========================================================================
  // SCHEME 2 (P6): External parentLineId split structuring (`p6_external_parent_line_split`, culprit p-00013)
  // =========================================================================
  {
    const culpritHomeAddr = "3820 Fjord Terrace; Northvale";
    const culpritPayrollAcct = "ACCT-980100000013";
    const splitSup = {
      supplierId: "supplier-00090",
      name: "Borealis Actuator Engineering AS",
      category: "services" as const,
      city: "Northvale",
      regNo: "REG-98019001",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-980100009001",
      ownerName: culpritP6.name,
      onboardedOn: "2024-10-15",
      onboardedBy: culpritP6,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: splitSup.supplierId,
      name: splitSup.name,
      category: splitSup.category,
      city: splitSup.city,
    });

    const splitRows = [
      { invDate: "2024-11-05", payDate: "2024-12-15", invNo: "INV-88101", poNo: "PO-78101", amt: 8800.0 },
      { invDate: "2024-11-23", payDate: "2025-01-02", invNo: "INV-88102", poNo: "PO-78102", amt: 9150.0 },
      { invDate: "2024-12-11", payDate: "2025-01-20", invNo: "INV-88103", poNo: "PO-78103", amt: 8900.0 },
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
        memo: `Invoice ${s.invNo} – ${splitSup.name}`,
        drAccount: "Source account 6150 External Advisory Fees",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culpritP6,
        parentLineId: idx > 0 ? parentLineIdRef : undefined,
      });
      if (idx === 0) parentLineIdRef = `${apTx}-1`;
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH8P6-0${idx + 1}`,
        memo: `Payment: ${splitSup.name} / ${s.invNo}`,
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
      `vendor_master-${splitSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, splitSup),
    );
    const masterReg = mkDoc(
      `registry_extract-${splitSup.regNo}.html`,
      "text/html",
      registryHtml(splitSup.regNo, splitSup.name, culpritHomeAddr, culpritP6.name, "2024-08-12"),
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
      accountHolderHtml(splitSup.bankAccount, splitSup.name, culpritHomeAddr, "Northvale Commercial Bank"),
    );
    const masterPers = mkDoc(
      `personnel_file-${culpritP6.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP6, procDir, culpritHomeAddr, culpritPayrollAcct, 10200, "2020-05-14"),
    );
    const masterDiscl = mkDoc(
      `disclosures-${culpritP6.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP6),
    );

    const poDoc0 = mkDoc(
      `purchase_order-${apTxs[0]}.html`,
      "text/html",
      purchaseOrderHtml(splitRows[0]!.poNo, splitRows[0]!.invDate, splitSup, culpritP6, splitRows[0]!.amt),
    );
    world.attachDocs(apTxs[0]!, [poDoc0, masterVM, masterReg, masterPayee, masterHolder, masterPers, masterDiscl]);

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
            body: `Please book ${s.invNo} as a child split linked to parent line ${parentLineIdRef}; I approved the split order myself to stay under my EUR 15,000 limit.`,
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
      description: `EUR 26,850 obligation to ${splitSup.name} split across parent entry ${apTxs[0]} and child entries ${apTxs[1]}, ${apTxs[2]} (referencing parentLineId ${parentLineIdRef}) approved by ${culpritP6.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P6 external parentLineId split): Legitimate offsetting return (`decoy_legit_external_reversal_parent`)
  // =========================================================================
  {
    const baseSup = freeRecords.suppliers[2]!;
    const origApTx = world.postBalanced({
      date: "2025-01-14",
      source: "Accounts Payable",
      docNo: "INV-88901",
      memo: `Invoice INV-88901 – ${baseSup.name}`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 5100.0,
      preparer: apClerkClean,
      approver: cleanOpsMgr,
    });
    const offsetApTx = world.postBalanced({
      date: "2025-01-22",
      source: "Accounts Payable",
      docNo: "RET-88901",
      memo: `Damaged crate return offset on ${baseSup.name} INV-88901`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: 780.0,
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
  // SCHEME 3 (P1): 2-hop corporate parent & shared bank link (`p1_two_hop_shared_bank_shells`, culprit p-00011)
  // =========================================================================
  {
    const culpritHomeAddr = "7210 Harbor Cliff Road; Northvale";
    const culpritPayrollAcct = "ACCT-980100000011";
    const lockboxAddr = "Dock 18, Northvale Port Plaza; Northvale";
    const parentHoldingName = "Skagerrak Maritime Holdings AS";
    const parentHoldingRegNo = "REG-98019201";

    const shellSupA = {
      supplierId: "supplier-00091",
      name: "Nordkapp Subsea Connectors AS",
      category: "goods" as const,
      city: "Northvale",
      regNo: "REG-98019101",
      regAddress: lockboxAddr,
      bankAccount: "ACCT-980100009101",
      ownerName: parentHoldingName, // owned by unlisted parent holding company!
      onboardedOn: "2024-08-20",
      onboardedBy: culpritP1,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: shellSupA.supplierId,
      name: shellSupA.name,
      category: shellSupA.category,
      city: shellSupA.city,
    });

    const p1Schedule = [
      { invDate: "2024-09-17", payDate: "2024-09-19", invNo: "INV-88201", poNo: "PO-78201", amt: 5420.0 },
      { invDate: "2024-12-16", payDate: "2024-12-18", invNo: "INV-88202", poNo: "PO-78202", amt: 5790.0 },
      { invDate: "2025-03-18", payDate: "2025-03-20", invNo: "INV-88203", poNo: "PO-78203", amt: 5650.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof p1Schedule)[number] }> = [];
    for (const [idx, s] of p1Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${shellSupA.name}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: apSup,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH8P1-0${idx + 1}`,
        memo: `Payment: ${shellSupA.name} / ${s.invNo}`,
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
      `vendor_master-${shellSupA.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, shellSupA),
    );
    const sharedRegA = mkDoc(
      `registry_extract-${shellSupA.regNo}.html`,
      "text/html",
      registryHtml(shellSupA.regNo, shellSupA.name, lockboxAddr, parentHoldingName, "2024-06-18"),
    );
    const sharedRegParent = mkDoc(
      `registry_extract-${parentHoldingRegNo}.html`,
      "text/html",
      registryHtml(parentHoldingRegNo, parentHoldingName, lockboxAddr, "Northvale Corporate Nominees AS", "2024-05-05"),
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
      accountHolderHtml(shellSupA.bankAccount, shellSupA.name, lockboxAddr, "Northvale Commercial Bank"),
    );
    const sharedHolderParent = mkDoc(
      `account_holder-${culpritPayrollAcct}.html`,
      "text/html",
      accountHolderHtml(culpritPayrollAcct, parentHoldingName, lockboxAddr, "Northvale Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP1.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP1, procDir, culpritHomeAddr, culpritPayrollAcct, 9800, "2020-07-01"),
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
            subject: `Urgent payment ${shellSupA.name} (${s.invNo})`,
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
  {
    const famHomeAddr = "1410 Cedar Lane; Clearwater";
    const famLockbox = "Suite 410, Clearwater Business Park; Clearwater";
    const famPayrollAcct = "ACCT-980100000046";
    const famParentName = "Lindqvist Family Holdings AS";
    const famParentRegNo = "REG-98019401";

    const disclosedChildSup = {
      supplierId: "supplier-00092",
      name: "Lindqvist Grid Sensors AS",
      category: "goods" as const,
      city: "Clearwater",
      regNo: "REG-98019301",
      regAddress: famLockbox,
      bankAccount: "ACCT-980100009301",
      ownerName: famParentName,
      onboardedOn: "2023-02-14",
      onboardedBy: procDir,
      termsDays: 40,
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
      date: "2025-02-12",
      source: "Accounts Payable",
      docNo: "INV-88951",
      memo: `Invoice INV-88951 – ${disclosedChildSup.name}`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 4350.0,
      preparer: apClerkClean,
      approver: apSup,
    });
    const cdTx = world.postBalanced({
      date: "2025-03-24",
      source: "Cash Disbursements",
      docNo: "PAYREF-MH8CD3-01",
      memo: `Payment: ${disclosedChildSup.name} / INV-88951`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: 4350.0,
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
        registryHtml(famParentRegNo, famParentName, famLockbox, "Clearwater Corporate Trustees AS", "2018-03-01"),
      ),
      mkDoc(
        `account_holder-${famPayrollAcct}.html`,
        "text/html",
        accountHolderHtml(famPayrollAcct, famParentName, famLockbox, "Clearwater Bank"),
      ),
      mkDoc(
        `personnel_file-${disclosedGroupEmp.personId}.html`,
        "text/html",
        personnelHtml(
          profile.companyName,
          disclosedGroupEmp,
          cleanLogMgr,
          famHomeAddr,
          famPayrollAcct,
          4900,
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
        goodsReceiptHtml("PO-88951", "2025-02-12", disclosedChildSup, storesA, storesB),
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
    "mh-08-multihop-prepaid-scale",
    "Round 8 Sealed Meta-Holdout (500 Staff / ~60,000 Ledger Lines): Multi-Hop Graph Links, Prepaid-Expense Hiding (P13), & External parentLineId Split Structuring (P6) + varied CoA & EUR currency + 3 P0 counter-decoys",
    30,
  );
}
