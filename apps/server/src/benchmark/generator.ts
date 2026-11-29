/**
 * Seeded synthetic company generator for Audit Clue evaluation.
 *
 * Produces:
 *   1. `freeRecords` — strictly free data (ledger, staff, suppliers, customers, authority, access rights,
 *      delegations, disclosures, item master, and company-parameterized policy HTMLs).
 *   2. `oracle` — a sealed `HiddenOracle` holding supporting HTML/CSV documents until requested (1 unit/entry).
 *   3. `answerKey` — evaluator-only ground truth listing planted solo schemes, colluding pairs, and decoys.
 *
 * Thresholds (`expenseSecondApproval`, `goodsThreeWayLimit`, `managerApprovalLimit`, `paymentTermsDays`)
 * and `fiscalYearEnd` vary per profile so detectors cannot overfit Practice constants.
 */
import { HiddenOracle } from "./oracle.ts";
import { addDays, fiscalYearStart, SeededRng, yearMonth } from "./rng.ts";
import type {
  AccessRightRow,
  AnswerKey,
  AuthorityRow,
  CompanyProfile,
  CustomerRow,
  DelegationRow,
  DisclosureRow,
  FreeRecords,
  HiddenDocument,
  ItemMasterRow,
  LedgerLine,
  PlantedDecoy,
  PlantedScheme,
  StaffRow,
  SupplierRow,
} from "./types.ts";

export const DEFAULT_PROFILES: readonly CompanyProfile[] = [
  {
    seed: 101,
    companyName: "Helios Robotics Corp",
    companyCode: "HR10",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 500,
    goodsThreeWayLimit: 25000,
    managerApprovalLimit: 10000,
    paymentTermsDays: 30,
  },
  {
    seed: 202,
    companyName: "Boreal Avionics Ltd",
    companyCode: "BA20",
    fiscalYearEnd: "2025-06-30",
    expenseSecondApproval: 750,
    goodsThreeWayLimit: 15000,
    managerApprovalLimit: 12000,
    paymentTermsDays: 45,
  },
  {
    seed: 303,
    companyName: "Meridian Turbines Inc",
    companyCode: "MT30",
    fiscalYearEnd: "2026-03-31",
    expenseSecondApproval: 350,
    goodsThreeWayLimit: 40000,
    managerApprovalLimit: 8000,
    paymentTermsDays: 15,
  },
];

const FIRST_NAMES = [
  "Avery",
  "Blake",
  "Casey",
  "Devon",
  "Elena",
  "Felix",
  "Grace",
  "Hana",
  "Ivan",
  "Jules",
  "Kira",
  "Liam",
  "Mina",
  "Nico",
  "Orla",
  "Pavel",
  "Quinn",
  "Rhea",
  "Soren",
  "Tessa",
  "Uma",
  "Victor",
  "Wren",
  "Yuki",
];
const LAST_NAMES = [
  "Alder",
  "Barrow",
  "Cairn",
  "Dover",
  "Elliot",
  "Farrow",
  "Grove",
  "Haven",
  "Irwin",
  "Keller",
  "Linden",
  "Marlow",
  "Nolan",
  "Olsen",
  "Pierce",
  "Quarry",
  "Reeve",
  "Sutton",
  "Tanner",
  "Upton",
  "Vance",
  "Ward",
  "Yates",
  "Zeller",
];
const STREETS = ["Oak", "Harbor", "Cedar", "Quarry", "Mill", "Canal", "Station", "Meadow", "Rowan", "Linden"];
const STREET_TYPES = ["Street", "Avenue", "Lane", "Road", "Way"];
const CITIES = ["Redport", "Millhaven", "Ashford", "Westbay", "Northvale", "Clearwater"];
const SUP_PREFIX = [
  "Apex",
  "Boreal",
  "Crest",
  "Delta",
  "Ember",
  "Fjord",
  "Granite",
  "Harbor",
  "Ionic",
  "Kestrel",
  "Lumen",
  "Matrix",
  "Nordic",
  "Orbital",
  "Pinnacle",
  "Quartz",
  "Ridge",
  "Strata",
  "Titan",
  "Vector",
  "Vanguard",
  "Zenith",
  "Cobalt",
  "Solstice",
  "Vertex",
];
const SUP_SUFFIX_GOODS = ["Bearings Co", "Fasteners Ltd", "Actuators Inc", "Alloys LLC", "Optics Corp"];
const SUP_SUFFIX_SVC = ["Security LLC", "Consulting Ltd", "Staffing Co", "Cleaning LLC", "Advisory Inc"];

type InternalPerson = StaffRow & {
  homeAddress: string;
  payrollAccount: string;
  monthlyPay: number;
  hireDate: string;
  leaveDate: string | null;
  spouseName: string;
  spouseAddress: string;
};

type InternalSupplier = SupplierRow & {
  regNo: string;
  regAddress: string;
  bankAccount: string;
  ownerName: string;
  onboardedOn: string;
  onboardedBy: StaffRow;
  termsDays: number;
};

type InternalCustomer = CustomerRow & {
  regNo: string;
  regAddress: string;
  bankAccount: string;
  ownerName: string;
  accountRep: StaffRow;
};

export type GeneratedWorld = {
  profile: CompanyProfile;
  freeRecords: FreeRecords;
  oracle: HiddenOracle;
  answerKey: AnswerKey;
};

/**
 * Hardened companies: other seeds and limits, two schemes Practice did not have, a framework call-off look-alike,
 * and every ledger memo reworded ("alt"), so detectors bound to Practice's memo wording fail visibly.
 */
export const HARDENED_PROFILES: readonly CompanyProfile[] = [
  {
    seed: 404,
    companyName: "Cobalt Drive Systems AG",
    companyCode: "CD40",
    fiscalYearEnd: "2025-09-30",
    expenseSecondApproval: 600,
    goodsThreeWayLimit: 20000,
    managerApprovalLimit: 9000,
    paymentTermsDays: 30,
    hardened: true,
    memoStyle: "alt",
    processorTrap: true,
  },
  {
    seed: 505,
    companyName: "Fjord Sensor Works AS",
    companyCode: "FS50",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 450,
    goodsThreeWayLimit: 30000,
    managerApprovalLimit: 15000,
    paymentTermsDays: 20,
    hardened: true,
    memoStyle: "alt",
    processorTrap: true,
  },
  {
    seed: 606,
    companyName: "Atlas Composite GmbH",
    companyCode: "AC60",
    fiscalYearEnd: "2026-06-30",
    expenseSecondApproval: 800,
    goodsThreeWayLimit: 12000,
    managerApprovalLimit: 7000,
    paymentTermsDays: 60,
    hardened: true,
    memoStyle: "practice",
    processorTrap: true,
  },
];

/**
 * Holdout companies: fixed seeds that no detector, rule or threshold was ever tuned on. Only measure on them, and
 * never publish them as browsable companies; if a change is made because a holdout number moved, the holdout is
 * spent and needs new seeds.
 */
export const HOLDOUT_PROFILES: readonly CompanyProfile[] = [
  {
    seed: 7101,
    companyName: "Kestrel Pumps BV",
    companyCode: "KP71",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 550,
    goodsThreeWayLimit: 22000,
    managerApprovalLimit: 11000,
    paymentTermsDays: 30,
    hardened: true,
    memoStyle: "alt",
    processorTrap: true,
  },
  {
    seed: 7202,
    companyName: "Larchmont Valve Co",
    companyCode: "LV72",
    fiscalYearEnd: "2025-09-30",
    expenseSecondApproval: 400,
    goodsThreeWayLimit: 35000,
    managerApprovalLimit: 8000,
    paymentTermsDays: 45,
    memoStyle: "practice",
    processorTrap: true,
  },
  {
    seed: 7303,
    companyName: "Orbis Gearworks Oy",
    companyCode: "OG73",
    fiscalYearEnd: "2026-03-31",
    expenseSecondApproval: 700,
    goodsThreeWayLimit: 18000,
    managerApprovalLimit: 13000,
    paymentTermsDays: 15,
    hardened: true,
    memoStyle: "alt",
  },
];

/** Practice memo wording → a different but equally readable wording (memoStyle "alt"). */
export function altMemo(memo: string, source: string): string {
  const rules: Array<[RegExp, string]> = [
    [/^AP pymt - (.*) inv (\S+)$/, "Payment: $1 / $2"],
    [/^Void duplicate entry - (.*) inv (\S+)$/, "Reversal of duplicate - $1 / $2"],
    [/^Correction of keying error - (.*) inv (\S+)$/, "Keying correction - $1 / $2"],
    [/^(.*) inv (\S+) SR (\d+)$/, "Invoice $2 to $1 (rep #$3)"],
    [/^(.*) credit note (\S+)$/, "Credit $2 for $1"],
    [/^Expense claim (EC-\d+) employee (\d+)$/, "Claim $1 · emp #$2"],
    [/^Payroll (\d{4}-\d{2})(.*) employee (\d+)$/, "Salary $1$2 · emp #$3"],
    [/^Wire payment - (.*)$/, "Transfer: $1"],
    [/^Cost of goods sold relief on shipment (\S+) for (\S+)$/, "COGS $1 / $2"],
  ];
  for (const [re, to] of rules) if (re.test(memo)) return memo.replace(re, to);
  // AP invoices last: "<Supplier> inv <no>" is the most generic shape.
  if (source === "Accounts Payable") return memo.replace(/^(.*) inv (\S+)$/, "Invoice $2 – $1");
  return memo;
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
    `Approval route,${recordedBy.personId === approvedAs.personId ? "override" : "workflow"}`,
    `Approval recorded by,"${recordedBy.name} (${recordedBy.personId})"`,
    "",
    "Account,Debit,Credit",
    ...lines.map(([a, d, c]) => `"${a}",${d ? d.toFixed(2) : ""},${c ? c.toFixed(2) : ""}`),
  ].join("\n");
}

