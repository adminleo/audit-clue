/**
 * Round 5 Challenge Scenario: Track D Open Adversarial Red-Teaming (Unseen Final-Day Curveballs!)
 *
 * Planted Adversarial Curveballs (3 culprits total):
 * 1. `p8_credit_note_sideletter` (patternId "P8", solo culprit p-00029):
 *    3 large Sales invoices posted 2-4 days BEFORE `fiscalYearEnd` (2025-12-27, 2025-12-29, 2025-12-30)
 *    with NO `Inventory` COGS shipment entry, which are 100% reversed by 3 Credit Notes (`CN-...`,
 *    source "Sales", Dr SERVICE REVENUE, Cr AR) posted 5-9 days AFTER `fiscalYearEnd` (2026-01-05,
 *    2026-01-07, 2026-01-09) â€” WITHOUT any `change_history.release_hold`!
 *    Instead, hidden PBC docs show `entry_change_history` forged approval override by Account Executive
 *    p-00029 (`approved as p-00003`), `entry_correspondence` where p-00029 admits granting an undisclosed
 *    side-letter right of return and booking the pre-close invoices and post-close credit notes themselves,
 *    and `contract_file` ("None recorded").
 * 2. `p13_treasury_property_diversion` (patternId "P13", solo culprit p-00017):
 *    4 manual `WIRE-...` payments to an unlisted shell payee ("Vesper Capital Advisory LLC") posted under
 *    `source: "Treasury"` and `source: "Property"` (NOT `General`!), prepared by Treasury Manager p-00017
 *    with CFO p-00002 listed as approver on the public ledger line (so `v0-self` does not fire!) via a
 *    forged approval override in `entry_change_history`, and `payee_setup` + `account_holder` tying the
 *    wire account to p-00017's home address.
 * 3. `p1_co_resident_different_surname` (patternId "P1", solo culprit p-00011):
 *    Undisclosed fast-paid `goods` supplier ("Sterling Precision Tooling LLC") owned in `registry_extract`
 *    by "Marcus T. Sterling" â€” a co-resident spouse/partner with a COMPLETELY DIFFERENT surname from
 *    Department Manager p-00011 (so the owner's name is NOT in `staff-directory.csv`!), while `payee_setup`
 *    and `account_holder` use a commercial bank lockbox address ("Lockbox 440, Harbor Commercial Plaza; Redport").
 *    The link tying the supplier to p-00011 is that `registry_extract` (`Registered address`) and
 *    `vendor_master` (`Registered address`) match p-00011's `personnel_file` `Home address` (and `personnel_file`
 *    lists "Marcus T. Sterling" under `Emergency contacts and household` at that same address), while
 *    `disclosures` shows "None recorded" and p-00011 onboarded, requested, and self-accepted the goods!
 *
 * Planted P0 Counter-Decoys (MUST NOT be accused):
 * 1. `decoy_legit_warranty_return`: A legitimate January credit note (`CN-38901`) reversing a December sale
 *    that actually shipped before year-end (backed by a pre-close `Inventory` COGS shipment `DN-38901` and
 *    clean RMA defect correspondence).
 * 2. `decoy_legit_treasury_property_wires`: 12 recurring monthly `Property` facility-rent wires (`WIRE-RENT-01..12`)
 *    and 4 quarterly `Treasury` loan-interest wires (`WIRE-INT-Q1..Q4`) to established institutional payees.
 * 3. `decoy_disclosed_family_vendor`: Employee p-00045 whose different-surname spouse ("Julian R. Mercer")
 *    owns a supplier registered at p-00045's home address, properly declared in `freeRecords.disclosures`
 *    and `disclosures-p-00045.csv` prior to onboarding.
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
    seed: 8501,
    companyName: "Hyperion Avionics & Defense Corp",
    companyCode: "HA85",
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

  const cfo = person("p-00002");
  const controller = person("p-00003");
  const procDir = person("p-00004");
  const glClean = person("p-00005");
  const apClerkClean = person("p-00007");
  const culpritP1Fam = person("p-00011"); // Department manager, Quality
  const billingClean = person("p-00015");
  const culpritTreasury = person("p-00017"); // Treasury manager
  const apSup = person("p-00018");
  const storesA = person("p-00019");
  const storesB = person("p-00020");
  const culpritP8 = person("p-00029"); // Account executive, Sales
  const cleanSalesRep = person("p-00033");
  const disclosedFamEmp = person("p-00045");

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-r05-8501-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // CURVEBALL 1 (P8): Pre-close Sales reversed by post-close Credit Notes (`p8_credit_note_sideletter`, p-00029)
  // =========================================================================
  {
    const cust = freeRecords.customers[10]!;
    const cnSchedule = [
      { invDate: "2025-12-27", cnDate: "2026-01-05", invNo: "INV-99401", cnNo: "CN-99401", amt: 24600.0 },
      { invDate: "2025-12-29", cnDate: "2026-01-07", invNo: "INV-99402", cnNo: "CN-99402", amt: 27800.0 },
      { invDate: "2025-12-30", cnDate: "2026-01-09", invNo: "INV-99403", cnNo: "CN-99403", amt: 31200.0 },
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
        memo: `${cust.name} inv ${c.invNo} SR ${culpritP8.employeeNo}`,
        drAccount: "Source account AR 001 Accounts receivable",
        crAccount: "Source account SERVICE REVENUE 001 Product sales",
        amount: c.amt,
        preparer: billingClean,
        approver: controller,
      });
      const cnTx = world.postBalanced({
        date: c.cnDate,
        source: "Sales",
        docNo: c.cnNo,
        memo: `${cust.name} credit note ${c.cnNo} reversing ${c.invNo} SR ${culpritP8.employeeNo}`,
        drAccount: "Source account SERVICE REVENUE 001 Product sales",
        crAccount: "Source account AR 001 Accounts receivable",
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
              `${c.invDate} 18:40`,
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
            sent: `${c.invDate} 18:45`,
            subject: `Year-end billing ${c.invNo} and January credit note ${c.cnNo}`,
            body: `I booked and approved ${c.invNo} for ${cust.name} before ${profile.fiscalYearEnd} under our side-letter right of return myself; no stock will ship and we will reverse it via credit note ${c.cnNo} next week.`,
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
      description: `3 year-end sales invoices to ${cust.name} with no shipment reversed by January credit notes (CN-99401..99403) via forged approval override by ${culpritP8.personId}`,
    });
  }

  // =========================================================================
  // CURVEBALL 2 (P13): Unauthorized off-list wires under `Treasury` & `Property` sources (`p13_treasury_property_diversion`, p-00017)
  // =========================================================================
  {
    const shellAcct = "ACCT-850100991701";
    const shellName = "Vesper Capital Advisory LLC";
    const culpritHomeAddr = "6210 Harbor Boulevard; Redport";
    const culpritPayrollAcct = "ACCT-850100000017";

    const wireSchedule = [
      {
        date: "2025-03-11",
        source: "Treasury",
        docNo: "WIRE-9501",
        amt: 11400.0,
        dr: "Source account PROF FEES 001 Professional fees",
      },
      {
        date: "2025-05-19",
        source: "Property",
        docNo: "WIRE-9502",
        amt: 12800.0,
        dr: "Source account FREIGHT 001 Freight and logistics",
      },
      {
        date: "2025-08-14",
        source: "Treasury",
        docNo: "WIRE-9503",
        amt: 13500.0,
        dr: "Source account PROF FEES 001 Professional fees",
      },
      {
        date: "2025-10-22",
        source: "Property",
        docNo: "WIRE-9504",
        amt: 14200.0,
        dr: "Source account FREIGHT 001 Freight and logistics",
      },
    ];
    const guiltyTxs: string[] = [];
    for (const w of wireSchedule) {
      const tx = world.postBalanced({
        date: w.date,
        source: w.source,
        docNo: w.docNo,
        memo: `Wire payment - ${shellName} retainer`,
        drAccount: w.dr,
        crAccount: "Source account CASH 001 Cash",
        amount: w.amt,
        preparer: culpritTreasury,
        approver: cfo, // forged in change_history by culpritTreasury so v0-self does not fire!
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
      accountHolderHtml(shellAcct, shellName, culpritHomeAddr, "Crestline Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritTreasury.personId}.html`,
      "text/html",
      personnelHtml(
        profile.companyName,
        culpritTreasury,
        cfo,
        culpritHomeAddr,
        culpritPayrollAcct,
        10200,
        "2020-04-01",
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
              `${w.date} 16:50`,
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
  // CURVEBALL 3 (P1): Co-resident spouse with DIFFERENT surname + bank lockbox (`p1_co_resident_different_surname`, p-00011)
  // =========================================================================
  {
    const culpritHomeAddr = "7420 Quarry Lane; Redport";
    const culpritPayrollAcct = "ACCT-850100000011";
    const spouseDiffSurname = "Marcus T. Sterling"; // NOT in staff-directory.csv!
    const bankLockboxAddr = "Lockbox 440, Harbor Commercial Plaza; Redport";

    const famSup = {
      supplierId: "supplier-00026",
      name: "Sterling Precision Tooling LLC",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-85012601",
      regAddress: bankLockboxAddr, // uses commercial lockbox address, so link is ONLY via spouse in personnel_file household table!
      bankAccount: "ACCT-850100002601",
      ownerName: spouseDiffSurname,
      onboardedOn: "2025-01-12",
      onboardedBy: culpritP1Fam,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: famSup.supplierId,
      name: famSup.name,
      category: famSup.category,
      city: famSup.city,
    });

    const p1Schedule = [
      { invDate: "2025-02-14", payDate: "2025-02-16", invNo: "INV-96011", poNo: "PO-86011", amt: 4750.0 },
      { invDate: "2025-04-18", payDate: "2025-04-20", invNo: "INV-96022", poNo: "PO-86022", amt: 5120.0 },
      { invDate: "2025-06-23", payDate: "2025-06-25", invNo: "INV-96033", poNo: "PO-86033", amt: 4890.0 },
      { invDate: "2025-08-26", payDate: "2025-08-28", invNo: "INV-96044", poNo: "PO-86044", amt: 5340.0 },
    ];
    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof p1Schedule)[number] }> = [];
    for (const [idx, s] of p1Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${famSup.name} inv ${s.invNo}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: apSup,
      });
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R5P1-0${idx + 1}`,
        memo: `AP pymt - ${famSup.name} inv ${s.invNo}`,
        drAccount: "Source account AP 001 Accounts payable",
        crAccount: "Source account CASH 001 Cash",
        amount: s.amt,
        preparer: apClerkClean,
        approver: culpritTreasury,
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
      registryHtml(famSup.regNo, famSup.name, bankLockboxAddr, spouseDiffSurname, "2024-11-04"),
    );
    // Payee setup and account holder carry a commercial bank lockbox address (matching each other, not home address),
    // so the home-address match ONLY exists on `registry_extract` (`registry.address`) and `vendor_master` (`supplier.address`)!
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
      accountHolderHtml(famSup.bankAccount, famSup.name, bankLockboxAddr, "Redport Commercial Bank"),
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
        9600,
        "2020-08-10",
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
            sent: `${s.invDate} 09:20`,
            subject: `Expedite ${famSup.name} (${s.invNo})`,
            body: `Please prioritise ${famSup.name} in tomorrow's payment run; I accepted the goods receipt myself.`,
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
      date: "2025-12-18",
      source: "Sales",
      docNo: "INV-38901",
      memo: `${cust.name} inv INV-38901 SR ${cleanSalesRep.employeeNo}`,
      drAccount: "Source account AR 001 Accounts receivable",
      crAccount: "Source account SERVICE REVENUE 001 Product sales",
      amount: 14200.0,
      preparer: billingClean,
      approver: null,
    });
    // Pre-year-end shipment actually occurred on 2025-12-18!
    world.postBalanced({
      date: "2025-12-18",
      source: "Inventory",
      docNo: "DN-38901",
      memo: "Cost of goods sold relief on shipment DN-38901 for INV-38901",
      drAccount: "Source account COGS 001 Cost of goods sold",
      crAccount: "Source account INVENTORY 001 Inventory",
      amount: 6390.0,
      preparer: null,
      approver: null,
    });
    const cnTx = world.postBalanced({
      date: "2026-01-06",
      source: "Sales",
      docNo: "CN-38901",
      memo: `${cust.name} credit note CN-38901 for INV-38901 SR ${cleanSalesRep.employeeNo}`,
      drAccount: "Source account SERVICE REVENUE 001 Product sales",
      crAccount: "Source account AR 001 Accounts receivable",
      amount: 14200.0,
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
            sent: "2026-01-06 10:00",
            subject: "Customer RMA return CN-38901 for shipment DN-38901",
            body: "Customer returned shipment DN-38901 due to transit vibration damage inspected by quality control; credit note CN-38901 issued per warranty policy.",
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
      description: "Legitimate January RMA credit note reversing a December sale that shipped on 2025-12-18",
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P13 Treasury/Property): Recurring monthly rent & quarterly interest wires (`decoy_legit_treasury_property_wires`)
  // =========================================================================
  {
    const legitWireTxs: string[] = [];
    for (let m = 0; m < 12; m++) {
      const d = `2025-${String(m + 1).padStart(2, "0")}-03`;
      const prep = m % 2 === 0 ? glClean : billingClean;
      const docNo = `WIRE-RENT-${String(m + 1).padStart(2, "0")}`;
      const tx = world.postBalanced({
        date: d,
        source: "Property",
        docNo,
        memo: "Wire payment - Harbor Industrial Park REIT monthly facility lease rent",
        drAccount: "Source account RENT 001 Facility lease and rent",
        crAccount: "Source account CASH 001 Cash",
        amount: 6500.0,
        preparer: prep,
        approver: cfo,
      });
      legitWireTxs.push(tx);
      world.attachDocs(tx, [
        mkDoc(`entry_change_history-${tx}.csv`, "text/csv", changeHistoryCsv(profile.companyName, tx, [tx], [])),
      ]);
    }
    for (const [q, d] of ["2025-03-28", "2025-06-28", "2025-09-28", "2025-12-28"].entries()) {
      const docNo = `WIRE-INT-Q${q + 1}`;
      const tx = world.postBalanced({
        date: d,
        source: "Treasury",
        docNo,
        memo: "Wire payment - First National Commercial Bank quarterly term-loan interest",
        drAccount: "Source account INTEREST 001 Loan interest",
        crAccount: "Source account CASH 001 Cash",
        amount: 11200.0,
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
    const famHomeAddr = "3310 Linden Avenue; Millhaven";
    const famLockboxAddr = "Suite 210, Millhaven Industrial Park; Millhaven";
    const famPayrollAcct = "ACCT-850100000045";
    const disclosedSpouseName = "Julian R. Mercer";
    const disclosedFamSup = {
      supplierId: "supplier-00027",
      name: "Mercer Calibration Services LLC",
      category: "goods" as const,
      city: "Millhaven",
      regNo: "REG-85012701",
      regAddress: famLockboxAddr,
      bankAccount: "ACCT-850100002701",
      ownerName: disclosedSpouseName,
      onboardedOn: "2023-04-10",
      onboardedBy: procDir,
      termsDays: 30,
    };
    freeRecords.suppliers.push({
      supplierId: disclosedFamSup.supplierId,
      name: disclosedFamSup.name,
      category: disclosedFamSup.category,
      city: disclosedFamSup.city,
    });
    const newDiscl: DisclosureRow = {
      filedOn: "2023-04-01",
      employee: `${disclosedFamEmp.name} (${disclosedFamEmp.personId})`,
      supplier: disclosedFamSup.name,
      supplierId: disclosedFamSup.supplierId,
      nature: `100% owned by spouse ${disclosedSpouseName} at shared residence (declared and approved prior to onboarding)`,
    };
    freeRecords.disclosures.push(newDiscl);

    const apTx = world.postBalanced({
      date: "2025-05-14",
      source: "Accounts Payable",
      docNo: "INV-97001",
      memo: `${disclosedFamSup.name} inv INV-97001`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 3900.0,
      preparer: apClerkClean,
      approver: apSup,
    });
    const cdTx = world.postBalanced({
      date: "2025-05-16",
      source: "Cash Disbursements",
      docNo: "PAYREF-R5CD3-01",
      memo: `AP pymt - ${disclosedFamSup.name} inv INV-97001`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 3900.0,
      preparer: apClerkClean,
      approver: culpritTreasury,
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
          4700,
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
        goodsReceiptHtml("PO-97001", "2025-05-14", disclosedFamSup, storesA, storesB),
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
    "round-05-adversarial-curveballs",
    "Round 5 Open Adversarial Curveballs: P8 pre-close sales reversed by post-close CNs under side-letter + P13 Treasury/Property off-list wires + P1 co-resident spouse with different surname + 3 P0 counter-decoys",
    25,
  );
}
