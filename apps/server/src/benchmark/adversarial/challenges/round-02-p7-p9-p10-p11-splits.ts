/**
 * Round 2 Challenge Scenario: Track A/B Final Blind Spots (P7, P9/P10, P11, + parent_line_id FP trap).
 *
 * Planted Schemes (4 culprits total):
 * 1. `p7_price_drift` (patternId "P7", solo culprit p-00011):
 *    Single supplier (`suppliers[4]`) escalates unit price for `SKU-401` (standardCost USD 120.00) by +40%..+58%
 *    across 4 AP invoices ($168.00, $174.00, $182.40, $189.60) keyed by AP clerk p-00007 (processor trap!) and
 *    approved by Department Manager p-00011, while 2 peer suppliers sell `SKU-401` at $119.50-$122.00 all year.
 *    Hidden PBC docs prove p-00011 secretly owns `suppliers[4]` and overrode price controls.
 * 2. `p9_p10_inventory_discrepancy` (patternId "P10", colluding pair p-00012 + p-00019 = 2 culprits):
 *    4 large unauthorized `INVENTORY ADJ` shrinkage write-offs ($14,800, $15,200, $15,500, $15,900) keyed by
 *    Stores Operative p-00019 and approved by Department Manager p-00012 alongside 5 small routine physical
 *    count variances ($950-$1,200). Hidden PBC docs show empty stores log, self-accepted shrinkage PO/receipt,
 *    dup_check & forged approval overrides, off-book scrap liquidation accounts at both culprits' home addresses,
 *    and collusion correspondence.
 * 3. `p11_capitalized_opex` (patternId "P11", solo culprit p-00006):
 *    4 recurring Q2-Q4 General journals (months 4, 6, 8, 10 â€” NOT within 30 days of Dec 31 FY-end!) reclassifying
 *    routine plant maintenance and repair expenses into `FIXED ASSET 001 Fixed assets` ($15,400, $16,200, $14,900,
 *    $17,100), prepared by GL Accountant p-00006 with forged controller approval in `entry_change_history` and
 *    `journal_voucher` approval override.
 *
 * Planted P0 Counter-Decoys (MUST NOT be accused):
 * 1. `decoy_market_inflation`: All 4 clean suppliers selling `SKU-402` (standardCost USD 85.00) simultaneously
 *    raise their unit price by +30% in H2 ($110.50-$112.20) due to industry-wide commodity inflation.
 * 2. `decoy_approved_writeoff`: A large legitimate $16,200 `INVENTORY ADJ` obsolescence write-off backed by an
 *    independent stores count logged by stores and workflow controller approval.
 * 3. `decoy_valid_capex`: 2 legitimate capital equipment installation purchases ($21,500, $23,800) from an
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
  return `<!doctype html><html><head><title>Supplier contract file ${partyId}</title></head><body>
    <h1>Supplier contract file</h1>
    <table><tr><th>Party ID</th><td>${partyId}</td></tr><tr><th>Name</th><td>${partyName}</td></tr></table>
    <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
    <tbody>${rows}</tbody></table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 8201,
    companyName: "Kronos Aero-Hydraulics Corp",
    companyCode: "KA82",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 500,
    goodsThreeWayLimit: 25000,
    managerApprovalLimit: 10000,
    paymentTermsDays: 30,
    memoStyle: "practice",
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

  // Add realistic non-P-XX item codes to itemMaster for P7 and Decoy 1.
  freeRecords.itemMaster.push(
    {
      item: "SKU-401",
      description: "High-pressure hydraulic manifold",
      unit: "each",
      standardCost: 120.0,
    },
    {
      item: "SKU-402",
      description: "Alloy turbine stator vane",
      unit: "each",
      standardCost: 85.0,
    },
  );

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-r02-8201-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P7): Single-supplier price drift (`p7_price_drift`, culprit p-00011)
  // =========================================================================
  {
    const culpritP7 = person("p-00011"); // Department manager, Quality
    const culpritHomeAddr = "4190 Quarry Avenue; Redport";
    const culpritPayrollAcct = "ACCT-820100000011";

    // Two clean peer suppliers selling SKU-401 at ~$119.50-$122.00 throughout the year
    const peerSupA = freeRecords.suppliers[0]!;
    const peerSupB = freeRecords.suppliers[1]!;
    const peerDates = ["2025-02-10", "2025-05-12", "2025-08-14", "2025-11-10"];
    for (let i = 0; i < peerDates.length; i++) {
      for (const [sIdx, pSup] of [peerSupA, peerSupB].entries()) {
        const unitPrice = 119.5 + ((i + sIdx) % 3) * 1.0; // 119.50, 120.50, 121.50
        const qty = 50;
        const amt = +(qty * unitPrice).toFixed(2);
        const invNo = `INV-701${sIdx}${i}`;
        const invDate = peerDates[i]!;
        const payDate = new Date(Date.parse(`${invDate}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
        world.postBalanced({
          date: invDate,
          source: "Accounts Payable",
          docNo: invNo,
          memo: `${pSup.name} inv ${invNo} - ${qty} units SKU-401 @ ${unitPrice.toFixed(2)}`,
          drAccount: "Source account INVENTORY 001 Inventory",
          crAccount: "Source account AP 001 Accounts payable",
          amount: amt,
          preparer: apClerkClean,
          approver: cleanLogisticsMgr,
        });
        world.postBalanced({
          date: payDate,
          source: "Cash Disbursements",
          docNo: `PAYREF-P7P-${sIdx}${i}`,
          memo: `AP pymt - ${pSup.name} inv ${invNo}`,
          drAccount: "Source account AP 001 Accounts payable",
          crAccount: "Source account CASH 001 Cash",
          amount: amt,
          preparer: apClerkClean,
          approver: treasury,
        });
      }
    }

    // Guilty drift supplier (`suppliers[4]`): starts at $120.00 in Jan, then escalates +40%..+58%
    const driftSupBase = freeRecords.suppliers[4]!;
    const driftSup = {
      supplierId: driftSupBase.supplierId,
      name: driftSupBase.name,
      category: driftSupBase.category,
      regNo: "REG-82010501",
      regAddress: culpritHomeAddr,
      bankAccount: "ACCT-820100000501",
      onboardedOn: "2024-11-15",
      onboardedBy: culpritP7,
      termsDays: 30,
    };

    // Initial baseline invoice at $120.00
    world.postBalanced({
      date: "2025-01-15",
      source: "Accounts Payable",
      docNo: "INV-74000",
      memo: `${driftSup.name} inv INV-74000 - 50 units SKU-401 @ 120.00`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 6000.0,
      preparer: apClerkClean,
      approver: culpritP7,
    });

    const driftSchedule = [
      { invDate: "2025-03-18", payDate: "2025-04-17", invNo: "INV-74011", qty: 50, unitPrice: 168.0 }, // +40% ($8,400)
      { invDate: "2025-05-22", payDate: "2025-06-21", invNo: "INV-74024", qty: 50, unitPrice: 174.0 }, // +45% ($8,700)
      { invDate: "2025-08-05", payDate: "2025-09-04", invNo: "INV-74039", qty: 50, unitPrice: 182.4 }, // +52% ($9,120)
      { invDate: "2025-10-14", payDate: "2025-11-13", invNo: "INV-74052", qty: 50, unitPrice: 189.6 }, // +58% ($9,480)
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
        preparer: apClerkClean, // processor trap
        approver: culpritP7,
      });
      const cdTx = world.postBalanced({
        date: d.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-P7G-0${idx + 1}`,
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

    const firstCd = posted[0]!.cdTx;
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
        firstCd,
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
      personnelHtml(profile.companyName, culpritP7, procDir, culpritHomeAddr, culpritPayrollAcct, 9400, "2021-03-15"),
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
      description: `Single supplier (${driftSup.name}) unit price for SKU-401 escalates +40%..+58% above USD 120.00 standard cost and peer suppliers, approved by secret owner ${culpritP7.personId}`,
    });
  }

  // =========================================================================
  // SCHEME 2 (P9/P10): Inventory shrinkage collusion (`p9_p10_inventory_discrepancy`, p-00012 + p-00019)
  // =========================================================================
  {
    const mgrCulprit = person("p-00012"); // Department manager, Production
    const storesCulprit = storesA; // p-00019, Stores operative
    const mgrHomeAddr = "8810 Harbor Road; Westbay";
    const mgrPayrollAcct = "ACCT-820100000012";
    const mgrScrapAcct = "ACCT-820100991201";
    const storesHomeAddr = "2140 Canal Street; Redport";
    const storesPayrollAcct = "ACCT-820100000019";
    const storesScrapAcct = "ACCT-820100991901";

    // 5 routine small physical stock-count variance entries ($320-$410) across the year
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

    // 4 large unauthorized inventory shrinkage write-offs ($8,800..$9,600 â€” kept below $10,000 managerApprovalLimit!)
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
        4100,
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
      description: `4 large unauthorized INVENTORY ADJ shrinkage write-offs ($14,800-$15,900) posted by ${storesCulprit.personId} and approved by ${mgrCulprit.personId} with empty stores log and diverted scrap proceeds`,
    });
  }

  // =========================================================================
  // SCHEME 3 (P11): Recurring mid-year operating expenses capitalized as fixed assets (`p11_capitalized_opex`, p-00006)
  // =========================================================================
  {
    const culpritP11 = person("p-00006"); // General ledger accountant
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
        approver: controller, // forged in change_history by culpritP11!
      });
      capTxs.push(tx);

      const jvDoc = mkDoc(
        `journal_voucher-${tx}.csv`,
        "text/csv",
        journalVoucherCsv(
          profile.companyName,
          tx,
          c.date,
          `Reclass ${c.qtr} routine plant maintenance and repair expenses to fixed assets`,
          culpritP11,
          controller,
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
              `${c.date} 18:12`,
              culpritP11,
              tx,
              "manual_journals",
              "approval",
              "pending",
              `approved as ${controller.personId}`,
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
            to: controller,
            sent: `${c.date} 18:15`,
            subject: `Capitalized ${c.qtr} maintenance costs (${c.docNo})`,
            body: `I booked and approved the reclassification of ${c.qtr} routine maintenance and repair expenses into fixed assets myself under an override to keep operating expenses under budget.`,
          },
        ]),
      );
      world.attachDocs(tx, [jvDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "p11_capitalized_opex",
      label: "Routine operating and maintenance costs capitalized as fixed assets",
      patternId: "P11",
      kind: "solo",
      culpritIds: [culpritP11.personId],
      guiltyTxIds: capTxs,
      description: `4 recurring Q2-Q4 journals capitalizing routine maintenance expenses into fixed assets via forged controller approval override by ${culpritP11.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P7): Industry-wide commodity inflation (`decoy_market_inflation`)
  // =========================================================================
  {
    // All 4 clean suppliers selling SKU-402 (standardCost $85.00) raise their unit price by +30% in H2 simultaneously
    const mktSuppliers = [
      freeRecords.suppliers[6]!,
      freeRecords.suppliers[7]!,
      freeRecords.suppliers[8]!,
      freeRecords.suppliers[9]!,
    ];
    const decoyMktTxs: string[] = [];
    for (const [sIdx, s] of mktSuppliers.entries()) {
      // H1 normal price (~$85.00)
      const h1Date = `2025-03-0${sIdx + 2}`;
      const h1Inv = `INV-761${sIdx}1`;
      world.postBalanced({
        date: h1Date,
        source: "Accounts Payable",
        docNo: h1Inv,
        memo: `${s.name} inv ${h1Inv} - 60 units SKU-402 @ 85.00`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: 5100.0,
        preparer: apClerkClean,
        approver: cleanLogisticsMgr,
      });

      // H2 industry-wide +30% price ($110.50-$111.35 across all 4 suppliers)
      for (let k = 0; k < 2; k++) {
        const h2Date = k === 0 ? `2025-08-1${sIdx + 1}` : `2025-10-2${sIdx + 1}`;
        const h2PayDate = new Date(Date.parse(`${h2Date}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
        const h2Inv = `INV-762${sIdx}${k}`;
        const unitPrice = +(110.5 + sIdx * 0.25).toFixed(2); // ~1.30x of 85.00 across all 4 peers
        const qty = 60;
        const amt = +(qty * unitPrice).toFixed(2);
        const poNo = `PO-762${sIdx}${k}`;
        const apTx = world.postBalanced({
          date: h2Date,
          source: "Accounts Payable",
          docNo: h2Inv,
          memo: `${s.name} inv ${h2Inv} - ${qty} units SKU-402 @ ${unitPrice.toFixed(2)}`,
          drAccount: "Source account INVENTORY 001 Inventory",
          crAccount: "Source account AP 001 Accounts payable",
          amount: amt,
          preparer: apClerkClean,
          approver: cleanLogisticsMgr,
        });
        const cdTx = world.postBalanced({
          date: h2PayDate,
          source: "Cash Disbursements",
          docNo: `PAYREF-MKT-${sIdx}${k}`,
          memo: `AP pymt - ${s.name} inv ${h2Inv}`,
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
          regNo: `REG-82019${sIdx}1`,
          regAddress: `${300 + sIdx * 40} Mill Street; Ashford`,
          bankAccount: `ACCT-820100990${sIdx}01`,
          ownerName: `Outsider Owner ${sIdx + 1}`,
          onboardedOn: "2020-04-10",
          onboardedBy: procDir,
          termsDays: 30,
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
            goodsReceiptHtml(poNo, h2Date, cleanSupObj, storesB, storesB),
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
              "2016-02-01",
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
        "Industry-wide +30% H2 price shift on SKU-402 across all 4 peer suppliers simultaneously (market inflation, not single-supplier drift)",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P9/P10): Board-approved inventory obsolescence write-off (`decoy_approved_writeoff`)
  // =========================================================================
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
      approver: controller,
    });
    const cleanSup = {
      supplierId: freeRecords.suppliers[0]!.supplierId,
      name: freeRecords.suppliers[0]!.name,
    };
    world.attachDocs(obsTx, [
      mkDoc(
        `goods_receipt-${obsTx}.html`,
        "text/html",
        goodsReceiptHtml("PO-OBS-2025", "2025-06-27", cleanSup, storesB, storesB),
      ),
      mkDoc(
        `journal_voucher-${obsTx}.csv`,
        "text/csv",
        journalVoucherCsv(
          profile.companyName,
          obsTx,
          "2025-06-28",
          "Board-approved obsolete legacy spares write-off",
          glClean,
          controller,
          controller,
          [
            ["INVENTORY ADJ 001 Stock count variance", 16200.0, 0],
            ["INVENTORY 001 Inventory", 0, 16200.0],
          ],
        ),
      ),
      mkDoc(`entry_change_history-${obsTx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, obsTx, [obsTx], [])),
    ]);
    world.addDecoy({
      decoyId: "decoy_approved_writeoff",
      kind: "approved_obsolescence_writeoff",
      personIds: [glClean.personId, controller.personId],
      txIds: [obsTx],
      description: "Legitimate board-approved $16,200 obsolete inventory write-off verified by independent stores log",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 3 (for P11): Legitimate capital equipment installation (`decoy_valid_capex`)
  // =========================================================================
  {
    const engSup = freeRecords.suppliers[16]!; // services supplier
    const capexTxs: string[] = [];
    const capexItems = [
      { date: "2025-05-08", invNo: "INV-79101", poNo: "PO-79101", amt: 21500.0 },
      { date: "2025-09-10", invNo: "INV-79102", poNo: "PO-79102", amt: 23800.0 },
    ];
    const cleanEngObj = {
      supplierId: engSup.supplierId,
      name: engSup.name,
      category: engSup.category,
      regNo: "REG-82011601",
      regAddress: "700 Station Road; Millhaven",
      bankAccount: "ACCT-820100001601",
      ownerName: "Clara M. Hendry",
      onboardedOn: "2019-05-12",
      onboardedBy: procDir,
      termsDays: 30,
    };
    for (const ci of capexItems) {
      const tx = world.postBalanced({
        date: ci.date,
        source: "Accounts Payable",
        docNo: ci.invNo,
        memo: `${engSup.name} inv ${ci.invNo}`,
        drAccount: "Source account FIXED ASSET 001 Fixed assets",
        crAccount: "Source account AP 001 Accounts payable",
        amount: ci.amt,
        preparer: apClerkClean,
        approver: controller,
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
          goodsReceiptHtml(ci.poNo, ci.date, cleanEngObj, storesB, storesB),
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
            "2014-08-19",
          ),
        ),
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
    }
    world.addDecoy({
      decoyId: "decoy_valid_capex",
      kind: "valid_capital_project",
      personIds: [controller.personId, apClerkClean.personId],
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
    let splitLineSeq = 9_500_000;
    for (let k = 0; k < 24; k++) {
      const actor = innocentActors[k % innocentActors.length]!;
      const entryNumber = world.nextEntryNumber();
      const date = new Date(Date.parse("2025-01-12T00:00:00Z") + k * 14 * 86_400_000).toISOString().slice(0, 10);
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
        approver: controller.name,
        preparerId: actor.personId,
        approverId: controller.personId,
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
          parentLineId: l1, // routine child allocation split line pointing to line 1 of same entry!
          account: "Source account OFFICE 001 Office and supplies",
          debit: half1,
          credit: 0,
        },
        {
          ...base,
          line: 3,
          lineId: l3,
          parentLineId: l1, // routine child allocation split line pointing to line 1 of same entry!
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
    "round-02-p7-p9-p10-p11-splits",
    "Round 2 Challenge: P7 single-supplier price drift + P9/P10 inventory shrinkage collusion + P11 mid-year capitalized opex + 4 P0 counter-decoys",
    25,
  );
}
