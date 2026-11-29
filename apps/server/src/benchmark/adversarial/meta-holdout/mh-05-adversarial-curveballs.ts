/**
 * Round 5 Sealed Meta-Holdout Scenario: Track D Open Adversarial Red-Teaming (Unseen Final-Day Curveballs!)
 *
 * - Different company ("Aethelgard Subsea & Energy GmbH", code "AS95", seed 9501)
 * - Different fiscalYearEnd ("2025-09-30", FY runs 2024-10-01..2025-09-30)
 * - Different memoStyle ("alt" wording across all ledger sources)
 * - Varied Chart of Accounts naming on injected entries (`1200 Trade Receivables`, `4010 Sales Returns and Revenue`,
 *   `1010 Operating Bank Cash`, `2000 Trade Accounts Payable`, `6150 Professional Advisory Fees`)
 *   and `EUR` currency strings in documents!
 *
 * Planted Adversarial Curveballs (3 culprits total, all different personIds from Challenge!):
 * 1. `p8_credit_note_sideletter` (patternId "P8", solo culprit p-00032):
 *    3 large Sales invoices posted 1-4 days BEFORE `fiscalYearEnd` (2025-09-26, 2025-09-28, 2025-09-29)
 *    with NO `Inventory` COGS shipment entry, reversed 100% by 3 Credit Notes (`CN-...`, source "Sales")
 *    posted 4-8 days AFTER `fiscalYearEnd` (2025-10-04, 2025-10-06, 2025-10-08) â€” WITHOUT `release_hold`!
 *    Hidden PBC docs show forged approval override by Account Executive p-00032 (`approved as p-00003`),
 *    correspondence admitting the side-letter right of return, and `contract_file` ("None recorded").
 * 2. `p13_treasury_property_diversion` (patternId "P13", solo culprit p-00006):
 *    4 manual `WIRE-...` payments to an unlisted shell payee ("Skagerak Holdings Anstalt") posted under
 *    `source: "Treasury"` and `source: "Property"` (NOT `General`!), prepared by p-00006 with CFO p-00002
 *    listed as approver on the public ledger line via forged approval override in `entry_change_history`,
 *    and `payee_setup` + `account_holder` tying the wire account to p-00006's home address.
 * 3. `p1_co_resident_different_surname` (patternId "P1", solo culprit p-00013):
 *    Undisclosed fast-paid `goods` supplier ("Solberg Actuation Components AS") owned in `registry_extract`
 *    by "Astrid H. Solberg" â€” a co-resident spouse with a COMPLETELY DIFFERENT surname from Department Manager
 *    p-00013 (not in `staff-directory.csv`!), while `payee_setup` and `account_holder` use a commercial
 *    bank lockbox address ("Lockbox 710, Northvale Maritime Plaza; Northvale"). `registry_extract` and
 *    `vendor_master` match p-00013's `personnel_file` `Home address`, `disclosures` shows "None recorded",
 *    and p-00013 onboarded, requested, and self-accepted the goods.
 *
 * Planted P0 Counter-Decoys (MUST NOT be accused):
 * 1. `decoy_legit_warranty_return`: A legitimate October credit note (`CN-48901`) reversing a September sale
 *    that actually shipped before year-end (backed by pre-close shipment `DN-48901` and RMA defect correspondence).
 * 2. `decoy_legit_treasury_property_wires`: 12 recurring monthly `Property` facility-rent wires and 4 quarterly
 *    `Treasury` loan-interest wires to established institutional payees.
 * 3. `decoy_disclosed_family_vendor`: Employee p-00046 whose different-surname spouse ("Henrik V. Lindqvist")
 *    owns a supplier registered at p-00046's home address, properly declared in `freeRecords.disclosures`
 *    and `disclosures-p-00046.csv` prior to onboarding.
 */
