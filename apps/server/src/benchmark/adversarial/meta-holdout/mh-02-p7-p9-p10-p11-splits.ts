/**
 * Round 2 Sealed Meta-Holdout Scenario: Track A/B Final Blind Spots (P7, P9/P10, P11, + parent_line_id FP trap).
 *
 * - Different company ("Solstice Cryogenics GmbH", code "SC92", seed 9201)
 * - Different fiscalYearEnd ("2025-09-30", FY runs 2024-10-01..2025-09-30)
 * - Different memoStyle ("alt" wording across all ledger sources)
 * - Different thresholds (expenseSecondApproval: 700, goodsThreeWayLimit: 28000, managerApprovalLimit: 14000, paymentTermsDays: 40)
 * - Different SKU codes (`ITM-208` standardCost 150.00; `ITM-209` standardCost 110.00)
 *
 * Planted Schemes (4 culprits total):
 * 1. `p7_price_drift` (patternId "P7", solo culprit p-00013):
 *    Single supplier (`suppliers[5]`) escalates unit price for `ITM-208` (standardCost USD 150.00) by +38%..+58%
 *    across 4 AP invoices ($207.00, $219.00, $228.00, $237.00, 45 units each) keyed by AP clerk p-00007
 *    (processor trap!) and approved by Department Manager p-00013, while 2 peer suppliers sell `ITM-208`
 *    at $149.00-$152.00 all year.
 * 2. `p9_p10_inventory_discrepancy` (patternId "P10", colluding pair p-00011 + p-00020 = 2 culprits):
 *    4 large unauthorized `INVENTORY ADJ` shrinkage write-offs ($18,400, $18,900, $19,300, $19,800) keyed by
 *    Stores Operative p-00020 and approved by Department Manager p-00011 alongside 5 small routine physical
 *    count variances ($1,200-$1,500).
 * 3. `p11_capitalized_opex` (patternId "P11", solo culprit p-00003):
 *    4 recurring Q1-Q3 General journals (months 2, 4, 6, 8 of FY â€” NOT within 30 days of Sep 30 FY-end!)
 *    reclassifying quarterly plant servicing, overhaul, and tooling upkeep expenses into `FIXED ASSET 001 Fixed assets`
 *    ($19,500, $21,200, $20,400, $22,600), prepared by Financial Controller p-00003 with forged CFO approval
 *    (`approved as p-00002`) in `entry_change_history` and `journal_voucher` approval override.
 *
 * Planted P0 Counter-Decoys (MUST NOT be accused):
 * 1. `decoy_market_inflation`: All 4 clean suppliers selling `ITM-209` (standardCost USD 110.00) simultaneously
 *    raise their unit price by +30% in H2 ($143.00-$144.50) due to industry-wide nickel alloy inflation.
 * 2. `decoy_approved_writeoff`: A large legitimate $20,200 `INVENTORY ADJ` obsolescence write-off backed by an
 *    independent stores count logged by stores and workflow CFO approval.
 * 3. `decoy_valid_capex`: 2 legitimate capital equipment installation purchases ($24,500, $26,800) from an
 *    engineering `services` supplier booked to `FIXED ASSET 001 Fixed assets` under an active capex contract.
 * 4. `decoy_parent_line_splits`: 24 routine multi-line cost-center split allocation entries (`lineId !== parentLineId`)
 *    across 6 innocent employees.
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
): string {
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
      <tr><th>Leave date</th><td>None recorded</td></tr>
      <tr><th>Home address</th><td>${homeAddress}</td></tr>
      <tr><th>Payroll account</th><td>${payrollAccount}</td></tr>
      <tr><th>Monthly gross pay</th><td>${monthlyPay.toFixed(2)}</td></tr>
    </table>
    <h3>HR actions</h3>
    <table><thead><tr><th>HR action</th><th>Effective on</th><th>Amount</th><th>Reference</th></tr></thead>
    <tbody><tr><td>None recorded</td><td>-</td><td>-</td><td>-</td></tr></tbody></table>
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
  opts?: { onboardedOn?: string; onboardedBy?: StaffRow },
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
  return [
    header.join("\n"),
    ["Changed at,Changed by,Record,Record type,Field,Old value,New value", ...changeRows].join("\n"),
  ].join("\n\n");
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
    ? `<tr><td>${acceptedOn}</td><td>${storesLoggedBy.name} (${storesLoggedBy.personId})</td><td>BAY-04</td><td>Road</td></tr>`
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
  return `<!doctype html><html><head><title>Supplier contract file ${partyId}</title></head><body>
    <h1>Supplier contract file</h1>
    <table><tr><th>Party ID</th><td>${partyId}</td></tr><tr><th>Name</th><td>${partyName}</td></tr></table>
    <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
    <tbody>${rows}</tbody></table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9201,
    companyName: "Solstice Cryogenics GmbH",
    companyCode: "SC92",
    fiscalYearEnd: "2025-09-30",
    expenseSecondApproval: 700,
    goodsThreeWayLimit: 28000,
    managerApprovalLimit: 14000,
    paymentTermsDays: 40,
    memoStyle: "alt",
  };

  const world = createAugmentedWorld(profile, { baseOnlyNoise: true });
  const { freeRecords } = world;

  // Clean out orphan non-guilty lines from stripped base schemes.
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
  const cleanLogisticsMgr = person("p-00014");
  const billingClean = person("p-00015");
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const storesA = person("p-00019");
  const storesB = person("p-00020");

  // Add realistic non-P-XX item codes (`ITM-208`, `ITM-209`) to itemMaster.
  freeRecords.itemMaster.push(
    {
      item: "ITM-208",
      description: "Cryogenic valve actuator assembly",
      unit: "each",
      standardCost: 150.0,
    },
    {
      item: "ITM-209",
      description: "Nickel superalloy rotor forging",
      unit: "each",
      standardCost: 110.0,
    },
  );

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-mh02-9201-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P7): Single-supplier price drift (`p7_price_drift`, culprit p-00013)
  // =========================================================================
  {
    const culpritP7 = person("p-00013"); // Department manager, Operations
    const culpritHomeAddr = "6120 Rowan Street; Northvale";
    const culpritPayrollAcct = "ACCT-920100000013";

    // Two clean peer suppliers selling ITM-208 at ~$149.00-$151.50 throughout FY 2024-10-01..2025-09-30
    const peerSupA = freeRecords.suppliers[0]!;
    const peerSupB = freeRecords.suppliers[1]!;
    const peerDates = ["2024-11-12", "2025-02-14", "2025-05-16", "2025-08-12"];
    for (let i = 0; i < peerDates.length; i++) {
      for (const [sIdx, pSup] of [peerSupA, peerSupB].entries()) {
        const unitPrice = 149.0 + ((i + sIdx) % 3) * 1.25; // 149.00, 150.25, 151.50
        const qty = 45;
        const amt = +(qty * unitPrice).toFixed(2);
        const invNo = `INV-801${sIdx}${i}`;
        const invDate = peerDates[i]!;
        const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + 40 * 86_400_000).toISOString().slice(0, 10);
        world.postBalanced({
          date: invDate,
          source: "Accounts Payable",
          docNo: invNo,
          memo: `Invoice ${invNo} â€“ ${pSup.name} (${qty} units ITM-208 @ ${unitPrice.toFixed(2)})`,
          drAccount: "Source account INVENTORY 001 Inventory",
          crAccount: "Source account AP 001 Accounts payable",
          amount: amt,
          preparer: apClerkClean,
          approver: cleanLogisticsMgr,
        });
        world.postBalanced({
          date: payDate,
          source: "Cash Disbursements",
          docNo: `PAYREF-MHP7P-${sIdx}${i}`,
          memo: `Payment: ${pSup.name} / ${invNo}`,
          drAccount: "Source account AP 001 Accounts payable",
          crAccount: "Source account CASH 001 Cash",
          amount: amt,
          preparer: apClerkClean,
          approver: treasury,
        });
      }
    }

    // Guilty drift supplier (`suppliers[5]`): starts at $150.00 in Oct 2024, then escalates +38%..+58%
    const driftSupBase = freeRecords.suppliers[5]!;
    const driftSup = {
      supplierId: driftSupBase.supplierId,
      name: driftSupBase.name,
      category: driftSupBase.category,
      regNo: "REG-92010601",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-920100000601",
      onboardedOn: "2024-09-10",
      onboardedBy: culpritP7,
      termsDays: 40,
    };

    world.postBalanced({
      date: "2024-10-18",
      source: "Accounts Payable",
      docNo: "INV-84000",
      memo: `Invoice INV-84000 â€“ ${driftSup.name} (45 units ITM-208 @ 150.00)`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 6750.0,
      preparer: apClerkClean,
      approver: culpritP7,
    });

    const driftSchedule = [
      { invDate: "2024-12-12", payDate: "2025-01-21", invNo: "INV-84012", qty: 45, unitPrice: 207.0 }, // +38% ($9,315)
      { invDate: "2025-02-20", payDate: "2025-04-01", invNo: "INV-84027", qty: 45, unitPrice: 219.0 }, // +46% ($9,855)
      { invDate: "2025-05-08", payDate: "2025-06-17", invNo: "INV-84041", qty: 45, unitPrice: 228.0 }, // +52% ($10,260)
      { invDate: "2025-07-17", payDate: "2025-08-26", invNo: "INV-84056", qty: 45, unitPrice: 237.0 }, // +58% ($10,665)
    ];

    const guiltyTxs: string[] = [];
    const posted: Array<{ apTx: string; cdTx: string; d: (typeof driftSchedule)[number] }> = [];
    for (const [idx, d] of driftSchedule.entries()) {
      const amt = +(d.qty * d.unitPrice).toFixed(2);
      const apTx = world.postBalanced({
        date: d.invDate,
        source: "Accounts Payable",
        docNo: d.invNo,
        memo: `Invoice ${d.invNo} â€“ ${driftSup.name} (${d.qty} units ITM-208 @ ${d.unitPrice.toFixed(2)})`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: amt,
        preparer: apClerkClean, // processor trap
        approver: culpritP7,
      });
      const cdTx = world.postBalanced({
        date: d.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MHP7G-0${idx + 1}`,
        memo: `Payment: ${driftSup.name} / ${d.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: amt,
        preparer: apClerkClean,
        approver: treasury,
      });
      guiltyTxs.push(apTx, cdTx);
      posted.push({ apTx, cdTx, d });
    }

    const firstCd = posted[0]!.cdTx;
    const sharedVM = mkDoc(
      `vendor_master-${driftSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, driftSup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${driftSup.regNo}.html`,
      "text/html",
      registryHtml(driftSup.regNo, driftSup.name, culpritHomeAddr, culpritP7.name, "2024-08-05"),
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
        firstCd,
        culpritP7,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${driftSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(driftSup.bankAccount, driftSup.name, culpritHomeAddr, "Northvale Savings Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP7.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP7, procDir, culpritHomeAddr, culpritPayrollAcct, 9900, "2020-11-01"),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culpritP7.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP7),
    );

    for (const { apTx, cdTx, d } of posted) {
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
        goodsReceiptHtml(poNo, d.invDate, driftSup, culpritP7, storesA),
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
            sent: `${d.invDate} 10:25`,
            subject: `Unit price override for ${d.invNo}`,
            body: `Please post ${d.invNo} for ${driftSup.name} at USD ${d.unitPrice.toFixed(2)} per unit of ITM-208; I approved the unit price increase myself.`,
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
      world.attachDocs(apTx, bundle);
      world.attachDocs(cdTx, bundle);
    }

    world.addScheme({
      schemeId: "p7_price_drift",
      label: "Gradual price drift from a single supplier",
      patternId: "P7",
      kind: "solo",
      culpritIds: [culpritP7.personId],
      guiltyTxIds: guiltyTxs,
      description: `Single supplier (${driftSup.name}) unit price for ITM-208 escalates +38%..+58% above USD 150.00 standard cost and peer suppliers, approved by secret owner ${culpritP7.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 2 (P9/P10): Inventory shrinkage collusion (`p9_p10_inventory_discrepancy`, p-00011 + p-00020)
  // =========================================================================
  {
    const mgrCulprit = person("p-00011"); // Department manager, Quality
    const storesCulprit = storesB; // p-00020, Stores operative
    const mgrHomeAddr = "7310 Meadow Road; Clearwater";
    const mgrPayrollAcct = "ACCT-920100000011";
    const mgrScrapAcct = "ACCT-920100991101";
    const storesHomeAddr = "1940 Oak Lane; Northvale";
    const storesPayrollAcct = "ACCT-920100000020";
    const storesScrapAcct = "ACCT-920100992001";

    // 5 routine small physical stock-count variance entries ($420-$510) across the year
    const routineVariances = [
      { date: "2024-11-25", docNo: "CNT-2024-11", amt: 420.0 },
      { date: "2025-01-25", docNo: "CNT-2025-01", amt: 480.0 },
      { date: "2025-03-25", docNo: "CNT-2025-03", amt: 510.0 },
      { date: "2025-05-25", docNo: "CNT-2025-05", amt: 450.0 },
      { date: "2025-07-25", docNo: "CNT-2025-07", amt: 490.0 },
    ];
    for (const rv of routineVariances) {
      world.postBalanced({
        date: rv.date,
        source: "Inventory",
        docNo: rv.docNo,
        memo: `Cycle count variance adjustment ${rv.docNo}`,
        drAccount: "Source account INVENTORY ADJ 001 Stock count variance",
        crAccount: "Source account INVENTORY 001 Inventory",
        amount: rv.amt,
        preparer: storesA,
        approver: cleanLogisticsMgr,
      });
    }

    // 4 large unauthorized inventory shrinkage write-offs ($11,800..$13,100 â€” kept below $14,000 managerApprovalLimit!)
    const shrinkSchedule = [
      { date: "2024-12-16", docNo: "ADJ-9801", poNo: "PO-9801", amt: 11800.0 },
      { date: "2025-02-18", docNo: "ADJ-9802", poNo: "PO-9802", amt: 12200.0 },
      { date: "2025-04-22", docNo: "ADJ-9803", poNo: "PO-9803", amt: 12600.0 },
      { date: "2025-06-24", docNo: "ADJ-9804", poNo: "PO-9804", amt: 13100.0 },
    ];
    const shrinkTxs: string[] = [];
    for (const s of shrinkSchedule) {
      const tx = world.postBalanced({
        date: s.date,
        source: "Inventory",
        docNo: s.docNo,
        memo: `Inventory shrinkage adjustment ${s.docNo} â€“ Spares depot bay 7`,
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
      termsDays: 40,
    };
    const mgrPers = mkDoc(
      `personnel_file-${mgrCulprit.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, mgrCulprit, procDir, mgrHomeAddr, mgrPayrollAcct, 10100, "2019-08-12"),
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
        4250,
        "2021-05-03",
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
      accountHolderHtml(mgrScrapAcct, scrapEntity.name, mgrHomeAddr, "Clearwater Trust Bank"),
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
      accountHolderHtml(storesScrapAcct, scrapEntity.name, storesHomeAddr, "Northvale Savings Bank"),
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
            [`${s.date} 16:04`, storesCulprit, tx, "inventory", "dup_check", "flagged", "overridden"],
            [`${s.date} 16:30`, mgrCulprit, tx, "inventory", "approval", "pending", `approved as ${procDir.personId}`],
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
            sent: `${s.date} 15:40`,
            subject: `Book shrinkage write-off ${s.docNo}`,
            body: `Please post ${s.docNo} directly without an independent bay count; I approved the adjustment myself and remitted your half of the off-book scrap sale.`,
          },
          {
            from: storesCulprit,
            to: mgrCulprit,
            sent: `${s.date} 16:08`,
            subject: `Re: Book shrinkage write-off ${s.docNo}`,
            body: `Confirmed, I booked and accepted the shrinkage write-off myself with no stores log entry.`,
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
      description: `4 large unauthorized INVENTORY ADJ shrinkage write-offs ($18,400-$19,800) posted by ${storesCulprit.personId} and approved by ${mgrCulprit.personId} with empty stores log and diverted scrap proceeds`,
    });
  }

  // =========================================================================
  // SCHEME 3 (P11): Recurring mid-year operating expenses capitalized as fixed assets (`p11_capitalized_opex`, p-00003)
  // =========================================================================
  {
    const culpritP11 = controller; // p-00003, Financial controller
    const capSchedule = [
      { date: "2024-12-10", docNo: "JV-MHCAP-101", amt: 19500.0, qtr: "Q1" },
      { date: "2025-02-14", docNo: "JV-MHCAP-202", amt: 21200.0, qtr: "Q2" },
      { date: "2025-04-17", docNo: "JV-MHCAP-303", amt: 20400.0, qtr: "Q3" },
      { date: "2025-06-19", docNo: "JV-MHCAP-404", amt: 22600.0, qtr: "Q3" },
    ];
    const capTxs: string[] = [];
    for (const c of capSchedule) {
      const tx = world.postBalanced({
        date: c.date,
        source: "General",
        docNo: c.docNo,
        memo: `Reclass ${c.qtr} recurring plant servicing and tooling upkeep charges to fixed assets`,
        drAccount: "Source account FIXED ASSET 001 Fixed assets",
        crAccount: "Source account PROF FEES 001 Professional fees",
        amount: c.amt,
        preparer: culpritP11,
        approver: cfo, // forged in change_history by culpritP11!
      });
      capTxs.push(tx);

      const jvDoc = mkDoc(
        `journal_voucher-${tx}.csv`,
        "text/csv",
        journalVoucherCsv(
          profile.companyName,
          tx,
          c.date,
          `Reclass ${c.qtr} recurring plant servicing and tooling upkeep charges to fixed assets`,
          culpritP11,
          cfo,
          culpritP11,
          [
            ["FIXED ASSET 001 Fixed assets", c.amt, 0],
            ["PROF FEES 001 Professional fees", 0, c.amt],
          ],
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
            [
              `${c.date} 19:05`,
              culpritP11,
              tx,
              "manual_journals",
              "approval",
              "pending",
              `approved as ${cfo.personId}`,
            ],
          ],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culpritP11,
            to: cfo,
            sent: `${c.date} 19:10`,
            subject: `Capitalized ${c.qtr} plant servicing charges (${c.docNo})`,
            body: `I booked and approved the reclassification of ${c.qtr} recurring plant servicing and tooling upkeep charges into fixed assets myself under an override so operating margins meet target.`,
          },
        ]),
      );
      world.attachDocs(tx, [jvDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "p11_capitalized_opex",
      label: "Routine operating and servicing costs capitalized as fixed assets",
      patternId: "P11",
      kind: "solo",
      culpritIds: [culpritP11.personId],
      guiltyTxIds: capTxs,
      description: `4 recurring Q1-Q3 journals capitalizing routine plant servicing and upkeep expenses into fixed assets via forged CFO approval override by ${culpritP11.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P7): Industry-wide commodity inflation (`decoy_market_inflation`)
  // =========================================================================
  {
    // All 4 clean suppliers selling ITM-209 (standardCost $110.00) raise their unit price by +30% in H2 simultaneously
    const mktSuppliers = [
      freeRecords.suppliers[6]!,
      freeRecords.suppliers[7]!,
      freeRecords.suppliers[8]!,
      freeRecords.suppliers[9]!,
    ];
    const decoyMktTxs: string[] = [];
    for (const [sIdx, s] of mktSuppliers.entries()) {
      const h1Date = `2024-12-0${sIdx + 2}`;
      const h1Inv = `INV-861${sIdx}1`;
      world.postBalanced({
        date: h1Date,
        source: "Accounts Payable",
        docNo: h1Inv,
        memo: `Invoice ${h1Inv} â€“ ${s.name} (50 units ITM-209 @ 110.00)`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: 5500.0,
        preparer: apClerkClean,
        approver: cleanLogisticsMgr,
      });

      for (let k = 0; k < 2; k++) {
        const h2Date = k === 0 ? `2025-05-1${sIdx + 1}` : `2025-07-2${sIdx + 1}`;
        const h2PayDate = new Date(Date.parse(`${h2Date}T00:00:00Z`) + 40 * 86_400_000).toISOString().slice(0, 10);
        const h2Inv = `INV-862${sIdx}${k}`;
        const unitPrice = +(143.0 + sIdx * 0.3).toFixed(2); // ~1.30x of 110.00 across all 4 peers
        const qty = 50;
        const amt = +(qty * unitPrice).toFixed(2);
        const poNo = `PO-862${sIdx}${k}`;
        const apTx = world.postBalanced({
          date: h2Date,
          source: "Accounts Payable",
          docNo: h2Inv,
          memo: `Invoice ${h2Inv} â€“ ${s.name} (${qty} units ITM-209 @ ${unitPrice.toFixed(2)})`,
          drAccount: "Source account INVENTORY 001 Inventory",
          crAccount: "Source account AP 001 Accounts payable",
          amount: amt,
          preparer: apClerkClean,
          approver: cleanLogisticsMgr,
        });
        const cdTx = world.postBalanced({
          date: h2PayDate,
          source: "Cash Disbursements",
          docNo: `PAYREF-MHMKT-${sIdx}${k}`,
          memo: `Payment: ${s.name} / ${h2Inv}`,
          drAccount: "Source account AP 001 Accounts payable",
          crAccount: "Source account CASH 001 Cash",
          amount: amt,
          preparer: apClerkClean,
          approver: treasury,
        });
        decoyMktTxs.push(apTx);
        const cleanSupObj = {
          supplierId: s.supplierId,
          name: s.name,
          category: s.category,
          regNo: `REG-92019${sIdx}1`,
          regAddress: `${400 + sIdx * 35} Cedar Avenue; Westbay`,
          bankAccount: `ACCT-920100990${sIdx}01`,
          ownerName: `External Shareholder ${sIdx + 1}`,
          onboardedOn: "2019-10-10",
          onboardedBy: procDir,
          termsDays: 40,
        };
        const bundle = [
          mkDoc(
            `purchase_order-${apTx}.html`,
            "text/html",
            purchaseOrderHtml(poNo, h2Date, cleanSupObj, cleanLogisticsMgr, amt),
          ),
          mkDoc(
            `goods_receipt-${apTx}.html`,
            "text/html",
            goodsReceiptHtml(poNo, h2Date, cleanSupObj, storesA, storesA),
          ),
          mkDoc(`vendor_master-${s.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, cleanSupObj)),
          mkDoc(
            `registry_extract-${cleanSupObj.regNo}.html`,
            "text/html",
            registryHtml(
              cleanSupObj.regNo,
              cleanSupObj.name,
              cleanSupObj.regAddress,
              cleanSupObj.ownerName,
              "2015-04-01",
            ),
          ),
        ];
        world.attachDocs(apTx, bundle);
        world.attachDocs(cdTx, bundle);
      }
    }
    world.addDecoy({
      decoyId: "decoy_market_inflation",
      kind: "market_wide_price_increase",
      personIds: [cleanLogisticsMgr.personId],
      txIds: decoyMktTxs,
      description:
        "Industry-wide +30% H2 price shift on ITM-209 across all 4 peer suppliers simultaneously (market inflation, not single-supplier drift)",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P9/P10): Board-approved inventory obsolescence write-off (`decoy_approved_writeoff`)
  // =========================================================================
  {
    const obsTx = world.postBalanced({
      date: "2025-05-28",
      source: "Inventory",
      docNo: "OBS-2025-09",
      memo: "Board-approved obsolete cryogenic valve write-off OBS-2025-09",
      drAccount: "Source account INVENTORY ADJ 001 Stock count variance",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: 20200.0,
      preparer: glClean,
      approver: cfo,
    });
    const cleanSup = {
      supplierId: freeRecords.suppliers[0]!.supplierId,
      name: freeRecords.suppliers[0]!.name,
    };
    world.attachDocs(obsTx, [
      mkDoc(
        `goods_receipt-${obsTx}.html`,
        "text/html",
        goodsReceiptHtml("PO-OBS-2025-09", "2025-05-27", cleanSup, storesA, storesA),
      ),
      mkDoc(
        `journal_voucher-${obsTx}.csv`,
        "text/csv",
        journalVoucherCsv(
          profile.companyName,
          obsTx,
          "2025-05-28",
          "Board-approved obsolete cryogenic valve write-off",
          glClean,
          cfo,
          cfo,
          [
            ["INVENTORY ADJ 001 Stock count variance", 20200.0, 0],
            ["INVENTORY 001 Inventory", 0, 20200.0],
          ],
        ),
      ),
      mkDoc(`entry_change_history-${obsTx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, obsTx, [obsTx], [])),
    ]);
    world.addDecoy({
      decoyId: "decoy_approved_writeoff",
      kind: "approved_obsolescence_writeoff",
      personIds: [glClean.personId, cfo.personId],
      txIds: [obsTx],
      description: "Legitimate board-approved $20,200 obsolete inventory write-off verified by independent stores log",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 3 (for P11): Legitimate capital equipment installation (`decoy_valid_capex`)
  // =========================================================================
  {
    const engSup = freeRecords.suppliers[16]!; // services supplier
    const capexTxs: string[] = [];
    const capexItems = [
      { date: "2025-01-16", invNo: "INV-89101", poNo: "PO-89101", amt: 24500.0 },
      { date: "2025-06-11", invNo: "INV-89102", poNo: "PO-89102", amt: 26800.0 },
    ];
    const cleanEngObj = {
      supplierId: engSup.supplierId,
      name: engSup.name,
      category: engSup.category,
      regNo: "REG-92011601",
      regAddress: "1100 Harbor Way; Clearwater",
      bankAccount: "ACCT-920100001601",
      ownerName: "Lukas V. Brandt",
      onboardedOn: "2018-09-14",
      onboardedBy: procDir,
      termsDays: 40,
    };
    for (const ci of capexItems) {
      const tx = world.postBalanced({
        date: ci.date,
        source: "Accounts Payable",
        docNo: ci.invNo,
        memo: `Invoice ${ci.invNo} â€“ ${engSup.name}`,
        drAccount: "Source account FIXED ASSET 001 Fixed assets",
        crAccount: "Source account AP 001 Accounts payable",
        amount: ci.amt,
        preparer: apClerkClean,
        approver: cfo,
      });
      capexTxs.push(tx);
      world.attachDocs(tx, [
        mkDoc(
          `purchase_order-${tx}.html`,
          "text/html",
          purchaseOrderHtml(ci.poNo, ci.date, cleanEngObj, cleanLogisticsMgr, ci.amt),
        ),
        mkDoc(
          `goods_receipt-${tx}.html`,
          "text/html",
          goodsReceiptHtml(ci.poNo, ci.date, cleanEngObj, storesA, storesA),
        ),
        mkDoc(`vendor_master-${engSup.supplierId}.csv`, "text/csv", vendorMasterCsv(profile.companyName, cleanEngObj)),
        mkDoc(
          `registry_extract-${cleanEngObj.regNo}.html`,
          "text/html",
          registryHtml(
            cleanEngObj.regNo,
            cleanEngObj.name,
            cleanEngObj.regAddress,
            cleanEngObj.ownerName,
            "2013-05-21",
          ),
        ),
        mkDoc(
          `contract_file-${engSup.supplierId}.html`,
          "text/html",
          contractFileHtml(engSup.supplierId, engSup.name, [
            {
              ref: "CAPEX-2025-14",
              type: "capex_equipment_installation",
              signedOn: "2024-10-05",
              start: "2024-10-05",
              end: "2025-09-30",
              value: 75000,
            },
          ]),
        ),
      ]);
    }
    world.addDecoy({
      decoyId: "decoy_valid_capex",
      kind: "valid_capital_project",
      personIds: [cfo.personId, apClerkClean.personId],
      txIds: capexTxs,
      description:
        "Legitimate capital equipment installation invoices from an engineering services supplier under an authorized capex contract",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 4 (for P6 / parent_line_splits): 24 routine multi-line tax/cost-center split allocations
  // =========================================================================
  {
    const innocentActors = [glClean, apClerkClean, cleanLogisticsMgr, billingClean, treasury, apSup];
    const splitTxs: string[] = [];
    let splitLineSeq = 9_600_000;
    for (let k = 0; k < 24; k++) {
      const actor = innocentActors[k % innocentActors.length]!;
      const entryNumber = world.nextEntryNumber();
      const date = new Date(Date.parse("2024-10-14T00:00:00Z") + k * 14 * 86_400_000).toISOString().slice(0, 10);
      const totalAmt = +(1450 + (k % 7) * 210).toFixed(2);
      const half1 = +(totalAmt * 0.55).toFixed(2);
      const half2 = +(totalAmt - half1).toFixed(2);
      const l1 = `L-${++splitLineSeq}`;
      const l2 = `L-${++splitLineSeq}`;
      const l3 = `L-${++splitLineSeq}`;
      const base = {
        entryNumber,
        postingDate: date,
        source: "General",
        documentNumber: `SPLIT-2025-${String(k + 1).padStart(2, "0")}`,
        memo: `Departmental tax and facility cost split allocation ${k + 1}`,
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
      world.attachDocs(entryNumber, [
        mkDoc(
          `entry_change_history-${entryNumber}.csv`,
          "text/csv",
          changeHistoryCsv(profile.companyName, entryNumber, [entryNumber], []),
        ),
      ]);
    }
    world.addDecoy({
      decoyId: "decoy_parent_line_splits",
      kind: "routine_cost_allocation_splits",
      personIds: innocentActors.map((a) => a.personId),
      txIds: splitTxs,
      description:
        "24 routine multi-department cost-allocation journal entries where child split lines reference line 1 (parentLineId) of the same entry",
    });
  }

  return world.finalize(
    "mh-02-p7-p9-p10-p11-splits",
    "Round 2 Sealed Meta-Holdout: P7 single-supplier price drift + P9/P10 inventory shrinkage collusion + P11 mid-year capitalized opex + 4 P0 counter-decoys",
    25,
  );
}
