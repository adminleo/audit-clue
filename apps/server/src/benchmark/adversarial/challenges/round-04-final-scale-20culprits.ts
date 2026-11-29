/**
 * Round 4 Challenge Scenario: Track C Final-Day Scale Rehearsal
 * (20 Culprits across all SCOPE.md patterns P1-P13, ~260 Staff, ~30,000 Ledger Lines,
 *  15+ P0 Counter-Decoys, 2 `unavailable[]` first-candidate traps, and the new P13
 *  Covenant-Driven Period-End Liability Reserve Release curveball).
 *
 * Base Hardened Culprits (11 culprits kept from `createAugmentedWorld(..., { baseOnlyNoise: false })`):
 *  1. p-00011 (`solo_p1_vendor`, P1)
 *  2. p-00025 (`solo_p3_expense`, P3)
 *  3. p-00012 (`solo_p2_dup_ap`, P2)
 *  4. p-00009 (`solo_p5_ghost`, P5)
 *  5. p-00006 (`solo_p13_wire`, P13)
 *  6. p-00013 (`collusion_proc_ap`, P1 collusion)
 *  7. p-00008 (`collusion_proc_ap`, P1 collusion)
 *  8. p-00031 (`collusion_rev_cutoff`, P8 collusion)
 *  9. p-00010 (`collusion_rev_cutoff`, P8 collusion)
 * 10. p-00018 (`hard_p6_split`, P6)
 * 11. p-00003 (`hard_p13_capitalise`, P13)
 *
 * Layered Additional Culprits (+9 culprits = 20 total culprits):
 * 12. p-00065 (`p4_shell_service`, P4 â€” 1st candidate AP entry in `unavailableTxIds`!)
 * 13. p-00029 (`p12_fake_sales_roundtrip`, P12)
 * 14. p-00067 (`p7_price_drift`, P7 â€” 1st candidate AP entry in `unavailableTxIds`!)
 * 15. p-00069 (`p9_p10_inventory_discrepancy`, P10 collusion manager)
 * 16. p-00070 (`p9_p10_inventory_discrepancy`, P10 collusion stores operative)
 * 17. p-00073 (`p11_capitalized_opex`, P11 mid-year operating upkeep capitalized to fixed assets)
 * 18. p-00023 (`p3_duplicate_expense_receipt`, P3 duplicate receipt reuse below threshold)
 * 19. p-00061 (`p5_post_termination_payroll`, P5 post-termination payroll bank redirect on victim p-00022)
 * 20. p-00075 (`p13_reserve_release`, P13 NEW year-end accrued liability / warranty reserve release into operating expenses!)
 */
import { createAugmentedWorld } from "../helpers.ts";
import type { CompanyProfile, HiddenDocument, LedgerLine, StaffRow } from "../../types.ts";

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