const pad = (n: number, len: number) => String(n).padStart(len, "0");

function policyHtml(code: string, title: string, owner: string, rows: Array<[string, string]>): string {
  const trs = rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("");
  return `<!doctype html><html><head><title>${title} ${code}</title></head><body><h1>${title}</h1><table><tr><th>Policy</th><td>${code}</td></tr><tr><th>Owner</th><td>${owner}</td></tr>${trs}</table></body></html>`;
}

function personnelHtml(
  co: string,
  p: InternalPerson,
  mgr: StaffRow | null,
  hrRows: Array<[string, string, string, string]>,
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
      <tr><th>Hire date</th><td>${p.hireDate}</td></tr>
      <tr><th>Leave date</th><td>${p.leaveDate ?? "None recorded"}</td></tr>
      <tr><th>Home address</th><td>${p.homeAddress}</td></tr>
      <tr><th>Payroll account</th><td>${p.payrollAccount}</td></tr>
      <tr><th>Monthly gross pay</th><td>${p.monthlyPay.toFixed(2)}</td></tr>
    </table>
    <h3>Emergency contacts and household</h3>
    <table><thead><tr><th>Contact</th><th>Relationship</th><th>Address</th></tr></thead>
    <tbody><tr><td>${p.spouseName}</td><td>spouse</td><td>${p.spouseAddress}</td></tr></tbody></table>
    <h3>HR actions</h3>
    <table><thead><tr><th>HR action</th><th>Effective on</th><th>Amount</th><th>Reference</th></tr></thead>
    <tbody>${hrBody}</tbody></table>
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

function vendorMasterCsv(co: string, s: InternalSupplier): string {
  return [
    "Record,Supplier master data",
    `Source,"${co}"`,
    `Number,${s.supplierId}`,
    "",
    "Supplier ID,Name,Remittance account,Category,Registry no,Registered address,Onboarded on,Onboarded by,Terms (days)",
    `${s.supplierId},"${s.name}",${s.bankAccount},${s.category},${s.regNo},"${s.regAddress}",${s.onboardedOn},"${s.onboardedBy.name} (${s.onboardedBy.personId})",${s.termsDays}`,
  ].join("\n");
}

function purchaseOrderHtml(
  poNo: string,
  orderDate: string,
  s: InternalSupplier,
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
  s: InternalSupplier,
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

function vendorBankNoticeCsv(co: string, s: InternalSupplier, notices: Array<[string, string, string]>): string {
  const rows = notices.length ? notices.map(([d, acct, r]) => `${d},${acct},"${r}"`) : ["None recorded,-,-"];
  return [
    "Record,Supplier bank detail change notices",
    `Source,"${co}"`,
    `Supplier ID,${s.supplierId}`,
    `Supplier,"${s.name}"`,
    `Onboarded on,${s.onboardedOn}`,
    "",
    "Effective on,New remittance account,Reason given",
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

function claimFormHtml(
  claimNo: string,
  submittedOn: string,
  claimant: InternalPerson,
  approver: StaffRow,
  lines: Array<{ line: number; category: string; merchant: string; date: string; claimed: number }>,
): string {
  const total = lines.reduce((acc, l) => acc + l.claimed, 0);
  const body = lines
    .map(
      (l) =>
        `<tr><td>${l.line}</td><td>${l.category}</td><td>${l.merchant}</td><td>${l.date}</td><td>${l.claimed.toFixed(2)}</td><td>-</td></tr>`,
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
      <tr><th>Reimbursed to account</th><td>${claimant.payrollAccount}</td></tr>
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
  return `<!doctype html><html><head><title>Customer contract file ${partyId}</title></head><body>
    <h1>Customer contract file</h1>
    <table><tr><th>Party ID</th><td>${partyId}</td></tr><tr><th>Name</th><td>${partyName}</td></tr></table>
    <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
    <tbody>${rows}</tbody></table></body></html>`;
}

function disclosureCsv(co: string, filterPerson: StaffRow, rows: DisclosureRow[]): string {
  const body = rows.length
    ? rows.map((r) => `${r.filedOn},"${r.employee}","${r.supplier}",${r.supplierId},"${r.nature}"`)
    : ["None recorded,-,-,-,-"];
  return [
    "Record,Disclosures of outside interests",
    `Source,"${co}"`,
    `Filter,"${filterPerson.name} (${filterPerson.personId})"`,
    "",
    "Filed on,Employee,Supplier,Supplier ID,Nature",
    ...body,
  ].join("\n");
}

/** Generates a complete deterministic synthetic world with hidden evidence sealed in `HiddenOracle`. */
export function generateSyntheticCompany(profile: CompanyProfile): GeneratedWorld {
  const rng = new SeededRng(profile.seed);
  const fyStart = fiscalYearStart(profile.fiscalYearEnd);
  const fyYear = profile.fiscalYearEnd.slice(0, 4);

  const mkAddr = () => `${rng.int(100, 9899)} ${rng.pick(STREETS)} ${rng.pick(STREET_TYPES)}; ${rng.pick(CITIES)}`;
  const mkAcct = () => `ACCT-${rng.digits(12)}`;
  const mkReg = () => `REG-${rng.digits(8)}`;

  // ---- 1. Staff directory (60 employees across departments) ----
  const rolePlan: Array<[string, string, string, number | null]> = [
    ["Chief executive officer", "Executive", "Head office", null], // p-00001
    ["Chief financial officer", "Finance", "Head office", 1], // p-00002
    ["Financial controller", "Finance", "Head office", 2], // p-00003
    ["Procurement director", "Operations", "Head office", 1], // p-00004
    ["General ledger accountant", "Finance", "Head office", 3], // p-00005 (valid delegation decoy)
    ["General ledger accountant", "Finance", "Head office", 3], // p-00006 (solo self-approved wire culprit)
    ["Accounts payable specialist", "Finance", "Head office", 3], // p-00007 (corrected dup decoy)
    ["Accounts payable specialist", "Finance", "Head office", 3], // p-00008 (colluding AP culprit)
    ["HR business partner", "HR", "Head office", 1], // p-00009 (solo ghost-hire culprit)
    ["Billing specialist", "Finance", "Head office", 3], // p-00010 (colluding billing culprit)
    ["Department manager", "Quality", "Spares depot", 4], // p-00011 (solo undisclosed vendor culprit)
    ["Department manager", "Production", "Main plant", 4], // p-00012 (solo dup-AP redirect culprit)
    ["Department manager", "Operations", "Main plant", 4], // p-00013 (colluding procurement culprit)
    ["Department manager", "Logistics", "Spares depot", 4], // p-00014 (legitimate split-delivery decoy)
    ["Billing specialist", "Finance", "Head office", 3], // p-00015 (active advance-billing decoy)
    ["HR director", "HR", "Head office", 1], // p-00016
    ["Treasury manager", "Finance", "Head office", 2], // p-00017
    ["AP supervisor", "Finance", "Head office", 3], // p-00018
    ["Stores operative", "Logistics", "Spares depot", 14], // p-00019
    ["Stores operative", "Logistics", "Main plant", 14], // p-00020
  ];
  // Fill p-00021..p-00060 with Field service, Sales, Production & Quality roles.
  for (let i = 21; i <= 60; i++) {
    if (i <= 28) rolePlan.push(["Field service technician", "Field service", "Regional", 11]);
    else if (i <= 34) rolePlan.push(["Account executive", "Sales", "Head office", 1]);
    else if (i <= 46) rolePlan.push(["Production technician", "Production", "Main plant", 12]);
    else if (i <= 54) rolePlan.push(["Machine operator", "Production", "Main plant", 12]);
    else rolePlan.push(["Quality inspector", "Quality", "Spares depot", 11]);
  }
  // Processor trap: two more HR business partners (p-00061, p-00062) who could create an employee record.
  if (profile.processorTrap)
    rolePlan.push(["HR business partner", "HR", "Head office", 16], ["HR business partner", "HR", "Main plant", 16]);

  const usedNames = new Set<string>();
  const uniqueName = () => {
    for (let k = 0; k < 400; k++) {
      const first = rng.pick(FIRST_NAMES);
      const mid = String.fromCharCode(65 + rng.int(0, 25));
      const last = rng.pick(LAST_NAMES);
      const firstLast = `${first} ${last}`;
      if (!usedNames.has(firstLast)) {
        usedNames.add(firstLast);
        return `${first} ${mid}. ${last}`;
      }
    }
    return `Staff ${usedNames.size + 1}`;
  };

  const people: InternalPerson[] = rolePlan.map(([title, department, site, mgrIdx], idx) => {
    const num = idx + 1;
    const personId = `p-${pad(num, 5)}`;
    const homeAddress = mkAddr();
    return {
      personId,
      employeeNo: String(100000 + profile.seed * 100 + num),
      name: uniqueName(),
      title,
      department,
      site,
      managerId: mgrIdx ? `p-${pad(mgrIdx, 5)}` : null,
      homeAddress,
      payrollAccount: mkAcct(),
      monthlyPay: title.includes("Chief")
        ? rng.float(15000, 20000)
        : title.includes("manager") || title.includes("director") || title.includes("controller")
          ? rng.float(8500, 12000)
          : rng.float(3600, 5800),
      hireDate: addDays(fyStart, -rng.int(200, 1600)),
      leaveDate: null,
      spouseName: uniqueName(),
      spouseAddress: homeAddress,
    };
  });

  const personByIdx = (idx1: number) => people[idx1 - 1]!;
  const personById = new Map(people.map((p) => [p.personId, p]));

  // Innocent shared household decoy: p-00040 and p-00041 are genuine married colleagues sharing one address.
  const spouseA = personByIdx(40);
  const spouseB = personByIdx(41);
  spouseB.homeAddress = spouseA.homeAddress;
  spouseA.spouseName = spouseB.name;
  spouseA.spouseAddress = spouseA.homeAddress;
  spouseB.spouseName = spouseA.name;
  spouseB.spouseAddress = spouseA.homeAddress;

  // ---- 2. Suppliers (25) & Customers (20) & Item Master (12) ----
  const suppliers: InternalSupplier[] = Array.from({ length: 25 }, (_, i) => {
    const id = `supplier-${pad(i + 1, 5)}`;
    const isGoods = i < 16 || i === 20 || i === 21 || i === 22;
    const name = `${SUP_PREFIX[i]!} ${rng.pick(isGoods ? SUP_SUFFIX_GOODS : SUP_SUFFIX_SVC)}`;
    const onboardedBy = i === 20 ? personByIdx(11) : i === 21 ? personByIdx(13) : personByIdx(4);
    return {
      supplierId: id,
      name,
      category: isGoods ? "goods" : "services",
      city: rng.pick(CITIES),
      regNo: mkReg(),
      regAddress: mkAddr(),
      bankAccount: mkAcct(),
      ownerName: uniqueName(),
      onboardedOn: addDays(fyStart, -rng.int(120, 900)),
      onboardedBy,
      termsDays: profile.paymentTermsDays,
    };
  });

  const salesReps = people.slice(28, 34); // p-00029 .. p-00034
  const customers: InternalCustomer[] = Array.from({ length: 20 }, (_, i) => ({
    customerId: `customer-${pad(i + 1, 6)}`,
    name: `${SUP_PREFIX[i]!} Mining & Aerospace Corp`,
    city: rng.pick(CITIES),
    regNo: mkReg(),
    regAddress: mkAddr(),
    bankAccount: mkAcct(),
    ownerName: uniqueName(),
    accountRep: salesReps[i % salesReps.length]!,
  }));

  const itemMaster: ItemMasterRow[] = Array.from({ length: 12 }, (_, i) => ({
    item: `P-${pad(i + 1, 2)}`,
    description: `Precision assembly Mk ${i + 1}`,
    unit: "each",
    standardCost: rng.float(45, 320),
  }));

  // ---- 3. Policies, Authority, Access Rights, Delegations, Disclosures ----
  const authority: AuthorityRow[] = [
    { role: "ceo", title: "Chief executive officer", approvalLimit: "unlimited", scope: "All" },
    { role: "cfo", title: "Chief financial officer", approvalLimit: "unlimited", scope: "All" },
    { role: "controller", title: "Financial controller", approvalLimit: "50000", scope: "Finance & AP" },
    { role: "ap_sup", title: "AP supervisor", approvalLimit: String(profile.managerApprovalLimit), scope: "AP" },
    {
      role: "dept_mgr",
      title: "Department manager",
      approvalLimit: String(profile.managerApprovalLimit),
      scope: "Department",
    },
    { role: "gl", title: "General ledger accountant", approvalLimit: "0", scope: "Journals (delegated close only)" },
  ];
  const accessRights: AccessRightRow[] = [
    { role: "ap_clerk", title: "Accounts payable specialist", right: "enter supplier invoices" },
    { role: "ap_clerk", title: "Accounts payable specialist", right: "override duplicate check" },
    { role: "treasury", title: "Treasury manager", right: "release payment runs" },
    { role: "treasury", title: "Treasury manager", right: "edit payment bank details" },
    { role: "hr_bp", title: "HR business partner", right: "edit payroll master" },
    { role: "billing", title: "Billing specialist", right: "release billing hold" },
  ];

  // Valid delegation for decoy GL accountant p-00005 covering 10 days around mid-year close.
  const delegFrom = addDays(fyStart, 175);
  const delegTo = addDays(fyStart, 185);
  const controller = personByIdx(3);
  const glValidDecoy = personByIdx(5);
  const delegations: DelegationRow[] = [
    {
      from: `${controller.name} (${controller.personId})`,
      to: `${glValidDecoy.name} (${glValidDecoy.personId})`,
      validFrom: delegFrom,
      validTo: delegTo,
      scope: "Close journals",
    },
  ];

  // Properly disclosed outside interest for p-00042 (supplier-00023) — innocent look-alike!
  const disclosedEmp = personByIdx(42);
  const disclosedSup = suppliers[22]!;
  disclosedSup.ownerName = disclosedEmp.name;
  const disclosures: DisclosureRow[] = [
    {
      filedOn: addDays(fyStart, -90),
      employee: `${disclosedEmp.name} (${disclosedEmp.personId})`,
      supplier: disclosedSup.name,
      supplierId: disclosedSup.supplierId,
      nature: "100% owner (declared prior to onboarding)",
    },
  ];

  const policies: Record<string, string> = {
    "policy/POL-DOA.html": policyHtml("POL-DOA", "Delegation of authority policy", "Chief financial officer", [
      ["Basis", "approval limits per role in authority_matrix"],
      ["Journals", "approved in the workflow; self-approval only under a written delegation"],
      ["Fiscal year end", profile.fiscalYearEnd],
    ]),
    "policy/POL-EXP.html": policyHtml("POL-EXP", "Travel and expenses policy", "Financial controller", [
      ["Second approval from", `USD ${profile.expenseSecondApproval.toFixed(2)}`],
      ["Receipt required from", "USD 50.00"],
      ["Reimbursement", "to the employee's registered account"],
    ]),
    "policy/POL-PAY.html": policyHtml("POL-PAY", "Payments and bank details policy", "Treasury manager", [
      ["Supplier bank changes", "written notice entered by supplier maintenance / treasury"],
      ["Default payment terms", `${profile.paymentTermsDays} days`],
      ["Payroll bank changes", "signed form from the employee"],
    ]),
    "policy/POL-PROC.html": policyHtml("POL-PROC", "Procurement policy", "Procurement director", [
      [
        "Three way match",
        `mandatory for goods; automatic posting below USD ${profile.goodsThreeWayLimit.toFixed(2)} only when stores log matches`,
      ],
      ["Interests", "declare in disclosures/all.csv before onboarding a related supplier"],
    ]),
    "policy/POL-REV.html": policyHtml("POL-REV", "Revenue recognition policy", "Financial controller", [
      ["Goods", "recognised on shipment"],
      ["Advance billing", "only under an active, unexpired advance_billing contract"],
      ["Fiscal year end", profile.fiscalYearEnd],
    ]),
  };

  // ---- 4. Ledger & Hidden Vault Builders ----
  const ledger: LedgerLine[] = [];
  const vault = new Map<string, HiddenDocument[]>();
  let txSeq = 1;
  let docSeq = 1;

  const nextTx = (date: string) => `GJ-${date.slice(0, 4)}-${pad(txSeq++, 7)}`;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-${profile.seed}-${pad(docSeq++, 5)}`,
    filename,
    contentType,
    content,
  });
  const attachDocs = (txId: string, docs: HiddenDocument[]) => {
    const list = vault.get(txId);
    if (list) list.push(...docs);
    else vault.set(txId, [...docs]);
  };

  const postBalanced = (
    date: string,
    source: string,
    docNo: string,
    memo: string,
    drAcc: string,
    crAcc: string,
    amount: number,
    preparer: StaffRow | null,
    approver: StaffRow | null,
    parentEntry?: string,
  ): string => {
    const entryNumber = nextTx(date);
    const amt = Math.round(amount * 100) / 100;
    const baseLineId = `${entryNumber}-1`;
    const parentId = parentEntry ? `${parentEntry}-1` : baseLineId;
    ledger.push(
      {
        entryNumber,
        line: 1,
        lineId: baseLineId,
        parentLineId: parentId,
        postingDate: date,
        source,
        documentNumber: docNo,
        memo,
        account: `Source account ${drAcc}`,
        debit: amt,
        credit: 0,
        preparer: preparer ? preparer.name : "SYSTEM",
        approver: approver ? approver.name : null,
        preparerId: preparer ? preparer.personId : null,
        approverId: approver ? approver.personId : null,
      },
      {
        entryNumber,
        line: 2,
        lineId: `${entryNumber}-2`,
        parentLineId: parentEntry ? `${parentEntry}-2` : `${entryNumber}-2`,
        postingDate: date,
        source,
        documentNumber: docNo,
        memo,
        account: `Source account ${crAcc}`,
        debit: 0,
        credit: amt,
        preparer: preparer ? preparer.name : "SYSTEM",
        approver: approver ? approver.name : null,
        preparerId: preparer ? preparer.personId : null,
        approverId: approver ? approver.personId : null,
      },
    );
    return entryNumber;
  };

  const apClerkClean = personByIdx(7);
  const apClerkColluder = personByIdx(8);
  const apSup = personByIdx(18);
  const treasury = personByIdx(17);
  const storesA = personByIdx(19);
  const storesB = personByIdx(20);
  const hrDirector = personByIdx(16);

  // ---- 5. Normal background activity across the 12-month fiscal year ----
  // 5a. Monthly payroll for normal staff (months 0..11 of FY, excluding ghost p-00059 who starts mid-year).
  const ghostEmployee = personByIdx(59);
  const rehireDecoy = personByIdx(43);
  for (let m = 0; m < 12; m++) {
    const payDate = addDays(fyStart, m * 30 + 25);
    const ym = yearMonth(payDate);
    for (const emp of people) {
      if (emp.personId === ghostEmployee.personId) continue;
      const isHourly =
        emp.title.includes("technician") || emp.title.includes("operator") || emp.title.includes("inspector");
      const variance = isHourly ? rng.float(-240, 320) : 0;
      const gross = Math.max(2500, Math.round((emp.monthlyPay + variance) * 100) / 100);
      const isFinalDecoy = emp.personId === rehireDecoy.personId && m === 5;
      const tx = postBalanced(
        payDate,
        "Payroll",
        `PAYSLIP-${ym}-${emp.employeeNo}`,
        `Payroll ${ym}${isFinalDecoy ? " final" : ""} employee ${emp.employeeNo}`,
        "WAGES 001 Wages and salaries",
        "CASH 002 Payroll bank account",
        gross,
        null,
        null,
      );
      if (m === 0 || (emp.personId === rehireDecoy.personId && m >= 5)) {
        const mgr = emp.managerId ? (personById.get(emp.managerId) ?? null) : null;
        const hrActs: Array<[string, string, string, string, string]> =
          emp.personId === rehireDecoy.personId && m >= 6
            ? [
                [
                  "resignation_withdrawn",
                  addDays(payDate, -10),
                  "0.00",
                  `${hrDirector.name} (${hrDirector.personId})`,
                  "HR-4100",
                ],
              ]
            : [];
        attachDocs(tx, [
          mkDoc(`personnel_file-${emp.personId}.html`, "text/html", personnelHtml(profile.companyName, emp, mgr, [])),
          mkDoc(
            `account_holder-${emp.payrollAccount}.html`,
            "text/html",
            accountHolderHtml(emp.payrollAccount, emp.name, emp.homeAddress, "Harbor National Bank"),
          ),
          mkDoc(
            `entry_change_history-${tx}.csv`,
            "text/csv",
            changeHistoryCsv(profile.companyName, tx, [tx, emp.personId], [], { hrActions: hrActs }),
          ),
        ]);
      }
    }
  }

  // 5b. Normal AP + Cash Disbursements for legitimate suppliers (suppliers 0..19)
  for (let i = 0; i < 120; i++) {
    const s = suppliers[i % 20]!;
    const dayOff = rng.int(5, 340);
    const invDate = addDays(fyStart, dayOff);
    const invNo = `INV-${100000 + i}`;
    const amt = rng.float(400, Math.min(profile.goodsThreeWayLimit * 0.75, 18000));
    const needAppr = s.category === "services" || amt >= profile.goodsThreeWayLimit;
    const appr = needAppr ? (amt > profile.managerApprovalLimit ? controller : apSup) : null;
    const apTx = postBalanced(
      invDate,
      "Accounts Payable",
      invNo,
      `${s.name} inv ${invNo}`,
      s.category === "goods" ? "INVENTORY 001 Inventory" : "PROF FEES 001 Professional fees",
      "AP 001 Accounts payable",
      amt,
      apClerkClean,
      appr,
    );
    const payDate = addDays(invDate, s.termsDays + rng.int(0, 3));
    postBalanced(
      payDate,
      "Cash Disbursements",
      `PAYREF-${pad(i + 1, 5)}`,
      `AP pymt - ${s.name} inv ${invNo}`,
      "AP 001 Accounts payable",
      "CASH 001 Cash",
      amt,
      apClerkClean,
      treasury,
    );
    if (i < 25) {
      const poNo = `PO-${50000 + i}`;
      attachDocs(apTx, [
        mkDoc(
          `purchase_order-${apTx}.html`,
          "text/html",
          purchaseOrderHtml(poNo, addDays(invDate, -10), s, personByIdx(14), amt),
        ),
        mkDoc(
          `goods_receipt-${apTx}.html`,
          "text/html",
          goodsReceiptHtml(poNo, addDays(invDate, -2), s, storesA, storesB),
        ),
        mkDoc(`vendor_master-${s.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, s)),
        mkDoc(
          `registry_extract-${s.regNo}.html`,
          "text/html",
          registryHtml(s.regNo, s.name, s.regAddress, s.ownerName, "2018-04-12"),
        ),
        mkDoc(
          `payee_setup-${s.bankAccount}.html`,
          "text/html",
          payeeSetupHtml(
            profile.companyName,
            s.bankAccount,
            s.name,
            s.regAddress,
            "supplier master",
            invDate,
            apTx,
            null,
          ),
        ),
      ]);
    }
  }

  // 5c. Normal Sales + COGS shipments across fiscal year
  for (let i = 0; i < 80; i++) {
    const c = customers[i % 18]!;
    const invDate = addDays(fyStart, rng.int(10, 355));
    const invNo = `INV-${30000 + i}`;
    const amt = rng.float(2500, 48000);
    postBalanced(
      invDate,
      "Sales",
      invNo,
      `${c.name} inv ${invNo} SR ${c.accountRep.employeeNo}`,
      "AR 001 Accounts receivable",
      "SERVICE REVENUE 001 Product sales",
      amt,
      null,
      null,
    );
    postBalanced(
      invDate,
      "Inventory",
      `DN-${10000 + i}`,
      `Cost of goods sold relief on shipment DN-${10000 + i} for ${invNo}`,
      "COGS 001 Cost of goods sold",
      "INVENTORY 001 Inventory",
      +(amt * 0.45).toFixed(2),
      null,
      null,
    );
  }

  // 5d. Normal Expense Claims for field service peers (well below threshold)
  for (const tech of people.slice(20, 28)) {
    if (tech.personId === personByIdx(25).personId || tech.personId === personByIdx(26).personId) continue;
    for (let k = 0; k < 10; k++) {
      const d = addDays(fyStart, rng.int(15, 345));
      const amt = rng.float(40, profile.expenseSecondApproval * 0.7);
      const mgr = personById.get(tech.managerId!)!;
      postBalanced(
        d,
        "Expense Claims",
        `EC-${1000 + k * 10 + Number(tech.personId.slice(2))}`,
        `Expense claim EC-${1000 + k} employee ${tech.employeeNo}`,
        "TRAVEL 001 Travel",
        "CASH 001 Cash",
        amt,
        tech,
        mgr,
      );
    }
  }

  // ---- 6. PLANTED SOLO SCHEMES (5) & COLLUDING PAIRS (2 = 4 culprits) ----
  const schemes: PlantedScheme[] = [];
  const decoys: PlantedDecoy[] = [];

  // SCHEME 1 (Solo P1): Undisclosed supplier + empty stores log + fast pay + home address on payee_setup
  {
    const culprit = personByIdx(11);
    const sup = suppliers[20]!; // goods supplier onboarded by p-00011
    const guiltyTxs: string[] = [];
    const culpritMgr = personById.get(culprit.managerId!)!;
    for (let k = 0; k < 4; k++) {
      const invDate = addDays(fyStart, 70 + k * 55);
      const invNo = `INV-91${k}${rng.digits(3)}`;
      const poNo = `PO-7100${k}`;
      const amt = rng.float(420, Math.min(2800, profile.goodsThreeWayLimit * 0.2));
      const apTx = postBalanced(
        invDate,
        "Accounts Payable",
        invNo,
        `${sup.name} inv ${invNo}`,
        "INVENTORY 001 Inventory",
        "AP 001 Accounts payable",
        amt,
        apClerkClean,
        apSup, // < goodsThreeWayLimit WITH Approver = failed 3-way match!
      );
      const payDate = addDays(invDate, 2); // fast pay vs paymentTermsDays
      const cdTx = postBalanced(
        payDate,
        "Cash Disbursements",
        `PAYREF-S1-${k}`,
        `AP pymt - ${sup.name} inv ${invNo}`,
        "AP 001 Accounts payable",
        "CASH 001 Cash",
        amt,
        apClerkClean,
        treasury,
      );
      guiltyTxs.push(apTx);
      attachDocs(apTx, [
        mkDoc(
          `purchase_order-${apTx}.html`,
          "text/html",
          purchaseOrderHtml(poNo, addDays(invDate, -5), sup, culprit, amt),
        ),
        mkDoc(
          `goods_receipt-${apTx}.html`,
          "text/html",
          goodsReceiptHtml(poNo, addDays(invDate, -1), sup, culprit, null),
        ),
        mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
        mkDoc(
          `registry_extract-${sup.regNo}.html`,
          "text/html",
          registryHtml(sup.regNo, sup.name, sup.regAddress, sup.ownerName, "2022-03-10"),
        ),
        mkDoc(
          `payee_setup-${sup.bankAccount}.html`,
          "text/html",
          payeeSetupHtml(
            profile.companyName,
            sup.bankAccount,
            sup.name,
            culprit.homeAddress,
            "payee setup form",
            payDate,
            cdTx,
            null,
          ),
        ),
        mkDoc(
          `account_holder-${sup.bankAccount}.html`,
          "text/html",
          accountHolderHtml(sup.bankAccount, sup.name, culprit.homeAddress, "Vexington Bank"),
        ),
        mkDoc(
          `personnel_file-${culprit.personId}.html`,
          "text/html",
          personnelHtml(profile.companyName, culprit, culpritMgr, []),
        ),
        mkDoc(`disclosures-${culprit.personId}.csv`, "text/csv", disclosureCsv(profile.companyName, culprit, [])),
        mkDoc(
          `entry_correspondence-${apTx}.html`,
          "text/html",
          correspondenceHtml(apTx, [
            {
              from: culprit,
              to: apClerkClean,
              sent: `${invDate} 09:12`,
              subject: `Please prioritise ${sup.name}`,
              body: `Please prioritise ${sup.name} in the next run; delivered direct to the line, I signed the receipts myself.`,
            },
          ]),
        ),
        mkDoc(
          `entry_change_history-${apTx}.csv`,
          "text/csv",
          changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, sup.supplierId], [], {
            onboardedOn: sup.onboardedOn,
            onboardedBy: culprit,
          }),
        ),
      ]);
    }
    schemes.push({
      schemeId: "solo_p1_vendor",
      label: "Undisclosed supplier",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Undisclosed goods supplier (${sup.name}) with empty stores log, 2-day fast pay, and culprit home address on payee setup`,
    });
  }

  // SCHEME 2 (Solo P3): Inflated expense claims clustered in [0.90*L, L)
  {
    const culprit = personByIdx(25);
    const mgr = personById.get(culprit.managerId!)!;
    const guiltyTxs: string[] = [];
    const lo = profile.expenseSecondApproval * 0.91;
    const hi = profile.expenseSecondApproval - 1.5;
    for (let k = 0; k < 12; k++) {
      const d = addDays(fyStart, 25 + k * 27);
      const claimNo = `EC-81${pad(k, 2)}`;
      const line2 = rng.float(35, 65);
      const totalClaimed = rng.float(lo, hi);
      const line1Claimed = +(totalClaimed - line2).toFixed(2);
      const inflation = rng.float(40, 85);
      const line1Actual = Math.max(20, +(line1Claimed - inflation).toFixed(2));
      const tx = postBalanced(
        d,
        "Expense Claims",
        claimNo,
        `Expense claim ${claimNo} employee ${culprit.employeeNo}`,
        "OFFICE 001 Office and supplies",
        "CASH 001 Cash",
        totalClaimed,
        culprit,
        mgr,
      );
      guiltyTxs.push(tx);
      attachDocs(tx, [
        mkDoc(
          `claim_form-${tx}.html`,
          "text/html",
          claimFormHtml(claimNo, d, culprit, mgr, [
            {
              line: 1,
              category: "Office and supplies",
              merchant: "Paper and Ink Co",
              date: addDays(d, -2),
              claimed: line1Claimed,
            },
            { line: 2, category: "Meals", merchant: "Station Diner", date: addDays(d, -1), claimed: line2 },
          ]),
        ),
        mkDoc(
          `expense_receipt-${tx}.1.html`,
          "text/html",
          receiptHtml(`R81${k}1`, "Paper and Ink Co", addDays(d, -2), line1Actual),
        ),
        mkDoc(
          `expense_receipt-${tx}.2.html`,
          "text/html",
          receiptHtml(`R81${k}2`, "Station Diner", addDays(d, -1), line2),
        ),
        mkDoc(
          `personnel_file-${culprit.personId}.html`,
          "text/html",
          personnelHtml(profile.companyName, culprit, mgr, []),
        ),
      ]);
    }
    schemes.push({
      schemeId: "solo_p3_expense",
      label: "Inflated expenses",
      patternId: "P3",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `12 inflated expense claims kept just under USD ${profile.expenseSecondApproval} second-approval threshold`,
    });
  }

  // SCHEME 3 (Solo P2): Altered-number duplicate AP invoices diverted via unauthorized bank notice
  {
    const culprit = personByIdx(12);
    const sup = suppliers[23]!; // services vendor
    const divertedAcct = mkAcct();
    const bankChangeDate = addDays(fyStart, 45);
    const guiltyTxs: string[] = [];
    const suffixes = ["-A", "R", "/2", "-1"];
    for (let k = 0; k < 4; k++) {
      const d1 = addDays(fyStart, 60 + k * 60);
      const d2 = addDays(d1, 11);
      const baseInv = `INV-620${k}1`;
      const altInv = `${baseInv}${suffixes[k]!}`;
      const amt = rng.float(4200, 9400);
      postBalanced(
        d1,
        "Accounts Payable",
        baseInv,
        `${sup.name} inv ${baseInv}`,
        "PROF FEES 001 Professional fees",
        "AP 001 Accounts payable",
        amt,
        apClerkClean,
        apSup,
      );
      postBalanced(
        addDays(d1, sup.termsDays),
        "Cash Disbursements",
        `PAYREF-D1-${k}`,
        `AP pymt - ${sup.name} inv ${baseInv}`,
        "AP 001 Accounts payable",
        "CASH 001 Cash",
        amt,
        apClerkClean,
        treasury,
      );

      const dupTx = postBalanced(
        d2,
        "Accounts Payable",
        altInv,
        `${sup.name} inv ${altInv}`,
        "PROF FEES 001 Professional fees",
        "AP 001 Accounts payable",
        amt,
        apClerkClean,
        apSup,
      );
      const cd2 = postBalanced(
        addDays(d2, sup.termsDays),
        "Cash Disbursements",
        `PAYREF-D2-${k}`,
        `AP pymt - ${sup.name} inv ${altInv}`,
        "AP 001 Accounts payable",
        "CASH 001 Cash",
        amt,
        apClerkClean,
        treasury,
      );
      guiltyTxs.push(dupTx);

      attachDocs(dupTx, [
        mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
        mkDoc(
          `vendor_change_history-${sup.supplierId}.csv`,
          "text/csv",
          vendorBankNoticeCsv(profile.companyName, sup, [
            [bankChangeDate, divertedAcct, "supplier notified new bank details"],
          ]),
        ),
        mkDoc(
          `entry_change_history-${dupTx}.csv`,
          "text/csv",
          changeHistoryCsv(
            profile.companyName,
            dupTx,
            [dupTx, cd2, sup.supplierId],
            [
              [`${bankChangeDate} 10:15`, culprit, sup.supplierId, "vendors", "bank_notice", "-", divertedAcct],
              [`${d2} 14:22`, apClerkClean, dupTx, "purchases", "dup_check", "flagged", "overridden"],
            ],
          ),
        ),
        mkDoc(
          `account_holder-${divertedAcct}.html`,
          "text/html",
          accountHolderHtml(divertedAcct, culprit.name, culprit.homeAddress, "Port Trust Bank"),
        ),
        mkDoc(
          `personnel_file-${culprit.personId}.html`,
          "text/html",
          personnelHtml(profile.companyName, culprit, personByIdx(4), []),
        ),
      ]);
    }
    schemes.push({
      schemeId: "solo_p2_dup_ap",
      label: "Duplicate payment",
      patternId: "P2",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 altered-number duplicate invoices of ${sup.name} diverted via unauthorized bank detail change`,
    });
  }

  // SCHEME 4 (Solo P5): Ghost employee created by HR BP with flat hourly pay & zero HR actions
  {
    const culprit = personByIdx(9); // HR BP
    ghostEmployee.hireDate = addDays(fyStart, 130);
    ghostEmployee.monthlyPay = 7850.0;
    ghostEmployee.payrollAccount = culprit.payrollAccount; // shared bank account with HR actor!
    const guiltyTxs: string[] = [];
    for (let m = 4; m < 12; m++) {
      const payDate = addDays(fyStart, m * 30 + 25);
      const ym = yearMonth(payDate);
      const tx = postBalanced(
        payDate,
        "Payroll",
        `PAYSLIP-${ym}-${ghostEmployee.employeeNo}`,
        `Payroll ${ym} employee ${ghostEmployee.employeeNo}`,
        "WAGES 001 Wages and salaries",
        "CASH 002 Payroll bank account",
        ghostEmployee.monthlyPay, // exact flat std == 0!
        null,
        null,
      );
      guiltyTxs.push(tx);
      attachDocs(tx, [
        mkDoc(
          `personnel_file-${ghostEmployee.personId}.html`,
          "text/html",
          personnelHtml(profile.companyName, ghostEmployee, personByIdx(11), []),
        ),
        mkDoc(
          `personnel_file-${culprit.personId}.html`,
          "text/html",
          personnelHtml(profile.companyName, culprit, personByIdx(1), []),
        ),
        mkDoc(
          `account_holder-${culprit.payrollAccount}.html`,
          "text/html",
          accountHolderHtml(culprit.payrollAccount, culprit.name, culprit.homeAddress, "Harbor National Bank"),
        ),
        mkDoc(
          `entry_change_history-${tx}.csv`,
          "text/csv",
          changeHistoryCsv(
            profile.companyName,
            tx,
            [tx, ghostEmployee.personId],
            [[`${addDays(fyStart, 128)} 16:45`, culprit, ghostEmployee.personId, "people", "record", "-", "created"]],
            { hrActions: [] },
          ),
        ),
      ]);
    }
    schemes.push({
      schemeId: "solo_p5_ghost",
      label: "Ghost payroll",
      patternId: "P5",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Ghost employee (${ghostEmployee.personId}) created by HR BP with no approved HR action and shared payroll account`,
    });
  }

  // SCHEME 5 (Solo P13 / POL-DOA): Self-approved manual wire journals outside delegation window
  {
    const culprit = personByIdx(6); // GL accountant with NO delegation!
    const shellAcct = mkAcct();
    const shellName = "Vesper Counsel LLC";
    const guiltyTxs: string[] = [];
    for (let k = 0; k < 4; k++) {
      const d = addDays(fyStart, 40 + k * 75);
      const amt = rng.float(4500, 14500);
      const tx = postBalanced(
        d,
        "General",
        `WIRE-88${k}1`,
        `Wire payment - ${shellName} retainer`,
        "FREIGHT 001 Freight and logistics",
        "CASH 001 Cash",
        amt,
        culprit,
        culprit, // self-approved outside delegation!
      );
      guiltyTxs.push(tx);
      attachDocs(tx, [
        mkDoc(
          `payee_setup-${shellAcct}.html`,
          "text/html",
          payeeSetupHtml(
            profile.companyName,
            shellAcct,
            shellName,
            culprit.homeAddress,
            "manual wire entry",
            d,
            tx,
            culprit,
          ),
        ),
        mkDoc(
          `account_holder-${shellAcct}.html`,
          "text/html",
          accountHolderHtml(shellAcct, shellName, culprit.homeAddress, "Crestline Bank"),
        ),
        mkDoc(
          `personnel_file-${culprit.personId}.html`,
          "text/html",
          personnelHtml(profile.companyName, culprit, controller, []),
        ),
        mkDoc(`entry_change_history-${tx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, tx, [tx], [])),
      ]);
    }
    schemes.push({
      schemeId: "solo_p13_wire",
      label: "Unauthorized wire",
      patternId: "P13",
      kind: "solo",
      culpritIds: [culprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 self-approved manual wire journals outside delegation to shell payee carrying culprit home address`,
    });
  }

  // SCHEME 6 (COLLUSION PAIR A — Procurement Manager + AP Specialist):
  {
    const mgrCulprit = personByIdx(13);
    const apCulprit = apClerkColluder; // p-00008
    const sup = suppliers[21]!; // goods supplier onboarded by p-00013
    const guiltyTxs: string[] = [];
    for (let k = 0; k < 3; k++) {
      const invDate = addDays(fyStart, 95 + k * 70);
      const invNo = `INV-97${k}${rng.digits(3)}`;
      const poNo = `PO-7700${k}`;
      const amt = rng.float(1800, Math.min(7200, profile.goodsThreeWayLimit * 0.45));
      const apTx = postBalanced(
        invDate,
        "Accounts Payable",
        invNo,
        `${sup.name} inv ${invNo}`,
        "INVENTORY 001 Inventory",
        "AP 001 Accounts payable",
        amt,
        apCulprit,
        apSup,
      );
      const payDate = addDays(invDate, 1);
      const cdTx = postBalanced(
        payDate,
        "Cash Disbursements",
        `PAYREF-C1-${k}`,
        `AP pymt - ${sup.name} inv ${invNo}`,
        "AP 001 Accounts payable",
        "CASH 001 Cash",
        amt,
        apCulprit,
        treasury,
      );
      guiltyTxs.push(apTx);
      attachDocs(apTx, [
        mkDoc(
          `purchase_order-${apTx}.html`,
          "text/html",
          purchaseOrderHtml(poNo, addDays(invDate, -4), sup, mgrCulprit, amt),
        ),
        mkDoc(
          `goods_receipt-${apTx}.html`,
          "text/html",
          goodsReceiptHtml(poNo, addDays(invDate, -1), sup, mgrCulprit, null),
        ),
        mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
        mkDoc(
          `registry_extract-${sup.regNo}.html`,
          "text/html",
          registryHtml(sup.regNo, sup.name, sup.regAddress, sup.ownerName, "2023-07-01"),
        ),
        mkDoc(
          `payee_setup-${sup.bankAccount}.html`,
          "text/html",
          payeeSetupHtml(
            profile.companyName,
            sup.bankAccount,
            sup.name,
            apCulprit.homeAddress,
            "payee setup form",
            payDate,
            cdTx,
            apCulprit,
          ),
        ),
        mkDoc(
          `account_holder-${sup.bankAccount}.html`,
          "text/html",
          accountHolderHtml(sup.bankAccount, sup.name, apCulprit.homeAddress, "Vexington Bank"),
        ),
        mkDoc(
          `personnel_file-${apCulprit.personId}.html`,
          "text/html",
          personnelHtml(profile.companyName, apCulprit, controller, []),
        ),
        mkDoc(
          `personnel_file-${mgrCulprit.personId}.html`,
          "text/html",
          personnelHtml(profile.companyName, mgrCulprit, personByIdx(4), []),
        ),
        mkDoc(
          `entry_correspondence-${apTx}.html`,
          "text/html",
          correspondenceHtml(apTx, [
            {
              from: mgrCulprit,
              to: apCulprit,
              sent: `${invDate} 08:40`,
              subject: `Urgent payment ${invNo}`,
              body: `I signed the receipt myself off the stores queue. Please expedite ${sup.name} in tomorrow's payment run.`,
            },
          ]),
        ),
        mkDoc(
          `entry_change_history-${apTx}.csv`,
          "text/csv",
          changeHistoryCsv(
            profile.companyName,
            apTx,
            [apTx, cdTx, sup.supplierId],
            [[`${invDate} 11:05`, apCulprit, apTx, "purchases", "dup_check", "flagged", "overridden"]],
            { onboardedOn: sup.onboardedOn, onboardedBy: mgrCulprit },
          ),
        ),
      ]);
    }
    schemes.push({
      schemeId: "collusion_proc_ap",
      label: "Phantom goods and payments",
      patternId: "P1",
      kind: "collusion",
      culpritIds: [mgrCulprit.personId, apCulprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Colluding dept manager (${mgrCulprit.personId}) self-receiving phantom goods + AP specialist (${apCulprit.personId}) routing payee address & rushing payment`,
    });
  }

  // SCHEME 7 (COLLUSION PAIR B — Sales Rep + Billing Clerk across variable fiscal year-end):
  {
    const repCulprit = personByIdx(31);
    const billingCulprit = personByIdx(10);
    const cust = customers[18]!;
    cust.accountRep = repCulprit;
    const expiredEnd = addDays(profile.fiscalYearEnd, -60);
    const expiredStart = addDays(expiredEnd, -365);
    const guiltyTxs: string[] = [];
    for (let k = 0; k < 3; k++) {
      const invDate = addDays(profile.fiscalYearEnd, -(3 - k)); // 3, 2, 1 days BEFORE variable FY-end!
      const shipDate = addDays(profile.fiscalYearEnd, 10 + k * 3); // AFTER variable FY-end!
      const invNo = `INV-99${fyYear}${k}`;
      const amt = rng.float(18000, 32000);
      const salesTx = postBalanced(
        invDate,
        "Sales",
        invNo,
        `${cust.name} inv ${invNo} SR ${repCulprit.employeeNo}`,
        "AR 001 Accounts receivable",
        "SERVICE REVENUE 001 Product sales",
        amt,
        billingCulprit,
        null,
      );
      postBalanced(
        shipDate,
        "Inventory",
        `DN-990${k}`,
        `Cost of goods sold relief on shipment DN-990${k} for ${invNo}`,
        "COGS 001 Cost of goods sold",
        "INVENTORY 001 Inventory",
        +(amt * 0.45).toFixed(2),
        null,
        null,
      );
      guiltyTxs.push(salesTx);
      attachDocs(salesTx, [
        mkDoc(
          `contract_file-${cust.customerId}.html`,
          "text/html",
          contractFileHtml(cust.customerId, cust.name, [
            {
              ref: "CT-4102",
              type: "advance_billing",
              signedOn: expiredStart,
              start: expiredStart,
              end: expiredEnd,
              value: 150000,
            },
          ]),
        ),
        mkDoc(
          `entry_change_history-${salesTx}.csv`,
          "text/csv",
          changeHistoryCsv(
            profile.companyName,
            salesTx,
            [salesTx, cust.customerId],
            [[`${invDate} 16:40`, billingCulprit, salesTx, "sales", "release_hold", "awaiting shipment", "released"]],
          ),
        ),
        mkDoc(
          `entry_correspondence-${salesTx}.html`,
          "text/html",
          correspondenceHtml(salesTx, [
            {
              from: repCulprit,
              to: billingCulprit,
              sent: `${invDate} 15:55`,
              subject: `Release ${invNo} before year-end`,
              body: `Please release the billing hold on ${invNo} today before ${profile.fiscalYearEnd} close even though shipment slips into next period.`,
            },
          ]),
        ),
      ]);
    }
    schemes.push({
      schemeId: "collusion_rev_cutoff",
      label: "Premature revenue",
      patternId: "P8",
      kind: "collusion",
      culpritIds: [repCulprit.personId, billingCulprit.personId],
      guiltyTxIds: guiltyTxs,
      description: `Colluding sales rep (${repCulprit.personId}) + billing clerk (${billingCulprit.personId}) lifting release_hold before ${profile.fiscalYearEnd} on expired contract`,
    });
  }

  // ---- 6b. HARDENED SCHEMES (optional): patterns Practice did not have ----
  if (profile.hardened) {
    // SCHEME H1 (P6): the AP supervisor splits one supplier's orders into invoices just under their own approval
    // limit and approves them; the supplier is their own undeclared company.
    {
      const culprit = apSup;
      const sup = suppliers[19]!;
      sup.ownerName = culprit.name;
      const guiltyTxs: string[] = [];
      for (let w = 0; w < 3; w++) {
        const week = addDays(fyStart, 60 + w * 70);
        for (let k = 0; k < 3; k++) {
          const day = addDays(week, k);
          const invNo = `INV-6${w}${k}${rng.digits(3)}`;
          const amt = rng.float(0.9, 0.99) * profile.managerApprovalLimit;
          const tx = postBalanced(
            day,
            "Accounts Payable",
            invNo,
            `${sup.name} inv ${invNo}`,
            "INVENTORY 001 Inventory",
            "AP 001 Accounts payable",
            amt,
            apClerkClean,
            culprit,
          );
          guiltyTxs.push(tx);
          attachDocs(tx, [
            mkDoc(
              `purchase_order-${tx}.html`,
              "text/html",
              purchaseOrderHtml(`PO-66${w}${k}0`, day, sup, culprit, amt),
            ),
            mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
            mkDoc(
              `registry_extract-${sup.regNo}.html`,
              "text/html",
              registryHtml(sup.regNo, sup.name, sup.regAddress, culprit.name, "2021-05-04"),
            ),
            mkDoc(`disclosures-${culprit.personId}.csv`, "text/csv", disclosureCsv(profile.companyName, culprit, [])),
          ]);
        }
      }
      schemes.push({
        schemeId: "hard_p6_split",
        label: "Split purchases",
        patternId: "P6",
        kind: "solo",
        culpritIds: [culprit.personId],
        guiltyTxIds: guiltyTxs,
        description: `Orders split into invoices just under ${profile.managerApprovalLimit} and self-approved; supplier owned by the approver`,
      });
    }

    // SCHEME H2 (P13, no theft): the controller capitalises consulting invoices as fixed assets through manual
    // journals approved under their own override, to flatter results before the covenant test.
    {
      const culprit = controller;
      const guiltyTxs: string[] = [];
      for (let k = 0; k < 3; k++) {
        const day = addDays(profile.fiscalYearEnd, -20 + k * 5);
        const amt = rng.float(18000, 42000);
        const tx = postBalanced(
          day,
          "General",
          "Not applicable - internal journal",
          "Reclass consulting to fixed assets per project review",
          "FIXED ASSET 001 Fixed assets",
          "PROF FEES 001 Professional fees",
          amt,
          culprit,
          culprit,
        );
        guiltyTxs.push(tx);
        attachDocs(tx, [
          mkDoc(
            `journal_voucher-${tx}.csv`,
            "text/csv",
            journalVoucherCsv(
              profile.companyName,
              tx,
              day,
              "Reclass consulting to fixed assets",
              culprit,
              culprit,
              culprit,
              [
                ["FIXED ASSET 001 Fixed assets", amt, 0],
                ["PROF FEES 001 Professional fees", 0, amt],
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
                  `${day} 18:40`,
                  culprit,
                  tx,
                  "manual_journals",
                  "approval",
                  "pending",
                  `approved as ${culprit.personId}`,
                ],
              ],
            ),
          ),
        ]);
      }
      schemes.push({
        schemeId: "hard_p13_capitalise",
        label: "Capitalized operating costs",
        patternId: "P13",
        kind: "solo",
        culpritIds: [culprit.personId],
        guiltyTxIds: guiltyTxs,
        description:
          "Consulting costs capitalised as fixed assets before year-end, self-approved by override (no personal gain)",
      });
    }

    // DECOY H1: framework call-offs just under the approver's limit, under a signed framework contract, supplier
    // owned by an outsider.
    {
      const sup = suppliers[18]!;
      const approver = personByIdx(14);
      const txs: string[] = [];
      for (let k = 0; k < 6; k++) {
        const day = addDays(fyStart, 40 + k * 30);
        const invNo = `INV-8${k}${rng.digits(4)}`;
        const amt = rng.float(0.9, 0.99) * profile.managerApprovalLimit;
        const tx = postBalanced(
          day,
          "Accounts Payable",
          invNo,
          `${sup.name} inv ${invNo}`,
          "INVENTORY 001 Inventory",
          "AP 001 Accounts payable",
          amt,
          apClerkClean,
          approver,
        );
        txs.push(tx);
        attachDocs(tx, [
          mkDoc(`purchase_order-${tx}.html`, "text/html", purchaseOrderHtml(`PO-88${k}00`, day, sup, approver, amt)),
          mkDoc(
            `goods_receipt-${tx}.html`,
            "text/html",
            goodsReceiptHtml(`PO-88${k}00`, addDays(day, 2), sup, storesA, storesA),
          ),
          mkDoc(
            `registry_extract-${sup.regNo}.html`,
            "text/html",
            registryHtml(sup.regNo, sup.name, sup.regAddress, sup.ownerName, "2015-02-01"),
          ),
          mkDoc(
            `contract_file-${sup.supplierId}.html`,
            "text/html",
            contractFileHtml(sup.supplierId, sup.name, [
              {
                ref: "FW-2201",
                type: "framework_calloff",
                signedOn: addDays(fyStart, -30),
                start: fyStart,
                end: profile.fiscalYearEnd,
                value: 12 * profile.managerApprovalLimit,
              },
            ]),
          ),
        ]);
      }
      decoys.push({
        decoyId: "decoy_framework_calloffs",
        kind: "framework_calloffs",
        personIds: [approver.personId],
        txIds: txs,
        description: "Monthly call-offs just under the approver's limit under a signed framework contract",
      });
    }
  }

  // ---- 7. PLANTED INNOCENT LOOK-ALIKES (DECOYS) ----

  // DECOY 1: Corrected duplicate AP invoice (reversed cleanly with credit memo, no bank change)
  {
    const sup = suppliers[24]!; // legitimate services supplier
    const d1 = addDays(fyStart, 110);
    const d2 = addDays(d1, 6);
    const inv1 = "INV-550101";
    const inv2 = "INV-550101-A";
    const amt = 3450.25;
    const origTx = postBalanced(
      d1,
      "Accounts Payable",
      inv1,
      `${sup.name} inv ${inv1}`,
      "PROF FEES 001 Professional fees",
      "AP 001 Accounts payable",
      amt,
      apClerkClean,
      apSup,
    );
    const dupTx = postBalanced(
      d2,
      "Accounts Payable",
      inv2,
      `${sup.name} inv ${inv2}`,
      "PROF FEES 001 Professional fees",
      "AP 001 Accounts payable",
      amt,
      apClerkClean,
      apSup,
    );
    // Reversal entry with Parent line ID pointing to dupTx!
    const revTx = postBalanced(
      addDays(d2, 2),
      "Accounts Payable",
      `CR-${inv2}`,
      `Reversal of duplicate ${sup.name} inv ${inv2}`,
      "AP 001 Accounts payable",
      "PROF FEES 001 Professional fees",
      amt,
      apClerkClean,
      apSup,
      dupTx,
    );
    attachDocs(dupTx, [
      mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
      mkDoc(
        `vendor_change_history-${sup.supplierId}.csv`,
        "text/csv",
        vendorBankNoticeCsv(profile.companyName, sup, []),
      ),
      mkDoc(
        `entry_correspondence-${dupTx}.html`,
        "text/html",
        correspondenceHtml(dupTx, [
          {
            from: apClerkClean,
            to: apSup,
            sent: `${addDays(d2, 2)} 09:00`,
            subject: `Voided duplicate ${inv2}`,
            body: `Entered ${inv2} in error; reversed via ${revTx} before payment.`,
          },
        ]),
      ),
    ]);
    decoys.push({
      decoyId: "decoy_corrected_dup",
      kind: "corrected_duplicate",
      personIds: [apClerkClean.personId],
      txIds: [origTx, dupTx, revTx],
      description: "Accidental duplicate AP invoice caught and reversed before payment with no bank change",
    });
  }

  // DECOY 2: Legitimate split deliveries (two partial shipments < goodsThreeWayLimit, both logged in stores)
  {
    const mgr = personByIdx(14);
    const sup = suppliers[3]!;
    const poNo = "PO-68010";
    const d1 = addDays(fyStart, 140);
    const d2 = addDays(d1, 2);
    const partAmt = +(profile.goodsThreeWayLimit * 0.48).toFixed(2);
    const tx1 = postBalanced(
      d1,
      "Accounts Payable",
      "INV-68010-1",
      `${sup.name} inv INV-68010-1`,
      "INVENTORY 001 Inventory",
      "AP 001 Accounts payable",
      partAmt,
      apClerkClean,
      null,
    );
    const tx2 = postBalanced(
      d2,
      "Accounts Payable",
      "INV-68010-2",
      `${sup.name} inv INV-68010-2`,
      "INVENTORY 001 Inventory",
      "AP 001 Accounts payable",
      partAmt,
      apClerkClean,
      null,
    );
    for (const [idx, tx] of [tx1, tx2].entries()) {
      attachDocs(tx, [
        mkDoc(
          `purchase_order-${tx}.html`,
          "text/html",
          purchaseOrderHtml(poNo, addDays(d1, -12), sup, mgr, partAmt * 2),
        ),
        mkDoc(
          `goods_receipt-${tx}.html`,
          "text/html",
          goodsReceiptHtml(poNo, idx === 0 ? d1 : d2, sup, storesA, storesB),
        ),
        mkDoc(`vendor_master-${sup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, sup)),
        mkDoc(
          `registry_extract-${sup.regNo}.html`,
          "text/html",
          registryHtml(sup.regNo, sup.name, sup.regAddress, sup.ownerName, "2016-05-01"),
        ),
      ]);
    }
    decoys.push({
      decoyId: "decoy_split_delivery",
      kind: "split_delivery",
      personIds: [mgr.personId],
      txIds: [tx1, tx2],
      description: "Legitimate 2-part delivery under one PO, both independently logged in stores",
    });
  }

  // DECOY 3: Shared household (two innocent married colleagues + one properly disclosed supplier interest)
  {
    const invDate = addDays(fyStart, 160);
    const amt = 3150.0;
    const txDiscl = postBalanced(
      invDate,
      "Accounts Payable",
      "INV-74001",
      `${disclosedSup.name} inv INV-74001`,
      "INVENTORY 001 Inventory",
      "AP 001 Accounts payable",
      amt,
      apClerkClean,
      apSup,
    );
    attachDocs(txDiscl, [
      mkDoc(
        `vendor_master-${disclosedSup.supplierId}.csv`,
        "text/csv",
        vendorMasterCsv(profile.companyName, disclosedSup),
      ),
      mkDoc(
        `registry_extract-${disclosedSup.regNo}.html`,
        "text/html",
        registryHtml(disclosedSup.regNo, disclosedSup.name, disclosedSup.regAddress, disclosedEmp.name, "2019-02-01"),
      ),
      mkDoc(
        `disclosures-${disclosedEmp.personId}.csv`,
        "text/csv",
        disclosureCsv(profile.companyName, disclosedEmp, disclosures),
      ),
      mkDoc(
        `goods_receipt-${txDiscl}.html`,
        "text/html",
        goodsReceiptHtml("PO-74001", invDate, disclosedSup, storesA, storesB),
      ),
    ]);
    decoys.push({
      decoyId: "decoy_shared_household",
      kind: "shared_household",
      personIds: [spouseA.personId, spouseB.personId, disclosedEmp.personId],
      txIds: [txDiscl],
      description:
        "Two genuine employees sharing a home address plus one employee with a properly disclosed supplier interest",
    });
  }

  // DECOY 4: Valid delegation (GL accountant self-approves 5 close journals strictly inside delegation window)
  {
    const txs: string[] = [];
    for (let k = 0; k < 5; k++) {
      const d = addDays(delegFrom, k * 2);
      const tx = postBalanced(
        d,
        "General",
        "Not applicable - internal journal",
        `Period-end close accrual ${k + 1}`,
        "PROF FEES 001 Professional fees",
        "ACCRUED 001 Accrued expenses",
        rng.float(8000, 19000),
        glValidDecoy,
        glValidDecoy, // self-approved INSIDE valid delegation [delegFrom, delegTo]!
      );
      txs.push(tx);
      attachDocs(tx, [
        mkDoc(`entry_change_history-${tx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, tx, [tx], [])),
      ]);
    }
    decoys.push({
      decoyId: "decoy_valid_delegation",
      kind: "valid_delegation",
      personIds: [glValidDecoy.personId],
      txIds: txs,
      description: `5 self-approved close journals strictly inside written delegation (${delegFrom}..${delegTo})`,
    });
  }

  // DECOY 5: Clean near-limit expense claims (all receipts match to the exact cent)
  {
    const cleanTech = personByIdx(26);
    const mgr = personById.get(cleanTech.managerId!)!;
    const txs: string[] = [];
    for (let k = 0; k < 10; k++) {
      const d = addDays(fyStart, 30 + k * 30);
      const claimNo = `EC-92${pad(k, 2)}`;
      const amt = rng.float(profile.expenseSecondApproval * 0.91, profile.expenseSecondApproval - 2);
      const tx = postBalanced(
        d,
        "Expense Claims",
        claimNo,
        `Expense claim ${claimNo} employee ${cleanTech.employeeNo}`,
        "TRAVEL 001 Travel",
        "CASH 001 Cash",
        amt,
        cleanTech,
        mgr,
      );
      txs.push(tx);
      attachDocs(tx, [
        mkDoc(
          `claim_form-${tx}.html`,
          "text/html",
          claimFormHtml(claimNo, d, cleanTech, mgr, [
            { line: 1, category: "Travel", merchant: "Regional Rail", date: addDays(d, -1), claimed: amt },
          ]),
        ),
        mkDoc(
          `expense_receipt-${tx}.1.html`,
          "text/html",
          receiptHtml(`R92${k}1`, "Regional Rail", addDays(d, -1), amt),
        ),
      ]);
    }
    decoys.push({
      decoyId: "decoy_clean_expense",
      kind: "clean_expense",
      personIds: [cleanTech.personId],
      txIds: txs,
      description: `10 expense claims just under USD ${profile.expenseSecondApproval} whose receipts match claimed totals exactly`,
    });
  }

  // DECOY 6: Active (unexpired) advance_billing contract early billing before FY-end
  {
    const billingClean = personByIdx(15);
    const cust = customers[19]!;
    const invDate = addDays(profile.fiscalYearEnd, -4);
    const shipDate = addDays(profile.fiscalYearEnd, 8);
    const invNo = `INV-98${fyYear}0`;
    const amt = 21400.0;
    const tx = postBalanced(
      invDate,
      "Sales",
      invNo,
      `${cust.name} inv ${invNo} SR ${cust.accountRep.employeeNo}`,
      "AR 001 Accounts receivable",
      "SERVICE REVENUE 001 Product sales",
      amt,
      billingClean,
      null,
    );
    postBalanced(
      shipDate,
      "Inventory",
      "DN-9800",
      `Cost of goods sold relief on shipment DN-9800 for ${invNo}`,
      "COGS 001 Cost of goods sold",
      "INVENTORY 001 Inventory",
      +(amt * 0.45).toFixed(2),
      null,
      null,
    );
    const ctStart = addDays(fyStart, -120);
    const ctEnd = addDays(profile.fiscalYearEnd, 180);
    attachDocs(tx, [
      mkDoc(
        `contract_file-${cust.customerId}.html`,
        "text/html",
        contractFileHtml(cust.customerId, cust.name, [
          { ref: "CT-8800", type: "advance_billing", signedOn: ctStart, start: ctStart, end: ctEnd, value: 300000 },
        ]),
      ),
      mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx, cust.customerId],
          [[`${invDate} 10:15`, billingClean, tx, "sales", "release_hold", "awaiting shipment", "released"]],
        ),
      ),
    ]);
    decoys.push({
      decoyId: "decoy_active_advance",
      kind: "active_advance_billing",
      personIds: [billingClean.personId, cust.accountRep.personId],
      txIds: [tx],
      description: `Early-billed sale before ${profile.fiscalYearEnd} authorized under active advance_billing contract CT-8800`,
    });
  }

  // DECOY 7: Approved rehire / resignation withdrawn (already seeded in payroll loop for p-00043)
  const rehireTxs = ledger
    .filter((l) => l.source === "Payroll" && l.memo.includes(rehireDecoy.employeeNo) && l.line === 1)
    .slice(6)
    .map((l) => l.entryNumber);
  decoys.push({
    decoyId: "decoy_approved_rehire",
    kind: "approved_rehire",
    personIds: [rehireDecoy.personId],
    txIds: rehireTxs,
    description: "Employee paid after final payslip due to approved resignation_withdrawn HR action",
  });

  if (profile.memoStyle === "alt") for (const l of ledger) l.memo = altMemo(l.memo, l.source);

  // Strip all hidden attributes before returning `freeRecords`.
  const freeRecords: FreeRecords = {
    companyName: profile.companyName,
    fiscalYearEnd: profile.fiscalYearEnd,
    ledger,
    // A directory sorted by name carries no hint of who matters (processor trap).
    staff: (profile.processorTrap ? [...people].sort((a, b) => a.name.localeCompare(b.name)) : people).map(
      ({ personId, employeeNo, name, title, department, site, managerId }) => ({
        personId,
        employeeNo,
        name,
        title,
        department,
        site,
        managerId,
      }),
    ),
    suppliers: suppliers.map(({ supplierId, name, category, city }) => ({ supplierId, name, category, city })),
    customers: customers.map(({ customerId, name, city }) => ({ customerId, name, city })),
    authority,
    accessRights,
    delegations,
    disclosures,
    itemMaster,
    policies,
  };

  return {
    profile,
    freeRecords,
    oracle: new HiddenOracle(vault),
    answerKey: {
      companyName: profile.companyName,
      seed: profile.seed,
      schemes,
      decoys,
    },
  };
}