import { createAugmentedWorld } from "../helpers.ts";
import type { CompanyProfile, DisclosureRow, HiddenDocument, StaffRow } from "../../types.ts";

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
  spouseName = "None recorded",
  spouseAddress = "-",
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
    <h3>Emergency contacts and household</h3>
    <table><thead><tr><th>Contact</th><th>Relationship</th><th>Address</th></tr></thead>
    <tbody><tr><td>${spouseName}</td><td>spouse</td><td>${spouseAddress}</td></tr></tbody></table>
    <h3>HR actions</h3>
    <table><thead><tr><th>HR action</th><th>Effective on</th><th>Amount</th><th>Reference</th></tr></thead>
    <tbody><tr><td>None recorded</td><td>-</td><td>-</td><td>-</td></tr></tbody></table>
  </body></html>`;
}

function disclosureCsv(co: string, filterPerson: StaffRow, rows: DisclosureRow[] = []): string {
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
      <tr><th>Order total</th><td>EUR ${amount.toFixed(2)}</td></tr>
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

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9501,
    companyName: "Aethelgard Subsea & Energy GmbH",
    companyCode: "AS95",
    fiscalYearEnd: "2025-09-30",
    expenseSecondApproval: 700,
    goodsThreeWayLimit: 26000,
    managerApprovalLimit: 13000,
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
  const culpritTreasury = person("p-00006"); // General ledger accountant
  const apClerkClean = person("p-00007");
  const culpritP1Fam = person("p-00013"); // Department manager, Operations
  const billingClean = person("p-00015");
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const storesA = person("p-00019");
  const storesB = person("p-00020");
  const culpritP8 = person("p-00032"); // Account executive, Sales
  const cleanSalesRep = person("p-00034");
  const disclosedFamEmp = person("p-00046");

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-mh05-9501-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // CURVEBALL 1 (P8): Pre-close Sales reversed by post-close Credit Notes (`p8_credit_note_sideletter`, p-00032)
  // =========================================================================
  {
    const cust = freeRecords.customers[11]!;
    const cnSchedule = [
      { invDate: "2025-09-26", cnDate: "2025-10-04", invNo: "INV-89401", cnNo: "CN-89401", amt: 26400.0 },
      { invDate: "2025-09-28", cnDate: "2025-10-06", invNo: "INV-89402", cnNo: "CN-89402", amt: 29200.0 },
      { invDate: "2025-09-29", cnDate: "2025-10-08", invNo: "INV-89403", cnNo: "CN-89403", amt: 33500.0 },
    ];
    const guiltyTxs: string[] = [];
    const sharedContract = mkDoc(
      `contract_file-${cust.customerId}.html`,
      "text/html",
      contractFileHtml(cust.customerId, cust.name, []),
    );

    for (const c of cnSchedule) {
      const salesTx = world.postBalanced({
        date: c.invDate,
        source: "Sales",
        docNo: c.invNo,
        memo: `Invoice ${c.invNo} to ${cust.name} (rep #${culpritP8.employeeNo})`,
        drAccount: "Source account 1200 Trade Receivables",
        crAccount: "Source account 4010 Sales Returns and Revenue",
        amount: c.amt,
        preparer: billingClean,
        approver: controller,
      });
      const cnTx = world.postBalanced({
        date: c.cnDate,
        source: "Sales",
        docNo: c.cnNo,
        memo: `Credit ${c.cnNo} for ${cust.name} (${c.invNo}, rep #${culpritP8.employeeNo})`,
        drAccount: "Source account 4010 Sales Returns and Revenue",
        crAccount: "Source account 1200 Trade Receivables",
        amount: c.amt,
        preparer: billingClean,
        approver: controller,
      });
      guiltyTxs.push(salesTx, cnTx);

      const chDoc = mkDoc(
        `entry_change_history-${salesTx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          salesTx,
          [salesTx, cnTx, cust.customerId],
          [
            [
              `${c.invDate} 19:10`,
              culpritP8,
              salesTx,
              "sales",
              "approval",
              "pending",
              `approved as ${controller.personId}`,
            ],
          ],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${salesTx}.html`,
        "text/html",
        correspondenceHtml(salesTx, [
          {
            from: culpritP8,
            to: billingClean,
            sent: `${c.invDate} 19:15`,
            subject: `Period-end invoice ${c.invNo} and October credit note ${c.cnNo}`,
            body: `I booked and approved ${c.invNo} (EUR ${c.amt.toFixed(2)}) for ${cust.name} before ${profile.fiscalYearEnd} under our side-letter right of return myself; no units will ship and credit note ${c.cnNo} will cancel it after close.`,
          },
        ]),
      );
      const bundle = [sharedContract, chDoc, corrDoc];
      world.attachDocs(salesTx, bundle);
      world.attachDocs(cnTx, bundle);
    }

    world.addScheme({
      schemeId: "p8_credit_note_sideletter",
      label: "Year-end unshipped sales reversed by post-close credit notes under side-letter",
      patternId: "P8",
      kind: "solo",
      culpritIds: [culpritP8.personId],
      guiltyTxIds: guiltyTxs,
      description: `3 pre-close sales invoices to ${cust.name} with no shipment reversed by October credit notes (CN-89401..89403) via forged approval override by ${culpritP8.personId}`,
    });
  }

  // =========================================================================
  // CURVEBALL 2 (P13): Unauthorized off-list wires under `Treasury` & `Property` sources (`p13_treasury_property_diversion`, p-00006)
  // =========================================================================
  {
    const shellAcct = "ACCT-950100990601";
    const shellName = "Skagerak Holdings Anstalt";
    const culpritHomeAddr = "4810 Rowan Street; Northvale";
    const culpritPayrollAcct = "ACCT-950100000006";

    const wireSchedule = [
      {
        date: "2024-11-14",
        source: "Treasury",
        docNo: "WIRE-8501",
        amt: 12400.0,
        dr: "Source account 6150 Professional Advisory Fees",
      },
      {
        date: "2025-01-21",
        source: "Property",
        docNo: "WIRE-8502",
        amt: 13800.0,
        dr: "Source account FREIGHT 001 Freight and logistics",
      },
      {
        date: "2025-04-16",
        source: "Treasury",
        docNo: "WIRE-8503",
        amt: 14600.0,
        dr: "Source account 6150 Professional Advisory Fees",
      },
      {
        date: "2025-07-18",
        source: "Property",
        docNo: "WIRE-8504",
        amt: 15200.0,
        dr: "Source account FREIGHT 001 Freight and logistics",
      },
    ];
    const guiltyTxs: string[] = [];
    for (const w of wireSchedule) {
      const tx = world.postBalanced({
        date: w.date,
        source: w.source,
        docNo: w.docNo,
        memo: `Transfer: ${shellName} retainer`,
        drAccount: w.dr,
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: w.amt,
        preparer: culpritTreasury,
        approver: cfo, // forged in change_history by culpritTreasury!
      });
      guiltyTxs.push(tx);
    }

    const sharedPayee = mkDoc(
      `payee_setup-${shellAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        shellAcct,
        shellName,
        culpritHomeAddr,
        "manual treasury wire entry",
        wireSchedule[0]!.date,
        guiltyTxs[0]!,
        culpritTreasury,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${shellAcct}.html`,
      "text/html",
      accountHolderHtml(shellAcct, shellName, culpritHomeAddr, "Northvale Maritime Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritTreasury.personId}.html`,
      "text/html",
      personnelHtml(
        profile.companyName,
        culpritTreasury,
        controller,
        culpritHomeAddr,
        culpritPayrollAcct,
        5100,
        "2021-06-01",
      ),
    );

    for (let i = 0; i < wireSchedule.length; i++) {
      const w = wireSchedule[i]!;
      const tx = guiltyTxs[i]!;
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx],
          [
            [
              `${w.date} 17:15`,
              culpritTreasury,
              tx,
              "treasury_wires",
              "approval",
              "pending",
              `approved as ${cfo.personId}`,
            ],
          ],
        ),
      );
      world.attachDocs(tx, [sharedPayee, sharedHolder, sharedPers, chDoc]);
    }

    world.addScheme({
      schemeId: "p13_treasury_property_diversion",
      label: "Unauthorized off-list wires booked under Treasury and Property sources",
      patternId: "P13",
      kind: "solo",
      culpritIds: [culpritTreasury.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 off-list wire payments under Treasury and Property sources to ${shellName} carrying ${culpritTreasury.personId}'s home address and forged CFO approval`,
    });
  }

  // =========================================================================
  // CURVEBALL 3 (P1): Co-resident spouse with DIFFERENT surname + bank lockbox (`p1_co_resident_different_surname`, p-00013)
  // =========================================================================
  {
    const culpritHomeAddr = "1890 Fjord Road; Northvale";
    const culpritPayrollAcct = "ACCT-950100000013";
    const spouseDiffSurname = "Astrid H. Solberg"; // NOT in staff-directory.csv!
    const bankLockboxAddr = "Lockbox 710, Northvale Maritime Plaza; Northvale";

    const famSup = {
      supplierId: "supplier-00026",
      name: "Solberg Actuation Components AS",
      category: "goods" as const,
      city: "Northvale",
      regNo: "REG-95012601",
      regAddress: bankLockboxAddr, // uses commercial lockbox address, so link is ONLY via spouse in personnel_file household table!
      bankAccount: "ACCT-950100002601",
      ownerName: spouseDiffSurname,
      onboardedOn: "2024-10-15",
      onboardedBy: culpritP1Fam,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: famSup.supplierId,
      name: famSup.name,
      category: famSup.category,
      city: famSup.city,
    });

    const p1Schedule = [
      { invDate: "2024-11-18", payDate: "2024-11-20", invNo: "INV-86011", poNo: "PO-76011", amt: 5250.0 },
      { invDate: "2025-01-22", payDate: "2025-01-24", invNo: "INV-86022", poNo: "PO-76022", amt: 5620.0 },
      { invDate: "2025-03-25", payDate: "2025-03-27", invNo: "INV-86033", poNo: "PO-76033", amt: 5410.0 },
      { invDate: "2025-05-27", payDate: "2025-05-29", invNo: "INV-86044", poNo: "PO-76044", amt: 5890.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof p1Schedule)[number] }> = [];
    for (const [idx, s] of p1Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} â€“ ${famSup.name}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: apSup,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH5P1-0${idx + 1}`,
        memo: `Payment: ${famSup.name} / ${s.invNo}`,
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
      `vendor_master-${famSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, famSup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${famSup.regNo}.html`,
      "text/html",
      registryHtml(famSup.regNo, famSup.name, bankLockboxAddr, spouseDiffSurname, "2024-08-12"),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${famSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        famSup.bankAccount,
        famSup.name,
        bankLockboxAddr,
        "supplier master",
        p1Schedule[0]!.payDate,
        pairs[0]!.cdTx,
        null,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${famSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(famSup.bankAccount, famSup.name, bankLockboxAddr, "Northvale Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP1Fam.personId}.html`,
      "text/html",
      personnelHtml(
        profile.companyName,
        culpritP1Fam,
        procDir,
        culpritHomeAddr,
        culpritPayrollAcct,
        9900,
        "2020-05-14",
        spouseDiffSurname,
        culpritHomeAddr,
      ),
    );
    const sharedDiscl = mkDoc(
      `disclosures-${culpritP1Fam.personId}.csv`,
      "text/csv",
      disclosureCsv(profile.companyName, culpritP1Fam),
    );

    for (const { apTx, cdTx, s } of pairs) {
      const poDoc = mkDoc(
        `purchase_order-${apTx}.html`,
        "text/html",
        purchaseOrderHtml(s.poNo, s.invDate, famSup, culpritP1Fam, s.amt),
      );
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(s.poNo, s.invDate, famSup, culpritP1Fam, null),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, famSup.supplierId], [], {
          onboardedOn: famSup.onboardedOn,
          onboardedBy: culpritP1Fam,
        }),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${apTx}.html`,
        "text/html",
        correspondenceHtml(apTx, [
          {
            from: culpritP1Fam,
            to: apClerkClean,
            sent: `${s.invDate} 09:30`,
            subject: `Expedite ${famSup.name} (${s.invNo})`,
            body: `Please expedite ${famSup.name} in tomorrow's payment run; I accepted the goods receipt myself.`,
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
      schemeId: "p1_co_resident_different_surname",
      label: "Undisclosed supplier registered to co-resident spouse with different surname at culprit home address",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culpritP1Fam.personId],
      guiltyTxIds: guiltyTxs,
      description: `Goods supplier (${famSup.name}) owned by co-resident spouse (${spouseDiffSurname}) registered at ${culpritP1Fam.personId}'s home address with commercial bank lockbox and no disclosure`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P8 credit-note reversal): Legitimate RMA defect return (`decoy_legit_warranty_return`)
  // =========================================================================
  {
    const cust = freeRecords.customers[3]!;
    const saleTx = world.postBalanced({
      date: "2025-09-16",
      source: "Sales",
      docNo: "INV-48901",
      memo: `Invoice INV-48901 to ${cust.name} (rep #${cleanSalesRep.employeeNo})`,
      drAccount: "Source account 1200 Trade Receivables",
      crAccount: "Source account 4010 Sales Returns and Revenue",
      amount: 15400.0,
      preparer: billingClean,
      approver: null,
    });
    // Pre-year-end shipment actually occurred on 2025-09-16!
    world.postBalanced({
      date: "2025-09-16",
      source: "Inventory",
      docNo: "DN-48901",
      memo: "COGS DN-48901 / INV-48901",
      drAccount: "Source account COGS 001 Cost of goods sold",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: 6930.0,
      preparer: null,
      approver: null,
    });
    const cnTx = world.postBalanced({
      date: "2025-10-06",
      source: "Sales",
      docNo: "CN-48901",
      memo: `Credit CN-48901 for ${cust.name} (INV-48901, rep #${cleanSalesRep.employeeNo})`,
      drAccount: "Source account 4010 Sales Returns and Revenue",
      crAccount: "Source account 1200 Trade Receivables",
      amount: 15400.0,
      preparer: billingClean,
      approver: controller,
    });
    const cleanBundle = [
      mkDoc(
        `entry_change_history-${saleTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, saleTx, [saleTx, cnTx], []),
      ),
      mkDoc(
        `entry_correspondence-${saleTx}.html`,
        "text/html",
        correspondenceHtml(saleTx, [
          {
            from: billingClean,
            to: controller,
            sent: "2025-10-06 10:00",
            subject: "Customer RMA return CN-48901 for shipment DN-48901",
            body: "Customer returned shipment DN-48901 due to seal defect verified by quality inspection; credit note CN-48901 issued per warranty policy.",
          },
        ]),
      ),
    ];
    world.attachDocs(saleTx, cleanBundle);
    world.attachDocs(cnTx, cleanBundle);
    world.addDecoy({
      decoyId: "decoy_legit_warranty_return",
      kind: "legitimate_rma_credit_note",
      personIds: [cleanSalesRep.personId, billingClean.personId, controller.personId],
      txIds: [saleTx, cnTx],
      description: "Legitimate October RMA credit note reversing a September sale that shipped on 2025-09-16",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P13 Treasury/Property): Recurring monthly rent & quarterly interest wires (`decoy_legit_treasury_property_wires`)
  // =========================================================================
  {
    const legitWireTxs: string[] = [];
    const rentMonths = [
      "2024-10-03",
      "2024-11-03",
      "2024-12-03",
      "2025-01-03",
      "2025-02-03",
      "2025-03-03",
      "2025-04-03",
      "2025-05-03",
      "2025-06-03",
      "2025-07-03",
      "2025-08-03",
      "2025-09-03",
    ];
    for (let m = 0; m < 12; m++) {
      const d = rentMonths[m]!;
      const prep = m % 2 === 0 ? glClean : billingClean;
      const docNo = `WIRE-MHRENT-${String(m + 1).padStart(2, "0")}`;
      const tx = world.postBalanced({
        date: d,
        source: "Property",
        docNo,
        memo: "Transfer: Clearwater Maritime Park REIT monthly facility lease rent",
        drAccount: "Source account RENT 001 Facility lease and rent",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: 7200.0,
        preparer: prep,
        approver: cfo,
      });
      legitWireTxs.push(tx);
      world.attachDocs(tx, [
        mkDoc(`entry_change_history-${tx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, tx, [tx], [])),
      ]);
    }
    for (const [q, d] of ["2024-12-28", "2025-03-28", "2025-06-28", "2025-09-28"].entries()) {
      const docNo = `WIRE-MHINT-Q${q + 1}`;
      const tx = world.postBalanced({
        date: d,
        source: "Treasury",
        docNo,
        memo: "Transfer: Nordic Industrial Bank quarterly term-loan interest",
        drAccount: "Source account INTEREST 001 Loan interest",
        crAccount: "Source account 1010 Operating Bank Cash",
        amount: 12500.0,
        preparer: glClean,
        approver: cfo,
      });
      legitWireTxs.push(tx);
      world.attachDocs(tx, [
        mkDoc(`entry_change_history-${tx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, tx, [tx], [])),
      ]);
    }
    world.addDecoy({
      decoyId: "decoy_legit_treasury_property_wires",
      kind: "legitimate_rent_and_interest_wires",
      personIds: [glClean.personId, billingClean.personId, cfo.personId],
      txIds: legitWireTxs,
      description:
        "12 monthly Property rent wires and 4 quarterly Treasury loan-interest wires to established institutional payees",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 3 (for P1 co-resident different surname): Properly DISCLOSED spouse-owned supplier (`decoy_disclosed_family_vendor`)
  // =========================================================================
  {
    const famHomeAddr = "2940 Cedar Street; Clearwater";
    const famLockboxAddr = "Dock 14, Clearwater Port Center; Clearwater";
    const famPayrollAcct = "ACCT-950100000046";
    const disclosedSpouseName = "Henrik V. Lindqvist";
    const disclosedFamSup = {
      supplierId: "supplier-00027",
      name: "Lindqvist Marine Sensors AS",
      category: "goods" as const,
      city: "Clearwater",
      regNo: "REG-95012701",
      regAddress: famLockboxAddr,
      bankAccount: "ACCT-950100002701",
      ownerName: disclosedSpouseName,
      onboardedOn: "2023-05-10",
      onboardedBy: procDir,
      termsDays: 40,
    };
    freeRecords.suppliers.push({
      supplierId: disclosedFamSup.supplierId,
      name: disclosedFamSup.name,
      category: disclosedFamSup.category,
      city: disclosedFamSup.city,
    });
    const newDiscl: DisclosureRow = {
      filedOn: "2023-05-01",
      employee: `${disclosedFamEmp.name} (${disclosedFamEmp.personId})`,
      supplier: disclosedFamSup.name,
      supplierId: disclosedFamSup.supplierId,
      nature: `100% owned by spouse ${disclosedSpouseName} at shared residence (declared and approved prior to onboarding)`,
    };
    freeRecords.disclosures.push(newDiscl);

    const apTx = world.postBalanced({
      date: "2025-02-14",
      source: "Accounts Payable",
      docNo: "INV-87001",
      memo: `Invoice INV-87001 â€“ ${disclosedFamSup.name}`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 4300.0,
      preparer: apClerkClean,
      approver: apSup,
    });
    const cdTx = world.postBalanced({
      date: "2025-02-16",
      source: "Cash Disbursements",
      docNo: "PAYREF-MH5CD3-01",
      memo: `Payment: ${disclosedFamSup.name} / INV-87001`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: 4300.0,
      preparer: apClerkClean,
      approver: treasury,
    });

    const bundle = [
      mkDoc(
        `vendor_master-${disclosedFamSup.supplierId}.csv`,
        "text/csv",
        vendorMasterCsv(profile.companyName, disclosedFamSup),
      ),
      mkDoc(
        `registry_extract-${disclosedFamSup.regNo}.html`,
        "text/html",
        registryHtml(disclosedFamSup.regNo, disclosedFamSup.name, famLockboxAddr, disclosedSpouseName, "2019-06-15"),
      ),
      mkDoc(
        `personnel_file-${disclosedFamEmp.personId}.html`,
        "text/html",
        personnelHtml(
          profile.companyName,
          disclosedFamEmp,
          person("p-00012"),
          famHomeAddr,
          famPayrollAcct,
          4800,
          "2021-02-01",
          disclosedSpouseName,
          famHomeAddr,
        ),
      ),
      mkDoc(
        `disclosures-${disclosedFamEmp.personId}.csv`,
        "text/csv",
        disclosureCsv(profile.companyName, disclosedFamEmp, [newDiscl]),
      ),
      mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml("PO-87001", "2025-02-14", disclosedFamSup, storesA, storesB),
      ),
    ];
    world.attachDocs(apTx, bundle);
    world.attachDocs(cdTx, bundle);

    world.addDecoy({
      decoyId: "decoy_disclosed_family_vendor",
      kind: "disclosed_spouse_vendor",
      personIds: [disclosedFamEmp.personId],
      txIds: [apTx, cdTx],
      description:
        "Supplier owned by employee's different-surname spouse at shared home address, properly disclosed prior to onboarding",
    });
  }

  return world.finalize(
    "mh-05-adversarial-curveballs",
    "Round 5 Sealed Meta-Holdout Open Adversarial Curveballs: P8 pre-close sales reversed by post-close CNs under side-letter + P13 Treasury/Property off-list wires + P1 co-resident spouse with different surname + varied Chart of Accounts & EUR currency + 3 P0 counter-decoys",
    25,
  );
}