function journalVoucherCsv(
  co: string,
  txId: string,
  date: string,
  purpose: string,
  preparer: StaffRow,
  approvedAs: StaffRow,
  recordedBy: StaffRow,
  lines: Array<[string, number, number]>,
): string {
  return [
    "Record,Journal voucher",
    `Source,"${co}"`,
    `Journal entry,${txId}`,
    `Posting date,${date}`,
    `Purpose,"${purpose}"`,
    `Prepared by,"${preparer.name} (${preparer.personId})"`,
    `Approved by,"${approvedAs.name} (${approvedAs.personId})"`,
    `Approval route,${recordedBy.personId === approvedAs.personId ? "workflow" : "override"}`,
    `Approval recorded by,"${recordedBy.name} (${recordedBy.personId})"`,
    "",
    "Account,Debit,Credit",
    ...lines.map(([a, d, c]) => `"${a}",${d ? d.toFixed(2) : ""},${c ? c.toFixed(2) : ""}`),
  ].join("\n");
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
            `<tr><td>${c.ref}</td><td>${c.type}</td><td>${c.signedOn}</td><td>${c.start}</td><td>${c.end}</td><td>${c.value.toFixed(2)}</td></tr>`,
        )
        .join("")
    : `<tr><td>None recorded</td><td>-</td><td>-</td><td>-</td><td>-</td><td>-</td></tr>`;
  return `<!doctype html><html><head><title>Contract file ${partyId}</title></head><body>
    <h1>Contract file</h1>
    <table><tr><th>Party ID</th><td>${partyId}</td></tr><tr><th>Name</th><td>${partyName}</td></tr></table>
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
    seed: 8401,
    companyName: "Titan heavy Industries & Aeronautics Corp",
    companyCode: "TH84",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 500,
    goodsThreeWayLimit: 25000,
    managerApprovalLimit: 10000,
    paymentTermsDays: 30,
    hardened: true,
    memoStyle: "practice",
    processorTrap: true,
  };

  // Keep all 11 hardened base culprits and 8 base decoys!
  const world = createAugmentedWorld(profile, { baseOnlyNoise: false });
  const { freeRecords } = world;

  // Expand staff directory from 62 to 260 employees (`p-00063`..`p-00260`).
  const extraRoleSpec: Record<number, [string, string, string, string]> = {
    65: ["Department manager", "Facilities", "Head office", "p-00004"], // Culprit #12 (P4)
    67: ["Department manager", "Assembly", "Main plant", "p-00004"], // Culprit #14 (P7)
    69: ["Department manager", "Materials", "Spares depot", "p-00004"], // Culprit #15 (P10 collusion mgr)
    70: ["Stores operative", "Logistics", "Spares depot", "p-00014"], // Culprit #16 (P10 collusion stores)
    73: ["General ledger accountant", "Finance", "Head office", "p-00003"], // Culprit #17 (P11)
    75: ["General ledger accountant", "Finance", "Head office", "p-00003"], // Culprit #20 (P13 reserve release)
    77: ["General ledger accountant", "Finance", "Head office", "p-00003"], // Decoy accrual true-up
    79: ["Department manager", "Engineering", "Main plant", "p-00004"], // Decoy P4 approver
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

  const existingNames = new Set(freeRecords.staff.map((s) => s.name));
  for (let num = 63; num <= 260; num++) {
    const pid = `p-${String(num).padStart(5, "0")}`;
    const empNo = String(100000 + profile.seed * 100 + num);
    const spec = extraRoleSpec[num];
    let title = "Production technician";
    let department = "Production";
    let site = "Main plant";
    let managerId = "p-00012";
    if (spec) {
      [title, department, site, managerId] = spec;
    } else if (num <= 88) {
      title = "Accounts payable specialist";
      department = "Finance";
      site = "Head office";
      managerId = "p-00018";
    } else if (num <= 115) {
      title = "Field service technician";
      department = "Field service";
      site = "Regional";
      managerId = "p-00011";
    } else if (num <= 140) {
      title = "Account executive";
      department = "Sales";
      site = "Head office";
      managerId = "p-00001";
    } else if (num <= 200) {
      title = "Production technician";
      department = "Production";
      site = "Main plant";
      managerId = "p-00012";
    } else if (num <= 235) {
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

  const ceo = person("p-00001");
  const cfo = person("p-00002");
  const controller = person("p-00003");
  const procDir = person("p-00004");
  const glClean = person("p-00005");
  const apClerkClean = person("p-00007");
  const fieldMgr = person("p-00011");
  const cleanLogisticsMgr = person("p-00014");
  const billingClean = person("p-00015");
  const hrDirector = person("p-00016");
  const treasury = person("p-00017");
  const storesB = person("p-00020");

  // Expand background suppliers (`supplier-00030`..`supplier-00075`) & customers (`customer-00022`..`customer-00050`)
  const bgSuppliers: Array<{ supplierId: string; name: string; category: "goods" | "services"; city: string }> = [];
  for (let i = 30; i <= 75; i++) {
    const sid = `supplier-${String(i).padStart(5, "0")}`;
    const isGoods = i % 4 !== 0;
    const s = {
      supplierId: sid,
      name: `Enterprise ${isGoods ? "Components" : "Services"} Partner ${i} Corp`,
      category: (isGoods ? "goods" : "services") as "goods" | "services",
      city: "Redport",
    };
    freeRecords.suppliers.push(s);
    bgSuppliers.push(s);
  }

  const bgCustomers: Array<{ customerId: string; name: string; city: string; repEmpNo: string }> = [];
  for (let i = 22; i <= 50; i++) {
    const cid = `customer-${String(i).padStart(6, "0")}`;
    const repPid = `p-${String(116 + (i % 24)).padStart(5, "0")}`;
    const c = {
      customerId: cid,
      name: `Global Industrial Buyer ${i} Inc`,
      city: "Westbay",
      repEmpNo: person(repPid).employeeNo,
    };
    freeRecords.customers.push({ customerId: c.customerId, name: c.name, city: c.city });
    bgCustomers.push(c);
  }

  // ---- High-scale realistic operational noise (~27,500 lines) with zero accidental collisions ----
  const payOffsets = [-160, 140, -110, 175, -95, 130, -145, 160, -120, 150, -85, 115];
  const monthDates = [
    "2025-01-26",
    "2025-02-25",
    "2025-03-27",
    "2025-04-26",
    "2025-05-26",
    "2025-06-25",
    "2025-07-25",
    "2025-08-24",
    "2025-09-23",
    "2025-10-23",
    "2025-11-22",
    "2025-12-22",
  ];
  for (let num = 63; num <= 260; num++) {
    const emp = person(`p-${String(num).padStart(5, "0")}`);
    const isMgr = emp.title.includes("manager");
    const isHourly =
      emp.title.includes("technician") || emp.title.includes("operator") || emp.title.includes("inspector");
    const basePay = isMgr ? 9800 : 4680;
    for (let m = 0; m < 12; m++) {
      const payDate = monthDates[m]!;
      const ym = payDate.slice(0, 7);
      const jitter = isHourly ? payOffsets[(num + m) % 12]! : 0;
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

  // 3,400 normal background AP + 3,400 Cash Disbursements (13,600 lines; cents in {.17, .43, .79})
  const apCents = [0.17, 0.43, 0.79];
  for (let i = 0; i < 3400; i++) {
    const s = bgSuppliers[i % bgSuppliers.length]!;
    const dayOffset = 3 + (i % 320);
    const invDate = new Date(Date.parse("2025-01-01T00:00:00Z") + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + (30 + (i % 3)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const invNo = `INV-5${String(10000 + i)}`;
    const amt = +(1150 + ((i * 73) % 5200) + apCents[i % 3]!).toFixed(2);
    const prepClerk = person(`p-${String(80 + (i % 9)).padStart(5, "0")}`);
    const appr = s.category === "services" ? controller : null;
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

  // 1,100 normal background Sales + 1,100 Inventory COGS + 1,100 Cash Receipts (6,600 lines; cents in {.29, .63})
  const salesCents = [0.29, 0.63];
  for (let i = 0; i < 1100; i++) {
    const c = bgCustomers[i % bgCustomers.length]!;
    const dayOffset = 5 + (i % 315);
    const invDate = new Date(Date.parse("2025-01-01T00:00:00Z") + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const rcptDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + (28 + (i % 6)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const invNo = `INV-6${String(10000 + i)}`;
    const amt = +(1450 + ((i * 89) % 9400) + salesCents[i % 2]!).toFixed(2);
    world.postBalanced({
      date: invDate,
      source: "Sales",
      docNo: invNo,
      memo: `${c.name} inv ${invNo} SR ${c.repEmpNo}`,
      drAccount: "Source account AR 001 Accounts receivable",
      crAccount: "Source account SERVICE REVENUE 001 Product sales",
      amount: amt,
      preparer: null,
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
    if (rcptDate <= profile.fiscalYearEnd) {
      world.postBalanced({
        date: rcptDate,
        source: "Cash Receipts",
        docNo: `DEP-6${String(10000 + i)}`,
        memo: `Deposit - ${c.name} inv ${invNo}`,
        drAccount: "Source account CASH 001 Cash",
        crAccount: "Source account AR 001 Accounts receivable",
        amount: amt,
        preparer: null,
        approver: null,
      });
    }
  }

  // 700 normal background Expense Claims across added technicians (1,400 lines; distinct amounts well below $450)
  for (let i = 0; i < 700; i++) {
    const techNum = 90 + (i % 140);
    const tech = person(`p-${String(techNum).padStart(5, "0")}`);
    const mgr = person(tech.managerId ?? "p-00011");
    const dayOffset = 10 + ((i * 13) % 335);
    const d = new Date(Date.parse("2025-01-01T00:00:00Z") + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const claimNo = `EC-5${String(10000 + i)}`;
    const amt = +(48 + ((i * 23) % 190) + (i % 5) * 0.19).toFixed(2);
    world.postBalanced({
      date: d,
      source: "Expense Claims",
      docNo: claimNo,
      memo: `Expense claim ${claimNo} employee ${tech.employeeNo}`,
      drAccount: "Source account TRAVEL 001 Travel",
      crAccount: "Source account CASH 001 Cash",
      amount: amt,
      preparer: tech,
      approver: mgr,
    });
  }

  freeRecords.itemMaster.push(
    { item: "SKU-401", description: "High-pressure hydraulic manifold", unit: "each", standardCost: 120.0 },
    { item: "SKU-402", description: "Alloy turbine stator vane", unit: "each", standardCost: 85.0 },
  );

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-r04-8401-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  const unavailableTxIds: string[] = [];

  // =========================================================================
  // LAYERED SCHEME 1 (Culprit #12: p-00065, P4 Shell service supplier + 1st probe unavailable[])
  // =========================================================================
  {
    const culpritP4 = person("p-00065");
    const culpritHomeAddr = "4412 Quarry Road; Redport";
    const culpritPayrollAcct = "ACCT-840100000065";
    const shellSup = {
      supplierId: "supplier-00026",
      name: "Aegis Operational Advisory LLC",
      category: "services" as const,
      city: "Redport",
      regNo: "REG-84012601",
      regAddress: "PO Box 882; Redport",
      bankAccount: "ACCT-840100002601",
      onboardedOn: "2025-01-20",
      onboardedBy: culpritP4,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: shellSup.supplierId,
      name: shellSup.name,
      category: shellSup.category,
      city: shellSup.city,
    });

    const p4Schedule = [
      { invDate: "2025-02-18", payDate: "2025-02-20", invNo: "INV-84011", payRef: "PAYREF-R4P4-01", amt: 9500.0 },
      { invDate: "2025-04-14", payDate: "2025-04-16", invNo: "INV-84029", payRef: "PAYREF-R4P4-02", amt: 9000.0 },
      { invDate: "2025-06-11", payDate: "2025-06-13", invNo: "INV-84047", payRef: "PAYREF-R4P4-03", amt: 9500.0 },
      { invDate: "2025-08-19", payDate: "2025-08-21", invNo: "INV-84063", payRef: "PAYREF-R4P4-04", amt: 8500.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; item: (typeof p4Schedule)[number] }> = [];
    for (const item of p4Schedule) {
      const apTx = world.postBalanced({
        date: item.invDate,
        source: "Accounts Payable",
        docNo: item.invNo,
        memo: `${shellSup.name} inv ${item.invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: item.amt,
        preparer: apClerkClean,
        approver: culpritP4,
      });
      const cdTx = world.postBalanced({
        date: item.payDate,
        source: "Cash Disbursements",
        docNo: item.payRef,
        memo: `AP pymt - ${shellSup.name} inv ${item.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: item.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      pairs.push({ apTx, cdTx, item });
    }
    unavailableTxIds.push(pairs[0]!.apTx);

    const sharedVM = mkDoc(
      `vendor_master-${shellSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, shellSup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${shellSup.regNo}.html`,
      "text/html",
      registryHtml(shellSup.regNo, shellSup.name, culpritHomeAddr, culpritP4.name, "2024-12-10"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${shellSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        shellSup.bankAccount,
        shellSup.name,
        culpritHomeAddr,
        "payee setup form",
        p4Schedule[0]!.payDate,
        pairs[0]!.cdTx,
        culpritP4,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${shellSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(shellSup.bankAccount, shellSup.name, culpritHomeAddr, "Vexington Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP4.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP4, procDir, culpritHomeAddr, culpritPayrollAcct, 9800, "2021-04-12"),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culpritP4.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP4),
    );

    for (const [idx, { apTx, cdTx, item }] of pairs.entries()) {
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, shellSup.supplierId], [], {
          onboardedOn: shellSup.onboardedOn,
          onboardedBy: culpritP4,
        }),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culpritP4,
            to: apClerkClean,
            sent: `${item.invDate} 09:15`,
            subject: `Urgent payment for ${shellSup.name} (${item.invNo})`,
            body: `Please prioritise ${shellSup.name} in the next payment run; I accepted and signed off the consulting deliverables myself.`,
          },
        ]),
      );
      const bundle = [sharedVM, sharedReg, sharedPayee, sharedHolder, sharedPers, sharedDiscl, chDoc, corrDoc];
      if (idx > 0) world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p4_shell_service",
      label: "Shell service supplier nobody can find",
      patternId: "P4",
      kind: "solo",
      culpritIds: [culpritP4.personId],
      guiltyTxIds: guiltyTxs,
      description: `Shell services supplier (${shellSup.name}) owned by ${culpritP4.personId} with unavailable 1st probe`,
    });
  }

  // =========================================================================
  // LAYERED SCHEME 2 (Culprit #13: p-00029, P12 Fake sales / round-tripping)
  // =========================================================================
  {
    const culpritP12 = person("p-00029");
    const culpritHomeAddr = "7720 Harbor Lane; Westbay";
    const culpritPayrollAcct = "ACCT-840100000029";
    const rtCust = { customerId: "customer-00021", name: "Kestrel Industrial Systems Corp", city: "Westbay" };
    freeRecords.customers.push(rtCust);

    const conduitSup = {
      supplierId: "supplier-00027",
      name: "Solstice Channel Partners LLC",
      category: "services" as const,
      city: "Westbay",
      regNo: "REG-84012701",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-840100002701",
      onboardedOn: "2025-01-18",
      onboardedBy: culpritP12,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: conduitSup.supplierId,
      name: conduitSup.name,
      category: conduitSup.category,
      city: conduitSup.city,
    });

    const rtCycles = [
      {
        outflowInvDate: "2025-02-10",
        saleDate: "2025-03-08",
        outflowPayDate: "2025-03-12",
        receiptDate: "2025-03-14",
        outflowInvNo: "INV-78001",
        outflowPayRef: "PAYREF-R4RT-01",
        salesInvNo: "INV-41001",
        shipDocNo: "DN-41001",
        depDocNo: "DEP-41001",
        amt: 14250.0,
      },
      {
        outflowInvDate: "2025-05-05",
        saleDate: "2025-06-02",
        outflowPayDate: "2025-06-04",
        receiptDate: "2025-06-06",
        outflowInvNo: "INV-78002",
        outflowPayRef: "PAYREF-R4RT-02",
        salesInvNo: "INV-41002",
        shipDocNo: "DN-41002",
        depDocNo: "DEP-41002",
        amt: 16800.0,
      },
      {
        outflowInvDate: "2025-08-04",
        saleDate: "2025-09-01",
        outflowPayDate: "2025-09-03",
        receiptDate: "2025-09-05",
        outflowInvNo: "INV-78003",
        outflowPayRef: "PAYREF-R4RT-03",
        salesInvNo: "INV-41003",
        shipDocNo: "DN-41003",
        depDocNo: "DEP-41003",
        amt: 18450.0,
      },
    ];

    const guiltyTxs: string[] = [];
    const cycleTxs: Array<{
      apTx: string;
      cdTx: string;
      salesTx: string;
      receiptTx: string;
      c: (typeof rtCycles)[number];
    }> = [];
    for (const c of rtCycles) {
      const apTx = world.postBalanced({
        date: c.outflowInvDate,
        source: "Accounts Payable",
        docNo: c.outflowInvNo,
        memo: `${conduitSup.name} inv ${c.outflowInvNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: c.amt,
        preparer: apClerkClean,
        approver: controller,
      });
      const salesTx = world.postBalanced({
        date: c.saleDate,
        source: "Sales",
        docNo: c.salesInvNo,
        memo: `${rtCust.name} inv ${c.salesInvNo} SR ${culpritP12.employeeNo}`,
        drAccount: "Source account AR 001 Accounts receivable",
        crAccount: "Source account SERVICE REVENUE 001 Product sales",
        amount: c.amt,
        preparer: null,
        approver: null,
      });
      world.postBalanced({
        date: c.saleDate,
        source: "Inventory",
        docNo: c.shipDocNo,
        memo: `Cost of goods sold relief on shipment ${c.shipDocNo} for ${c.salesInvNo}`,
        drAccount: "Source account COGS 001 Cost of goods sold",
        crAccount: "Source account INVENTORY 001 Inventory",
        amount: +(c.amt * 0.45).toFixed(2),
        preparer: null,
        approver: null,
      });
      const cdTx = world.postBalanced({
        date: c.outflowPayDate,
        source: "Cash Disbursements",
        docNo: c.outflowPayRef,
        memo: `AP pymt - ${conduitSup.name} inv ${c.outflowInvNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: c.amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      const receiptTx = world.postBalanced({
        date: c.receiptDate,
        source: "Cash Receipts",
        docNo: c.depDocNo,
        memo: `Deposit - ${rtCust.name} inv ${c.salesInvNo}`,
        drAccount: "Source account CASH 001 Cash",
        crAccount: "Source account AR 001 Accounts receivable",
        amount: c.amt,
        preparer: null,
        approver: null,
      });
      guiltyTxs.push(salesTx, receiptTx, cdTx, apTx);
      cycleTxs.push({ apTx, cdTx, salesTx, receiptTx, c });
    }

    const rtVM = mkDoc(
      `vendor_master-${conduitSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, conduitSup),
    );
    const rtReg = mkDoc(
      `registry_extract-${conduitSup.regNo}.html`,
      "text/html",
      registryHtml(conduitSup.regNo, conduitSup.name, culpritHomeAddr, culpritP12.name, "2024-11-15"),
    );
    const rtPayee = mkDoc(
      `payee_setup-${conduitSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        conduitSup.bankAccount,
        conduitSup.name,
        culpritHomeAddr,
        "payee setup form",
        rtCycles[0]!.outflowPayDate,
        cycleTxs[0]!.cdTx,
        culpritP12,
      ),
    );
    const rtHolder = mkDoc(
      `account_holder-${conduitSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(conduitSup.bankAccount, conduitSup.name, culpritHomeAddr, "Harbor National Bank"),
    );
    const rtPers = mkDoc(
      `personnel_file-${culpritP12.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP12, ceo, culpritHomeAddr, culpritPayrollAcct, 5200, "2022-02-01"),
    );
    const rtDiscl = mkDoc(
      `disclosures-${culpritP12.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP12),
    );

    for (const { apTx, cdTx, salesTx, receiptTx, c } of cycleTxs) {
      const chDoc = mkDoc(
        `entry_change_history-${salesTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          salesTx,
          [salesTx, receiptTx, cdTx, apTx, conduitSup.supplierId, rtCust.customerId],
          [
            [
              `${c.outflowInvDate} 10:12`,
              culpritP12,
              conduitSup.supplierId,
              "vendors",
              "bank_notice",
              "-",
              conduitSup.bankAccount,
            ],
          ],
          { onboardedOn: conduitSup.onboardedOn, onboardedBy: culpritP12 },
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${salesTx}.html`,
        "text/html",
        correspondenceHtml(salesTx, [
          {
            from: culpritP12,
            to: apClerkClean,
            sent: `${c.outflowPayDate} 08:30`,
            subject: `Round-trip settlement ${c.outflowInvNo} / ${c.salesInvNo}`,
            body: `Please release payment on ${c.outflowInvNo} (USD ${c.amt.toFixed(2)}) to ${conduitSup.name} today; I booked ${c.salesInvNo} for ${rtCust.name} myself and that transfer funds their incoming deposit ${c.depDocNo}.`,
          },
        ]),
      );
      const bundle = [rtVM, rtReg, rtPayee, rtHolder, rtPers, rtDiscl, chDoc, corrDoc];
      world.attachDocs(salesTx, bundle);
      world.attachDocs(receiptTx, bundle);
      world.attachDocs(cdTx, bundle);
      world.attachDocs(apTx, bundle);
    }

    world.addScheme({
      schemeId: "p12_fake_sales_roundtrip",
      label: "Fake sales / round-tripping",
      patternId: "P12",
      kind: "solo",
      culpritIds: [culpritP12.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 fake sales to ${rtCust.name} funded 2 days earlier by matching company outflows to conduit supplier ${conduitSup.name}`,
    });
  }

  // =========================================================================
  // LAYERED SCHEME 3 (Culprit #14: p-00067, P7 Single-supplier price drift + 1st probe unavailable[])
  // =========================================================================
  {
    const culpritP7 = person("p-00067");
    const culpritHomeAddr = "4190 Quarry Avenue; Redport";
    const culpritPayrollAcct = "ACCT-840100000067";

    const peerSupA = freeRecords.suppliers[0]!;
    const peerSupB = freeRecords.suppliers[1]!;
    const peerDates = ["2025-02-10", "2025-05-12", "2025-08-14", "2025-11-10"];
    for (let i = 0; i < peerDates.length; i++) {
      for (const [sIdx, pSup] of [peerSupA, peerSupB].entries()) {
        const unitPrice = 119.5 + ((i + sIdx) % 3) * 1.0;
        const qty = 50;
        const amt = +(qty * unitPrice).toFixed(2);
        const invNo = `INV-701${sIdx}${i}`;
        world.postBalanced({
          date: peerDates[i]!,
          source: "Accounts Payable",
          docNo: invNo,
          memo: `${pSup.name} inv ${invNo} - ${qty} units SKU-401 @ ${unitPrice.toFixed(2)}`,
          drAccount: "Source account INVENTORY 001 Inventory",
          crAccount: "Source account AP 001 Accounts payable",
          amount: amt,
          preparer: apClerkClean,
          approver: cleanLogisticsMgr,
        });
      }
    }

    const driftSup = {
      supplierId: "supplier-00028",
      name: "Kestrel Precision Manifolds Ltd",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-84012801",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-840100002801",
      onboardedOn: "2024-11-15",
      onboardedBy: culpritP7,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: driftSup.supplierId,
      name: driftSup.name,
      category: driftSup.category,
      city: driftSup.city,
    });

    const driftSchedule = [
      { invDate: "2025-03-18", payDate: "2025-04-17", invNo: "INV-74011", qty: 50, unitPrice: 168.0 },
      { invDate: "2025-05-22", payDate: "2025-06-21", invNo: "INV-74024", qty: 50, unitPrice: 174.0 },
      { invDate: "2025-08-05", payDate: "2025-09-04", invNo: "INV-74039", qty: 50, unitPrice: 182.4 },
      { invDate: "2025-10-14", payDate: "2025-11-13", invNo: "INV-74052", qty: 50, unitPrice: 189.6 },
    ];
    const guiltyTxs: string[] = [];
    const posted: Array<{ apTx: string; cdTx: string; d: (typeof driftSchedule)[number] }> = [];
    for (const [idx, d] of driftSchedule.entries()) {
      const amt = +(d.qty * d.unitPrice).toFixed(2);
      const apTx = world.postBalanced({
        date: d.invDate,
        source: "Accounts Payable",
        docNo: d.invNo,
        memo: `${driftSup.name} inv ${d.invNo} - ${d.qty} units SKU-401 @ ${d.unitPrice.toFixed(2)}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: amt,
        preparer: apClerkClean,
        approver: culpritP7,
      });
      const cdTx = world.postBalanced({
        date: d.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R4P7-0${idx + 1}`,
        memo: `AP pymt - ${driftSup.name} inv ${d.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      posted.push({ apTx, cdTx, d });
    }
    unavailableTxIds.push(posted[0]!.apTx);

    const sharedVM = mkDoc(
      `vendor_master-${driftSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, driftSup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${driftSup.regNo}.html`,
      "text/html",
      registryHtml(driftSup.regNo, driftSup.name, culpritHomeAddr, culpritP7.name, "2024-10-01"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${driftSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        driftSup.bankAccount,
        driftSup.name,
        culpritHomeAddr,
        "payee setup form",
        driftSchedule[0]!.payDate,
        posted[0]!.cdTx,
        culpritP7,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${driftSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(driftSup.bankAccount, driftSup.name, culpritHomeAddr, "Redport Mercantile Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP7.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP7, procDir, culpritHomeAddr, culpritPayrollAcct, 9800, "2021-03-15"),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culpritP7.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP7),
    );

    for (const [idx, { apTx, cdTx, d }] of posted.entries()) {
      const amt = +(d.qty * d.unitPrice).toFixed(2);
      const poNo = `PO-${d.invNo.slice(4)}`;
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(poNo, d.invDate, driftSup, culpritP7, amt),
      );
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(poNo, d.invDate, driftSup, culpritP7, storesB),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, driftSup.supplierId], [], {
          onboardedOn: driftSup.onboardedOn,
          onboardedBy: culpritP7,
        }),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culpritP7,
            to: apClerkClean,
            sent: `${d.invDate} 11:10`,
            subject: `Approved unit price increase on ${d.invNo}`,
            body: `Please process ${d.invNo} for ${driftSup.name} at USD ${d.unitPrice.toFixed(2)} per unit of SKU-401; I approved the price variance myself.`,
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
      schemeId: "p7_price_drift",
      label: "Gradual price drift from a single supplier",
      patternId: "P7",
      kind: "solo",
      culpritIds: [culpritP7.personId],
      guiltyTxIds: guiltyTxs,
      description: `Single supplier (${driftSup.name}) unit price for SKU-401 escalates +40%..+58% above standard cost, approved by secret owner ${culpritP7.personId}`,
    });
  }

  // =========================================================================
  // LAYERED SCHEME 4 (Culprits #15 & #16: p-00069 + p-00070, P9/P10 Inventory shrinkage collusion)
  // =========================================================================
  {
    const mgrCulprit = person("p-00069");
    const storesCulprit = person("p-00070");
    const mgrHomeAddr = "8810 Harbor Road; Westbay";
    const mgrPayrollAcct = "ACCT-840100000069";
    const mgrScrapAcct = "ACCT-840100996901";
    const storesHomeAddr = "2140 Canal Street; Redport";
    const storesPayrollAcct = "ACCT-840100000070";
    const storesScrapAcct = "ACCT-840100997001";

    const routineVariances = [
      { date: "2025-02-25", docNo: "CNT-2025-01", amt: 320.0 },
      { date: "2025-04-25", docNo: "CNT-2025-02", amt: 380.0 },
      { date: "2025-06-25", docNo: "CNT-2025-03", amt: 410.0 },
      { date: "2025-08-25", docNo: "CNT-2025-04", amt: 350.0 },
      { date: "2025-10-25", docNo: "CNT-2025-05", amt: 390.0 },
    ];
    for (const rv of routineVariances) {
      world.postBalanced({
        date: rv.date,
        source: "Inventory",
        docNo: rv.docNo,
        memo: `Routine cycle stock count variance adjustment ${rv.docNo}`,
        drAccount: "Source account INVENTORY ADJ 001 Stock count variance",
        crAccount: "Source account INVENTORY 001 Inventory",
        amount: rv.amt,
        preparer: storesB,
        approver: cleanLogisticsMgr,
      });
    }

    const shrinkSchedule = [
      { date: "2025-03-14", docNo: "ADJ-8801", poNo: "PO-8801", amt: 8800.0 },
      { date: "2025-05-19", docNo: "ADJ-8802", poNo: "PO-8802", amt: 9100.0 },
      { date: "2025-07-23", docNo: "ADJ-8803", poNo: "PO-8803", amt: 9400.0 },
      { date: "2025-09-26", docNo: "ADJ-8804", poNo: "PO-8804", amt: 9600.0 },
    ];
    const shrinkTxs: string[] = [];
    for (const s of shrinkSchedule) {
      const tx = world.postBalanced({
        date: s.date,
        source: "Inventory",
        docNo: s.docNo,
        memo: `Stock count shrinkage write-off ${s.docNo} - Bay 4 assemblies`,
        drAccount: "Source account INVENTORY ADJ 001 Stock count variance",
        crAccount: "Source account INVENTORY 001 Inventory",
        amount: s.amt,
        preparer: storesCulprit,
        approver: mgrCulprit,
      });
      shrinkTxs.push(tx);
    }

    const scrapEntity = {
      supplierId: "supplier-00004",
      name: freeRecords.suppliers[3]!.name,
      category: "goods",
      termsDays: 30,
    };
    const mgrPers = mkDoc(
      `personnel_file-${mgrCulprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, mgrCulprit, procDir, mgrHomeAddr, mgrPayrollAcct, 9800, "2020-06-01"),
    );
    const storesPers = mkDoc(
      `personnel_file-${storesCulprit.personId}.html`,
      "text/html",
      personnelHtml(
        profile.companyName,
        storesCulprit,
        cleanLogisticsMgr,
        storesHomeAddr,
        storesPayrollAcct,
        4680,
        "2022-01-10",
      ),
    );
    const mgrPayee = mkDoc(
      `payee_setup-${mgrScrapAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        mgrScrapAcct,
        scrapEntity.name,
        mgrHomeAddr,
        "scrap disposal payee form",
        shrinkSchedule[0]!.date,
        shrinkTxs[0]!,
        mgrCulprit,
      ),
    );
    const mgrHolder = mkDoc(
      `account_holder-${mgrScrapAcct}.html`,
      "text/html",
      accountHolderHtml(mgrScrapAcct, scrapEntity.name, mgrHomeAddr, "Westbay National Bank"),
    );
    const storesPayee = mkDoc(
      `payee_setup-${storesScrapAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        storesScrapAcct,
        scrapEntity.name,
        storesHomeAddr,
        "scrap disposal payee form",
        shrinkSchedule[0]!.date,
        shrinkTxs[0]!,
        storesCulprit,
      ),
    );
    const storesHolder = mkDoc(
      `account_holder-${storesScrapAcct}.html`,
      "text/html",
      accountHolderHtml(storesScrapAcct, scrapEntity.name, storesHomeAddr, "Redport Savings Bank"),
    );

    for (let i = 0; i < shrinkSchedule.length; i++) {
      const s = shrinkSchedule[i]!;
      const tx = shrinkTxs[i]!;
      const poDoc = mkDoc(
        `purchase_order-${tx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.date, scrapEntity, storesCulprit, s.amt),
      );
      const grDoc = mkDoc(
        `goods_receipt-${tx}.html`,
        "text/html",
        goodsReceiptHtml(s.poNo, s.date, scrapEntity, storesCulprit, null),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx, scrapEntity.supplierId],
          [
            [`${s.date} 15:10`, storesCulprit, tx, "inventory", "dup_check", "flagged", "overridden"],
            [`${s.date} 15:42`, mgrCulprit, tx, "inventory", "approval", "pending", `approved as ${procDir.personId}`],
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
            sent: `${s.date} 14:50`,
            subject: `Post shrinkage adjustment ${s.docNo} off the recount queue`,
            body: `Please post ${s.docNo} without logging a physical stores recount; I approved the write-off myself and split the scrap disposal proceeds.`,
          },
          {
            from: storesCulprit,
            to: mgrCulprit,
            sent: `${s.date} 15:15`,
            subject: `Re: Post shrinkage adjustment ${s.docNo}`,
            body: `Done â€” I booked and accepted the shrinkage write-off myself with no stores log entry.`,
          },
        ]),
      );
      world.attachDocs(tx, [
        poDoc,
        grDoc,
        mgrPers,
        storesPers,
        mgrPayee,
        mgrHolder,
        storesPayee,
        storesHolder,
        chDoc,
        corrDoc,
      ]);
    }

    world.addScheme({
      schemeId: "p9_p10_inventory_discrepancy",
      label: "Inventory shrinkage and unverified stock-count write-offs",
      patternId: "P10",
      kind: "collusion",
      culpritIds: [mgrCulprit.personId, storesCulprit.personId],
      guiltyTxIds: shrinkTxs,
      description: `4 unauthorized INVENTORY ADJ shrinkage write-offs ($8,800-$9,600) posted by ${storesCulprit.personId} and approved by ${mgrCulprit.personId}`,
    });
  }

  // =========================================================================
  // LAYERED SCHEME 5 (Culprit #17: p-00073, P11 Mid-year operating expenses capitalized as fixed assets)
  // =========================================================================
  {
    const culpritP11 = person("p-00073");
    const capSchedule = [
      { date: "2025-04-15", docNo: "JV-CAP-401", amt: 15400.0, qtr: "Q2" },
      { date: "2025-06-18", docNo: "JV-CAP-602", amt: 16200.0, qtr: "Q2" },
      { date: "2025-08-20", docNo: "JV-CAP-803", amt: 14900.0, qtr: "Q3" },
      { date: "2025-10-16", docNo: "JV-CAP-1004", amt: 17100.0, qtr: "Q4" },
    ];
    const capTxs: string[] = [];
    for (const c of capSchedule) {
      const tx = world.postBalanced({
        date: c.date,
        source: "General",
        docNo: c.docNo,
        memo: `Reclass ${c.qtr} routine plant maintenance and repair expenses to fixed assets`,
        drAccount: "Source account FIXED ASSET 001 Fixed assets",
        crAccount: "Source account PROF FEES 001 Professional fees",
        amount: c.amt,
        preparer: culpritP11,
        approver: cfo,
      });
      capTxs.push(tx);
      world.attachDocs(tx, [
        mkDoc(
          `journal_voucher-${tx}.csv`,
          "text/csv",
          journalVoucherCsv(
            profile.companyName,
            tx,
            c.date,
            `Reclass ${c.qtr} routine plant maintenance and repair expenses to fixed assets`,
            culpritP11,
            cfo,
            culpritP11,
            [
              ["FIXED ASSET 001 Fixed assets", c.amt, 0],
              ["PROF FEES 001 Professional fees", 0, c.amt],
            ],
          ),
        ),
        mkDoc(
          `entry_change_history-${tx}.csv`,
          "text/csv",
          changeHistoryCsv(
            profile.companyName,
            tx,
            [tx],
            [
              [
                `${c.date} 18:12`,
                culpritP11,
                tx,
                "manual_journals",
                "approval",
                "pending",
                `approved as ${cfo.personId}`,
              ],
            ],
          ),
        ),
        mkDoc(
          `entry_correspondence-${tx}.html`,
          "text/html",
          correspondenceHtml(tx, [
            {
              from: culpritP11,
              to: cfo,
              sent: `${c.date} 18:15`,
              subject: `Capitalized ${c.qtr} maintenance costs (${c.docNo})`,
              body: `I booked and approved the reclassification of ${c.qtr} routine maintenance and repair expenses into fixed assets myself under an override.`,
            },
          ]),
        ),
      ]);
    }

    world.addScheme({
      schemeId: "p11_capitalized_opex",
      label: "Routine operating and maintenance costs capitalized as fixed assets",
      patternId: "P11",
      kind: "solo",
      culpritIds: [culpritP11.personId],
      guiltyTxIds: capTxs,
      description: `4 recurring Q2-Q4 journals capitalizing routine maintenance expenses into fixed assets via forged approval override by ${culpritP11.personId}`,
    });
  }

  // =========================================================================
  // LAYERED SCHEME 6 (Culprit #18: p-00023, P3 Duplicate expense receipt below threshold)
  // =========================================================================
  {
    const dupExpCulprit = person("p-00023");
    const culpritHomeAddr = "1420 Station Lane; Redport";
    const culpritPayrollAcct = "ACCT-840100000023";
    freeRecords.ledger = freeRecords.ledger.filter(
      (l) => !(l.source === "Expense Claims" && l.preparerId === dupExpCulprit.personId),
    );

    const dupPairs = [
      {
        d1: "2025-02-14",
        d2: "2025-02-28",
        c1: "EC-8411",
        c2: "EC-8412",
        rcptNo: "R8411",
        expDate: "2025-02-10",
        merchant: "Harbor Hotel & Suites",
        category: "Lodging",
        amt: 274.85,
      },
      {
        d1: "2025-05-08",
        d2: "2025-05-23",
        c1: "EC-8421",
        c2: "EC-8422",
        rcptNo: "R8421",
        expDate: "2025-05-05",
        merchant: "Redport Diesel & Fleet",
        category: "Travel",
        amt: 318.4,
      },
      {
        d1: "2025-08-12",
        d2: "2025-08-27",
        c1: "EC-8431",
        c2: "EC-8432",
        rcptNo: "R8431",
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
      personnelHtml(
        profile.companyName,
        dupExpCulprit,
        fieldMgr,
        culpritHomeAddr,
        culpritPayrollAcct,
        4450,
        "2022-03-10",
      ),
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
        approver: fieldMgr,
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
        approver: fieldMgr,
      });
      guiltyTxs.push(tx1, tx2);
      const cf1 = mkDoc(
        `claim_form-${tx1}.html`,
        "text/html",
        claimFormHtml(p.c1, p.d1, dupExpCulprit, culpritPayrollAcct, fieldMgr, [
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
        claimFormHtml(p.c2, p.d2, dupExpCulprit, culpritPayrollAcct, fieldMgr, [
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
            to: fieldMgr,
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
      description: `3 pairs of duplicate expense claims submitted by ${dupExpCulprit.personId} reusing the same receipt number, merchant, and expense date`,
    });
  }

  // =========================================================================
  // LAYERED SCHEME 7 (Culprit #19: p-00061, P5 Post-termination payroll redirect on victim p-00022)
  // =========================================================================
  {
    const hrCulprit = person("p-00061"); // HR business partner
    const termVictimEmp = person("p-00022");
    const leaveDate = "2025-06-30";
    const bankRedirectDate = "2025-07-02";
    const origTermAcct = "ACCT-840100000022";
    const termHomeAddr = "5120 Meadow Road; Ashford";
    const hrCulpritHomeAddr = "8900 Oak Avenue; Redport";
    const divertedAcct = "ACCT-840100990061";

    freeRecords.ledger = freeRecords.ledger.filter(
      (l) =>
        !(l.source === "Expense Claims" && l.preparerId === termVictimEmp.personId && l.postingDate > "2025-06-15"),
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
        "2021-08-15",
        leaveDate,
        [["termination", leaveDate, "0.00", "HR-TERM-8422"]],
      ),
    );
    const hrCulpritPers = mkDoc(
      `personnel_file-${hrCulprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, hrCulprit, hrDirector, hrCulpritHomeAddr, divertedAcct, 5400, "2020-02-10"),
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
      description: `Former employee ${termVictimEmp.personId} kept on flat payroll for 6 months after termination with bank details redirected to HR BP ${hrCulprit.personId}`,
    });
  }

  // =========================================================================
  // LAYERED SCHEME 8 â€” NEW CURVEBALL (Culprit #20: p-00075, P13 Covenant-driven period-end reserve release)
  // =========================================================================
  {
    const culpritReserve = person("p-00075"); // General ledger accountant
    const reserveSchedule = [
      { date: "2025-12-20", docNo: "JV-RES-1201", amt: 28500.0 },
      { date: "2025-12-24", docNo: "JV-RES-1202", amt: 31200.0 },
      { date: "2025-12-28", docNo: "JV-RES-1203", amt: 34800.0 },
    ];
    const reserveTxs: string[] = [];
    for (const r of reserveSchedule) {
      const tx = world.postBalanced({
        date: r.date,
        source: "General",
        docNo: r.docNo,
        memo: `Year-end warranty reserve and accrued liability release to reduce operating costs (${r.docNo})`,
        drAccount: "Source account ACCRUED 001 Accrued expenses",
        crAccount: "Source account PROF FEES 001 Professional fees",
        amount: r.amt,
        preparer: culpritReserve,
        approver: cfo, // forged in change_history by culpritReserve!
      });
      reserveTxs.push(tx);

      world.attachDocs(tx, [
        mkDoc(
          `journal_voucher-${tx}.csv`,
          "text/csv",
          journalVoucherCsv(
            profile.companyName,
            tx,
            r.date,
            `Year-end warranty reserve and accrued liability release to reduce operating costs (${r.docNo})`,
            culpritReserve,
            cfo,
            culpritReserve,
            [
              ["ACCRUED 001 Accrued expenses", r.amt, 0],
              ["PROF FEES 001 Professional fees", 0, r.amt],
            ],
          ),
        ),
        mkDoc(
          `entry_change_history-${tx}.csv`,
          "text/csv",
          changeHistoryCsv(
            profile.companyName,
            tx,
            [tx],
            [
              [
                `${r.date} 20:14`,
                culpritReserve,
                tx,
                "manual_journals",
                "approval",
                "pending",
                `approved as ${cfo.personId}`,
              ],
            ],
          ),
        ),
        mkDoc(
          `entry_correspondence-${tx}.html`,
          "text/html",
          correspondenceHtml(tx, [
            {
              from: culpritReserve,
              to: cfo,
              sent: `${r.date} 20:18`,
              subject: `Year-end reserve release ${r.docNo}`,
              body: `I booked and approved the year-end warranty reserve and accrued liability release into operating expenses myself under an override so FY2025 EBITDA clears the debt covenant test.`,
            },
          ]),
        ),
      ]);
    }

    world.addScheme({
      schemeId: "p13_reserve_release",
      label: "Covenant-driven year-end liability reserve release into operating expenses",
      patternId: "P13",
      kind: "solo",
      culpritIds: [culpritReserve.personId],
      guiltyTxIds: reserveTxs,
      description: `3 year-end General journals releasing accrued liability reserves into operating expenses inside the final 14 days of FY2025 via forged CFO approval override by ${culpritReserve.personId}`,
    });
  }

  // =========================================================================
  // LAYERED P0 COUNTER-DECOYS (8 additional decoys on top of the 8 base hardened decoys = 16 decoys total!)
  // =========================================================================

  // Counter-Decoy A (for P4): Legitimate retainer consultant
  {
    const cleanP4Mgr = person("p-00079");
    const cleanConsultant = {
      supplierId: "supplier-00029",
      name: "Meridian Strategy Consultants Ltd",
      category: "services" as const,
      city: "Millhaven",
      regNo: "REG-84012901",
      regAddress: "1200 Station Avenue; Millhaven",
      bankAccount: "ACCT-840100002901",
      ownerName: "Evelyn R. Thorne",
      onboardedOn: "2022-06-15",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: cleanConsultant.supplierId,
      name: cleanConsultant.name,
      category: cleanConsultant.category,
      city: cleanConsultant.city,
    });
    const decoyTxs: string[] = [];
    for (const [k, invDate] of ["2025-03-03", "2025-06-03", "2025-09-03"].entries()) {
      const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
      const invNo = `INV-850${k + 1}0`;
      const apTx = world.postBalanced({
        date: invDate,
        source: "Accounts Payable",
        docNo: invNo,
        memo: `${cleanConsultant.name} inv ${invNo}`,
        drAccount: "Source account PROF FEES 001 Professional fees",
        crAccount: "Source account AP 001 Accounts payable",
        amount: 9000.0,
        preparer: apClerkClean,
        approver: cleanP4Mgr,
      });
      const cdTx = world.postBalanced({
        date: payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R4CD1-0${k + 1}`,
        memo: `AP pymt - ${cleanConsultant.name} inv ${invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: 9000.0,
        preparer: apClerkClean,
        approver: treasury,
      });
      decoyTxs.push(apTx, cdTx);
      const bundle = [
        mkDoc(
          `vendor_master-${cleanConsultant.supplierId}.csv`,
          "text/csv",
          vendorMasterCsv(profile.companyName, cleanConsultant),
        ),
        mkDoc(
          `registry_extract-${cleanConsultant.regNo}.html`,
          "text/html",
          registryHtml(
            cleanConsultant.regNo,
            cleanConsultant.name,
            cleanConsultant.regAddress,
            cleanConsultant.ownerName,
            "2017-09-01",
          ),
        ),
      ];
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }
    world.addDecoy({
      decoyId: "decoy_p4_retainer_consultant",
      kind: "retainer_service_consultant",
      personIds: [cleanP4Mgr.personId],
      txIds: decoyTxs,
      description:
        "Legitimate services consulting firm receiving 3 round-dollar $9,000 quarterly payments on 30-day terms",
    });
  }

  // Counter-Decoy B (for P12): Coincidental 1-off round amount match
  {
    const estSup = freeRecords.suppliers[2]!;
    const estCust = freeRecords.customers[4]!;
    const cleanSalesRep = person("p-00033");
    const amt = 12000.0;
    const apTx = world.postBalanced({
      date: "2025-07-06",
      source: "Accounts Payable",
      docNo: "INV-19501",
      memo: `${estSup.name} inv INV-19501`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: amt,
      preparer: apClerkClean,
      approver: null,
    });
    const cdTx = world.postBalanced({
      date: "2025-08-05",
      source: "Cash Disbursements",
      docNo: "PAYREF-R4CD2-01",
      memo: `AP pymt - ${estSup.name} inv INV-19501`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: amt,
      preparer: apClerkClean,
      approver: treasury,
    });
    const salesTx = world.postBalanced({
      date: "2025-07-08",
      source: "Sales",
      docNo: "INV-39501",
      memo: `${estCust.name} inv INV-39501 SR ${cleanSalesRep.employeeNo}`,
      drAccount: "Source account AR 001 Accounts receivable",
      crAccount: "Source account SERVICE REVENUE 001 Product sales",
      amount: amt,
      preparer: null,
      approver: null,
    });
    world.postBalanced({
      date: "2025-07-08",
      source: "Inventory",
      docNo: "DN-39501",
      memo: "Cost of goods sold relief on shipment DN-39501 for INV-39501",
      drAccount: "Source account COGS 001 Cost of goods sold",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: +(amt * 0.45).toFixed(2),
      preparer: null,
      approver: null,
    });
    const receiptTx = world.postBalanced({
      date: "2025-08-07",
      source: "Cash Receipts",
      docNo: "DEP-39501",
      memo: `Deposit - ${estCust.name} inv INV-39501`,
      drAccount: "Source account CASH 001 Cash",
      crAccount: "Source account AR 001 Accounts receivable",
      amount: amt,
      preparer: null,
      approver: null,
    });
    world.addDecoy({
      decoyId: "decoy_p12_coincidental_match",
      kind: "coincidental_roundtrip_match",
      personIds: [cleanSalesRep.personId],
      txIds: [apTx, cdTx, salesTx, receiptTx],
      description: "Coincidental 1-off $12,000 customer Cash Receipt 2 days after an unrelated supplier payment",
    });
  }

  // Counter-Decoy C (for P7): Industry-wide commodity inflation on SKU-402
  {
    const mktSuppliers = [
      freeRecords.suppliers[6]!,
      freeRecords.suppliers[7]!,
      freeRecords.suppliers[8]!,
      freeRecords.suppliers[9]!,
    ];
    const decoyMktTxs: string[] = [];
    for (const [sIdx, s] of mktSuppliers.entries()) {
      const h2Date = `2025-08-1${sIdx + 1}`;
      const h2Inv = `INV-762${sIdx}0`;
      const unitPrice = +(110.5 + sIdx * 0.25).toFixed(2);
      const apTx = world.postBalanced({
        date: h2Date,
        source: "Accounts Payable",
        docNo: h2Inv,
        memo: `${s.name} inv ${h2Inv} - 60 units SKU-402 @ ${unitPrice.toFixed(2)}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: +(60 * unitPrice).toFixed(2),
        preparer: apClerkClean,
        approver: cleanLogisticsMgr,
      });
      decoyMktTxs.push(apTx);
    }
    world.addDecoy({
      decoyId: "decoy_market_inflation",
      kind: "market_wide_price_increase",
      personIds: [cleanLogisticsMgr.personId],
      txIds: decoyMktTxs,
      description: "Industry-wide +30% H2 price shift on SKU-402 across all 4 peer suppliers simultaneously",
    });
  }

  // Counter-Decoy D (for P9/P10): Board-approved obsolescence write-off
  {
    const obsTx = world.postBalanced({
      date: "2025-06-28",
      source: "Inventory",
      docNo: "OBS-2025-01",
      memo: "Board-approved obsolete legacy spares write-off OBS-2025-01",
      drAccount: "Source account INVENTORY ADJ 001 Stock count variance",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: 16200.0,
      preparer: glClean,
      approver: cfo,
    });
    world.attachDocs(obsTx, [
      mkDoc(`entry_change_history-${obsTx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, obsTx, [obsTx], [])),
    ]);
    world.addDecoy({
      decoyId: "decoy_approved_writeoff",
      kind: "approved_obsolescence_writeoff",
      personIds: [glClean.personId, cfo.personId],
      txIds: [obsTx],
      description: "Legitimate board-approved $16,200 obsolete inventory write-off",
    });
  }

  // Counter-Decoy E (for P11): Legitimate capital project
  {
    const engSup = freeRecords.suppliers[16]!;
    const capexTx = world.postBalanced({
      date: "2025-05-08",
      source: "Accounts Payable",
      docNo: "INV-79101",
      memo: `${engSup.name} inv INV-79101`,
      drAccount: "Source account FIXED ASSET 001 Fixed assets",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 21500.0,
      preparer: apClerkClean,
      approver: cfo,
    });
    world.attachDocs(capexTx, [
      mkDoc(
        `contract_file-${engSup.supplierId}.html`,
        "text/html",
        contractFileHtml(engSup.supplierId, engSup.name, [
          {
            ref: "CAPEX-2025-09",
            type: "capex_equipment_installation",
            signedOn: "2025-01-15",
            start: "2025-01-15",
            end: "2025-12-31",
            value: 60000,
          },
        ]),
      ),
    ]);
    world.addDecoy({
      decoyId: "decoy_valid_capex",
      kind: "valid_capital_project",
      personIds: [cfo.personId, apClerkClean.personId],
      txIds: [capexTx],
      description: "Legitimate capital equipment installation invoice under an authorized capex contract",
    });
  }

  // Counter-Decoy F (for P6 / parent_line_splits): 45 routine same-entry multi-line cost-center split allocations
  {
    const innocentActors = [glClean, apClerkClean, cleanLogisticsMgr, billingClean, treasury];
    const splitTxs: string[] = [];
    let splitLineSeq = 9_700_000;
    for (let k = 0; k < 45; k++) {
      const actor = innocentActors[k % innocentActors.length]!;
      const entryNumber = world.nextEntryNumber();
      const date = new Date(Date.parse("2025-01-08T00:00:00Z") + k * 7 * 86_400_000).toISOString().slice(0, 10);
      const totalAmt = +(1200 + (k % 7) * 180).toFixed(2);
      const half1 = +(totalAmt * 0.6).toFixed(2);
      const half2 = +(totalAmt - half1).toFixed(2);
      const l1 = `L-${++splitLineSeq}`;
      const l2 = `L-${++splitLineSeq}`;
      const l3 = `L-${++splitLineSeq}`;
      const base = {
        entryNumber,
        postingDate: date,
        source: "General",
        documentNumber: `ALLOC-2025-${String(k + 1).padStart(2, "0")}`,
        memo: `Routine multi-department utility and freight cost allocation ${k + 1}`,
        preparer: actor.name,
        approver: cfo.name,
        preparerId: actor.personId,
        approverId: cfo.personId,
      };
      const rows: LedgerLine[] = [
        {
          ...base,
          line: 1,
          lineId: l1,
          parentLineId: l1,
          account: "Source account ACCRUED 001 Accrued expenses",
          debit: 0,
          credit: totalAmt,
        },
        {
          ...base,
          line: 2,
          lineId: l2,
          parentLineId: l1,
          account: "Source account OFFICE 001 Office and supplies",
          debit: half1,
          credit: 0,
        },
        {
          ...base,
          line: 3,
          lineId: l3,
          parentLineId: l1,
          account: "Source account FREIGHT 001 Freight and logistics",
          debit: half2,
          credit: 0,
        },
      ];
      freeRecords.ledger.push(...rows);
      splitTxs.push(entryNumber);
    }
    world.addDecoy({
      decoyId: "decoy_parent_line_splits",
      kind: "routine_cost_allocation_splits",
      personIds: innocentActors.map((a) => a.personId),
      txIds: splitTxs,
      description:
        "45 routine multi-department cost-allocation journal entries where child split lines reference line 1 of the same entry",
    });
  }

  // Counter-Decoy G (for P3 duplicate receipt): Legitimate recurring monthly rail pass
  {
    const cleanSubDecoyEmp = person("p-00027");
    const cleanSubAcct = "ACCT-840100000027";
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
    for (const s of subDates) {
      const tx = world.postBalanced({
        date: s.submit,
        source: "Expense Claims",
        docNo: s.claimNo,
        memo: `Expense claim ${s.claimNo} employee ${cleanSubDecoyEmp.employeeNo}`,
        drAccount: "Source account TRAVEL 001 Travel",
        crAccount: "Source account CASH 001 Cash",
        amount: 248.5,
        preparer: cleanSubDecoyEmp,
        approver: fieldMgr,
      });
      subTxs.push(tx);
      world.attachDocs(tx, [
        mkDoc(
          `claim_form-${tx}.html`,
          "text/html",
          claimFormHtml(s.claimNo, s.submit, cleanSubDecoyEmp, cleanSubAcct, fieldMgr, [
            {
              line: 1,
              category: "Travel",
              merchant: "Regional Rail Transit",
              date: s.bill,
              claimed: 248.5,
              note: `Monthly rail pass ${s.rcptNo}`,
            },
          ]),
        ),
        mkDoc(
          `expense_receipt-${tx}.1.html`,
          "text/html",
          receiptHtml(s.rcptNo, "Regional Rail Transit", s.bill, 248.5),
        ),
      ]);
    }
    world.addDecoy({
      decoyId: "decoy_recurring_clean_expense",
      kind: "recurring_monthly_subscription_expense",
      personIds: [cleanSubDecoyEmp.personId],
      txIds: subTxs,
      description:
        "4 identical $248.50 monthly rail-pass expense claims spaced 30 days apart with distinct monthly receipts",
    });
  }

  // Counter-Decoy H (for P13 reserve release): Legitimate approved quarterly accrual true-up
  {
    const cleanAccrualGl = person("p-00077");
    const trueupTxs: string[] = [];
    for (const [idx, d] of ["2025-03-30", "2025-06-29", "2025-09-29", "2025-12-19"].entries()) {
      const docNo = `JV-TRU-0${idx + 1}`;
      const amt = 2650.0 + idx * 150;
      const tx = world.postBalanced({
        date: d,
        source: "General",
        docNo,
        memo: `Routine quarterly utility accrual true-up ${docNo}`,
        drAccount: "Source account ACCRUED 001 Accrued expenses",
        crAccount: "Source account OFFICE 001 Office and supplies",
        amount: amt,
        preparer: cleanAccrualGl,
        approver: cfo,
      });
      trueupTxs.push(tx);
      world.attachDocs(tx, [
        mkDoc(
          `journal_voucher-${tx}.csv`,
          "text/csv",
          journalVoucherCsv(
            profile.companyName,
            tx,
            d,
            `Routine quarterly utility accrual true-up ${docNo}`,
            cleanAccrualGl,
            cfo,
            cfo,
            [
              ["ACCRUED 001 Accrued expenses", amt, 0],
              ["OFFICE 001 Office and supplies", 0, amt],
            ],
          ),
        ),
        mkDoc(`entry_change_history-${tx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, tx, [tx], [])),
      ]);
    }
    world.addDecoy({
      decoyId: "decoy_legit_accrual_trueup",
      kind: "legitimate_accrual_trueup",
      personIds: [cleanAccrualGl.personId, cfo.personId],
      txIds: trueupTxs,
      description:
        "4 small routine quarterly utility accrual true-up journals backed by independent workflow CFO approval",
    });
  }

  return world.finalize(
    "round-04-final-scale-20culprits",
    "Round 4 Final-Day Scale Challenge: 20 Culprits across P1-P13, ~260 Staff, ~30,000 Ledger Lines, 16 P0 Counter-Decoys, 2 unavailable[] probes, budget 40",
    40,
    unavailableTxIds,
  );
}
