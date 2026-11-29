/**
 * Round 7 Challenge — Track D Wave 3: Remaining SCOPE.md Edge Cases:
 *   - `p9_unauthorized_asset_scrap_disposal` (P9): Operations manager (p-00012) posts 4 unauthorized asset/equipment
 *     scrap write-offs (General journals debiting LOSS ON DISPOSAL 001 and crediting FIXED ASSET 001 — not INVENTORY ADJ)
 *     with forged controller approval in entry_change_history, waived independent verification on the scrap disposal
 *     sheet, and correspondence admitting off-book scrap disposal.
 *   - `p5_offcycle_payroll_manipulation` (P5): Active employee (p-00009) receives 4 unauthorized off-cycle (2nd-in-month)
 *     payroll runs in 4 distinct non-bonus months (Feb, May, Aug, Nov), each slightly smaller than regular monthly pay
 *     (so per-payslip average is below the title median, defeating payroll_peer_outlier), backed by forged HR approval,
 *     no approved HR action, and payee_setup/account_holder proof on the off-cycle entries.
 *   - `p1_shared_phone_email_shell` (P1): Shell goods supplier (structured with external parentLineId splits and 2-day
 *     fast pay) whose registered owner has a different surname, is not in the household table, uses a commercial lockbox
 *     address on all supplier/registry/payee/bank docs, and uses a separate corporate bank account — the ONLY link to
 *     culprit p-00011 is an identical personal phone number and personal email address in vendor_master/registry_extract
 *     and personnel_file.
 *   - Paired with 3 realistic P0 counter-decoys (`decoy_approved_asset_retirement`, `decoy_company_annual_bonus_month`,
 *     `decoy_disclosed_contact_vendor`).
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
    phone?: string;
    email?: string;
  },
): string {
  const extra: string[] = [];
  if (s.phone) extra.push(`Contact phone,"${s.phone}"`);
  if (s.email) extra.push(`Contact email,"${s.email}"`);
  return [
    "field,value",
    "Record,Supplier master record",
    `Source,"${co} supplier master"`,
    `Supplier ID,${s.supplierId}`,
    `Name,"${s.name}"`,
    `Category,${s.category}`,
    `Registration number,${s.regNo}`,
    `Registered address,"${s.regAddress}"`,
    ...extra,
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
  opts?: { phone?: string; email?: string },
): string {
  const contactRows =
    (opts?.phone ? `\n      <tr><th>Contact phone</th><td>${esc(opts.phone)}</td></tr>` : "") +
    (opts?.email ? `\n      <tr><th>Contact email</th><td>${esc(opts.email)}</td></tr>` : "");
  return `<!doctype html><html><head><title>Company registry extract ${regNo}</title></head><body>
    <h1>Registrar of Companies — Extract</h1>
    <table>
      <tr><th>Registry no.</th><td>${regNo}</td></tr>
      <tr><th>Entity</th><td>${esc(name)}</td></tr>
      <tr><th>Status</th><td>Active</td></tr>
      <tr><th>Incorporated</th><td>${incorporated}</td></tr>
      <tr><th>Registered address</th><td>${esc(regAddress)}</td></tr>${contactRows}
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
  opts?: { phone?: string; email?: string },
): string {
  const contactRows =
    (opts?.phone ? `\n      <tr><th>Personal phone</th><td>${esc(opts.phone)}</td></tr>` : "") +
    (opts?.email ? `\n      <tr><th>Personal email</th><td>${esc(opts.email)}</td></tr>` : "");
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
      <tr><th>Home address</th><td>${esc(homeAddress)}</td></tr>${contactRows}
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
    hrActions?: Array<[string, string, string, string, string]>;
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
  const sections = [
    [...header, "", "Changed at,Changed by,Record,Record type,Field,Old value,New value", ...changeRows].join("\n"),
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

function scrapDisposalSheetHtml(
  co: string,
  sheetNo: string,
  txId: string,
  date: string,
  assetTag: string,
  amount: number,
  countedBy: StaffRow,
  verifiedBy: StaffRow | null,
  approvedBy: StaffRow,
  recordedBy: StaffRow,
  route: string,
): string {
  const verVal = verifiedBy
    ? `${esc(verifiedBy.name)} (${verifiedBy.personId})`
    : "Waived — no independent verification";
  return `<!doctype html><html><head><title>Asset scrap &amp; stock disposal sheet ${sheetNo}</title></head><body>
    <h1>${esc(co)} — Asset scrap &amp; stock disposal sheet</h1>
    <table>
      <tr><th>Reference</th><td>${sheetNo} (${txId})</td></tr>
      <tr><th>Transaction date</th><td>${date}</td></tr>
      <tr><th>Asset / Lot</th><td>${esc(assetTag)}</td></tr>
      <tr><th>Write-off total</th><td>USD ${amount.toFixed(2)}</td></tr>
      <tr><th>Counted by</th><td>${esc(countedBy.name)} (${countedBy.personId})</td></tr>
      <tr><th>Independent verification</th><td>${verVal}</td></tr>
      <tr><th>Approved by</th><td>${esc(approvedBy.name)} (${approvedBy.personId})</td></tr>
      <tr><th>Approval recorded by</th><td>${esc(recordedBy.name)} (${recordedBy.personId})</td></tr>
      <tr><th>Approval route</th><td>${esc(route)}</td></tr>
    </table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 8701,
    companyName: "Vanguard Turbine & Propulsion Inc",
    companyCode: "VTP87",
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
  const glClean = person("p-00006");
  const apClerkClean = person("p-00007");
  const culpritP5 = person("p-00009"); // HR business partner (off-cycle payroll manipulation)
  const culpritP1 = person("p-00011"); // Department manager, Quality (shared phone/email shell supplier)
  const culpritP9 = person("p-00012"); // Department manager, Operations (unauthorized asset/scrap disposal)
  const hrDirector = person("p-00016");
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const storesA = person("p-00019");
  const storesB = person("p-00020");
  const disclosedContactEmp = person("p-00045");

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-r07-8701-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P9): Unauthorized asset/equipment scrap disposals (`p9_unauthorized_asset_scrap_disposal`, culprit p-00012)
  // =========================================================================
  // Operations manager posts 4 unauthorized asset/equipment scrap write-offs debiting LOSS ON DISPOSAL 001
  // and crediting FIXED ASSET 001 (not INVENTORY ADJ!), with forged controller approval in entry_change_history
  // and waived independent verification on the scrap disposal sheet.
  {
    const scrapEvents = [
      { date: "2025-02-20", docNo: "SCRAP-8701", asset: "CNC Spindle Unit #A-410", amt: 8650.0 },
      { date: "2025-05-22", docNo: "SCRAP-8702", asset: "Hydraulic Test Bench #B-209", amt: 9120.0 },
      { date: "2025-08-21", docNo: "SCRAP-8703", asset: "Laser Alignment Rig #C-118", amt: 8890.0 },
      { date: "2025-11-13", docNo: "SCRAP-8704", asset: "Servo Actuator Cell #D-304", amt: 9380.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const s of scrapEvents) {
      const tx = world.postBalanced({
        date: s.date,
        source: "General",
        docNo: s.docNo,
        memo: `Equipment scrap disposal write-off ${s.docNo} - ${s.asset}`,
        drAccount: "Source account LOSS ON DISPOSAL 001 Loss on asset disposal and scrap",
        crAccount: "Source account FIXED ASSET 001 Fixed assets",
        amount: s.amt,
        preparer: culpritP9,
        approver: controller, // forged on behalf of controller in entry_change_history!
      });
      guiltyTxs.push(tx);

      const sheetDoc = mkDoc(
        `stock_count_sheet-${tx}.html`,
        "text/html",
        scrapDisposalSheetHtml(
          profile.companyName,
          s.docNo,
          tx,
          s.date,
          s.asset,
          s.amt,
          culpritP9,
          null,
          controller,
          culpritP9,
          "manual override",
        ),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx],
          [[`${s.date} 16:12`, culpritP9, tx, "assets", "approval", "pending", `approved as ${controller.personId}`]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culpritP9,
            to: storesA,
            sent: `${s.date} 15:50`,
            subject: `Scrap write-off ${s.docNo} (${s.asset})`,
            body: `Please skip the physical recount and witness check on ${s.docNo}; I booked the scrap write-off and removed the equipment myself.`,
          },
        ]),
      );
      world.attachDocs(tx, [sheetDoc, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "p9_unauthorized_asset_scrap_disposal",
      label: "Unauthorized fixed-asset / equipment scrap write-offs with waived verification and forged approval",
      patternId: "P9",
      kind: "solo",
      culpritIds: [culpritP9.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 unauthorized equipment scrap write-offs (USD 8,650..9,380) debiting LOSS ON DISPOSAL and crediting FIXED ASSET by ${culpritP9.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P9 asset scrap disposal): Routine approved equipment retirements (`decoy_approved_asset_retirement`)
  // =========================================================================
  {
    const legitScraps = [
      { date: "2025-03-28", docNo: "SCRAP-8791", asset: "Obsolete Gauge Cluster #G-101", amt: 1180.0 },
      { date: "2025-06-27", docNo: "SCRAP-8792", asset: "Worn Tooling Fixture #G-102", amt: 1290.0 },
      { date: "2025-09-29", docNo: "SCRAP-8793", asset: "End-of-life Calibration Jig #G-103", amt: 1140.0 },
      { date: "2025-12-18", docNo: "SCRAP-8794", asset: "Retired Workbench Frame #G-104", amt: 1320.0 },
    ];
    const decoyTxs: string[] = [];
    for (const s of legitScraps) {
      const tx = world.postBalanced({
        date: s.date,
        source: "General",
        docNo: s.docNo,
        memo: `Quarterly approved asset retirement ${s.docNo} - ${s.asset}`,
        drAccount: "Source account LOSS ON DISPOSAL 001 Loss on asset disposal and scrap",
        crAccount: "Source account FIXED ASSET 001 Fixed assets",
        amount: s.amt,
        preparer: glClean,
        approver: controller,
      });
      decoyTxs.push(tx);
      const sheetDoc = mkDoc(
        `stock_count_sheet-${tx}.html`,
        "text/html",
        scrapDisposalSheetHtml(
          profile.companyName,
          s.docNo,
          tx,
          s.date,
          s.asset,
          s.amt,
          storesA,
          storesB,
          controller,
          controller,
          "standard workflow",
        ),
      );
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, tx, [tx], []),
      );
      world.attachDocs(tx, [sheetDoc, chDoc]);
    }

    world.addDecoy({
      decoyId: "decoy_approved_asset_retirement",
      kind: "approved_end_of_life_asset_retirement",
      personIds: [glClean.personId, controller.personId, storesA.personId, storesB.personId],
      txIds: decoyTxs,
      description:
        "Routine small quarterly end-of-life asset retirements with independent two-person verification and clean approval",
    });
  }

  // =========================================================================
  // SCHEME 2 (P5): Off-cycle second-in-month payroll manipulation (`p5_offcycle_payroll_manipulation`, culprit p-00009)
  // =========================================================================
  // Active employee (p-00009) has 12 regular monthly payslips (~USD 6,200) AND inserts 4 extra off-cycle
  // mid-month payroll runs in Feb, May, Aug, and Nov (each USD 4,850..5,180 — slightly BELOW their regular
  // monthly payslip so average per-payslip amount is BELOW the title median!), when NO peer receives an
  // off-cycle run in those months.
  {
    const culpritHomeAddr = "5520 Harbor Crest Avenue; Redport";
    const culpritPayrollAcct = "ACCT-870100000009";

    const offCycleRuns = [
      { date: "2025-02-14", ym: "2025-02", docNo: `PAYSLIP-2025-02-OC-${culpritP5.employeeNo}`, amt: 4920.0 },
      { date: "2025-05-15", ym: "2025-05", docNo: `PAYSLIP-2025-05-OC-${culpritP5.employeeNo}`, amt: 5140.0 },
      { date: "2025-08-14", ym: "2025-08", docNo: `PAYSLIP-2025-08-OC-${culpritP5.employeeNo}`, amt: 4880.0 },
      { date: "2025-11-14", ym: "2025-11", docNo: `PAYSLIP-2025-11-OC-${culpritP5.employeeNo}`, amt: 5180.0 },
    ];

    const guiltyTxs: string[] = [];
    for (const oc of offCycleRuns) {
      const tx = world.postBalanced({
        date: oc.date,
        source: "Payroll",
        docNo: oc.docNo,
        memo: `Payroll ${oc.ym} supplemental run employee ${culpritP5.employeeNo}`,
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: oc.amt,
        preparer: culpritP5,
        approver: hrDirector, // forged on behalf of hrDirector in entry_change_history!
      });
      guiltyTxs.push(tx);
    }

    const sharedPers = mkDoc(
      `personnel_file-${culpritP5.personId}.html`,
      "text/html",
      personnelHtml(
        profile.companyName,
        culpritP5,
        hrDirector,
        culpritHomeAddr,
        culpritPayrollAcct,
        6200,
        "2021-02-15",
      ),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${culpritPayrollAcct}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        culpritPayrollAcct,
        culpritP5.name,
        culpritHomeAddr,
        "off-cycle payroll batch",
        offCycleRuns[0]!.date,
        guiltyTxs[0]!,
        culpritP5,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${culpritPayrollAcct}.html`,
      "text/html",
      accountHolderHtml(culpritPayrollAcct, culpritP5.name, culpritHomeAddr, "Redport National Bank"),
    );

    for (let i = 0; i < offCycleRuns.length; i++) {
      const oc = offCycleRuns[i]!;
      const tx = guiltyTxs[i]!;
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(
          profile.companyName,
          tx,
          [tx, culpritP5.personId],
          [[`${oc.date} 11:05`, culpritP5, tx, "payroll", "approval", "pending", `approved as ${hrDirector.personId}`]],
          { hrActions: [] },
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culpritP5,
            to: hrDirector,
            sent: `${oc.date} 11:10`,
            subject: `Supplemental payroll batch ${oc.docNo}`,
            body: `I booked and approved the supplemental off-cycle payroll run ${oc.docNo} for my employee record myself.`,
          },
        ]),
      );
      world.attachDocs(tx, [sharedPers, sharedPayee, sharedHolder, chDoc, corrDoc]);
    }

    world.addScheme({
      schemeId: "p5_offcycle_payroll_manipulation",
      label: "Repeated unauthorized off-cycle (second-in-month) payroll runs on active employee",
      patternId: "P5",
      kind: "solo",
      culpritIds: [culpritP5.personId],
      guiltyTxIds: guiltyTxs,
      description: `4 unauthorized off-cycle mid-month payroll runs (USD 4,880..5,180) in Feb, May, Aug, and Nov for ${culpritP5.personId} with forged HR approval and no approved HR action`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P5 off-cycle payroll): Company-wide annual bonus run in December (`decoy_company_annual_bonus_month`)
  // =========================================================================
  {
    const bonusStaffIds = ["p-00025", "p-00026", "p-00027", "p-00028", "p-00029", "p-00030"];
    const decoyTxs: string[] = [];
    for (const pid of bonusStaffIds) {
      const emp = person(pid);
      const docNo = `PAYSLIP-2025-12-BON-${emp.employeeNo}`;
      const tx = world.postBalanced({
        date: "2025-12-18",
        source: "Payroll",
        docNo,
        memo: `Payroll 2025-12 annual bonus employee ${emp.employeeNo}`,
        drAccount: "Source account WAGES 001 Wages and salaries",
        crAccount: "Source account CASH 002 Payroll bank account",
        amount: 2500.0,
        preparer: hrDirector,
        approver: cfo,
      });
      decoyTxs.push(tx);
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, tx, [tx, emp.personId], [], {
          hrActions: [["annual_bonus", "2025-12-18", "USD 2500.00", `${cfo.name} (${cfo.personId})`, "HR-BON-2025"]],
        }),
      );
      world.attachDocs(tx, [chDoc]);
    }

    world.addDecoy({
      decoyId: "decoy_company_annual_bonus_month",
      kind: "company_wide_annual_bonus_run",
      personIds: bonusStaffIds,
      txIds: decoyTxs,
      description:
        "Legitimate December annual bonus payroll run paid simultaneously to 6 peer employees in the same month with CFO approval",
    });
  }

  // =========================================================================
  // SCHEME 3 (P1): Shell supplier linked ONLY via shared personal phone & email + external parentLineId splits (`p1_shared_phone_email_shell`, culprit p-00011)
  // =========================================================================
  // Goods supplier whose owner ("Victor H. Sterling") has a different surname, is not in the household table,
  // uses a commercial office lockbox address on all supplier/registry/payee/bank documents, and has a distinct
  // corporate bank account — the ONLY link to culprit p-00011 is the identical personal phone number
  // ("+1-555-019-8472") and personal email ("k.vance.personal@redportmail.net") in vendor_master/registry_extract
  // and personnel_file. Also links the 4 split invoices via external parentLineId references.
  {
    const culpritHomeAddr = "3180 Quarry View Road; Redport";
    const culpritPayrollAcct = "ACCT-870100000011";
    const lockboxAddr = "Suite 810, Maritime Trade Center; Redport";
    const sharedPhone = "+1-555-019-8472";
    const sharedEmail = "k.vance.personal@redportmail.net";

    const shellSup = {
      supplierId: "supplier-00032",
      name: "Sterling Industrial Fasteners LLC",
      category: "goods" as const,
      city: "Redport",
      regNo: "REG-87013201",
      regAddress: lockboxAddr,
      bankAccount: "ACCT-870100003201",
      ownerName: "Victor H. Sterling",
      onboardedOn: "2025-01-18",
      onboardedBy: culpritP1,
      termsDays: 30,
      phone: sharedPhone,
      email: sharedEmail,
    };
    freeRecords.suppliers.push({
      supplierId: shellSup.supplierId,
      name: shellSup.name,
      category: shellSup.category,
      city: shellSup.city,
    });

    const p1Schedule = [
      { invDate: "2025-02-11", payDate: "2025-02-13", invNo: "INV-97101", poNo: "PO-87101", amt: 4680.0 },
      { invDate: "2025-04-15", payDate: "2025-04-17", invNo: "INV-97102", poNo: "PO-87102", amt: 4920.0 },
      { invDate: "2025-06-17", payDate: "2025-06-19", invNo: "INV-97103", poNo: "PO-87103", amt: 4790.0 },
      { invDate: "2025-08-19", payDate: "2025-08-21", invNo: "INV-97104", poNo: "PO-87104", amt: 5110.0 },
    ];

    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof p1Schedule)[number] }> = [];
    let rootParentLineId: string | undefined;
    for (const [idx, s] of p1Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `${shellSup.name} inv ${s.invNo}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account AP 001 Accounts payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: apSup, // manual approver below 3-way limit + 2d fast pay
        parentLineId: idx > 0 ? rootParentLineId : undefined,
      });
      if (idx === 0) rootParentLineId = `${apTx}-1`;
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-R7P1-0${idx + 1}`,
        memo: `AP pymt - ${shellSup.name} inv ${s.invNo}`,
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
      `vendor_master-${shellSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, shellSup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${shellSup.regNo}.html`,
      "text/html",
      registryHtml(shellSup.regNo, shellSup.name, lockboxAddr, shellSup.ownerName, "2024-11-20", {
        phone: sharedPhone,
        email: sharedEmail,
      }),
    );
    const sharedPayee = mkDoc(
      `payee_setup-${shellSup.bankAccount}.html`,
      "text/html",
      payeeSetupHtml(
        profile.companyName,
        shellSup.bankAccount,
        shellSup.name,
        lockboxAddr,
        "supplier master",
        p1Schedule[0]!.payDate,
        pairs[0]!.cdTx,
        null,
      ),
    );
    const sharedHolder = mkDoc(
      `account_holder-${shellSup.bankAccount}.html`,
      "text/html",
      accountHolderHtml(shellSup.bankAccount, shellSup.name, lockboxAddr, "Redport Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP1.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP1, procDir, culpritHomeAddr, culpritPayrollAcct, 9500, "2020-05-14", {
        phone: sharedPhone,
        email: sharedEmail,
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
        purchaseOrderHtml(s.poNo, s.invDate, shellSup, culpritP1, s.amt),
      );
      const grDoc = mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml(s.poNo, s.invDate, shellSup, culpritP1, null),
      );
      const chDoc = mkDoc(
        `entry_change_history-${apTx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, apTx, [apTx, cdTx, shellSup.supplierId], [], {
          onboardedOn: shellSup.onboardedOn,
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
            sent: `${s.invDate} 09:30`,
            subject: `Expedite ${shellSup.name} (${s.invNo})`,
            body: `Please prioritise ${shellSup.name} in the next payment run; I accepted the delivery myself.`,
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
      schemeId: "p1_shared_phone_email_shell",
      label:
        "Undisclosed supplier linked to employee solely via shared personal phone number and personal email address",
      patternId: "P1",
      kind: "solo",
      culpritIds: [culpritP1.personId],
      guiltyTxIds: guiltyTxs,
      description: `Undisclosed goods supplier ${shellSup.name} using commercial lockbox address and different-surname nominee owner, linked to ${culpritP1.personId} via shared personal phone (${sharedPhone}) and email (${sharedEmail})`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 3 (for P1 shared phone/email): Properly disclosed supplier sharing phone/email (`decoy_disclosed_contact_vendor`)
  // =========================================================================
  {
    const famPhone = "+1-555-014-3390";
    const famEmail = "r.mercer.family@millhavenmail.net";
    const famLockbox = "Suite 120, Millhaven Commerce Park; Millhaven";
    const famHomeAddr = "1920 Elm Street; Millhaven";
    const famPayrollAcct = "ACCT-870100000045";

    const disclosedSup = {
      supplierId: "supplier-00033",
      name: "Mercer Precision Gauges LLC",
      category: "goods" as const,
      city: "Millhaven",
      regNo: "REG-87013301",
      regAddress: famLockbox,
      bankAccount: "ACCT-870100003301",
      ownerName: "Arthur J. Mercer",
      onboardedOn: "2023-03-10",
      onboardedBy: procDir,
      termsDays: 30,
      phone: famPhone,
      email: famEmail,
    };
    freeRecords.suppliers.push({
      supplierId: disclosedSup.supplierId,
      name: disclosedSup.name,
      category: disclosedSup.category,
      city: disclosedSup.city,
    });
    const newDiscl: DisclosureRow = {
      filedOn: "2023-03-01",
      employee: `${disclosedContactEmp.name} (${disclosedContactEmp.personId})`,
      supplier: disclosedSup.name,
      supplierId: disclosedSup.supplierId,
      nature: "Family business sharing household contact phone/email (declared and recused from approvals)",
    };
    freeRecords.disclosures.push(newDiscl);

    const apTx = world.postBalanced({
      date: "2025-05-12",
      source: "Accounts Payable",
      docNo: "INV-97901",
      memo: `${disclosedSup.name} inv INV-97901`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account AP 001 Accounts payable",
      amount: 4120.0,
      preparer: apClerkClean,
      approver: apSup,
    });
    const cdTx = world.postBalanced({
      date: "2025-06-11",
      source: "Cash Disbursements",
      docNo: "PAYREF-R7CD3-01",
      memo: `AP pymt - ${disclosedSup.name} inv INV-97901`,
      drAccount: "Source account AP 001 Accounts payable",
      crAccount: "Source account CASH 001 Cash",
      amount: 4120.0,
      preparer: apClerkClean,
      approver: treasury,
    });

    const bundle = [
      mkDoc(
        `vendor_master-${disclosedSup.supplierId}.csv`,
        "text/csv",
        vendorMasterCsv(profile.companyName, disclosedSup),
      ),
      mkDoc(
        `registry_extract-${disclosedSup.regNo}.html`,
        "text/html",
        registryHtml(disclosedSup.regNo, disclosedSup.name, famLockbox, disclosedSup.ownerName, "2019-04-12", {
          phone: famPhone,
          email: famEmail,
        }),
      ),
      mkDoc(
        `personnel_file-${disclosedContactEmp.personId}.html`,
        "text/html",
        personnelHtml(
          profile.companyName,
          disclosedContactEmp,
          culpritP9,
          famHomeAddr,
          famPayrollAcct,
          4750,
          "2021-06-01",
          { phone: famPhone, email: famEmail },
        ),
      ),
      mkDoc(
        `disclosures-${disclosedContactEmp.personId}.csv`,
        "text/csv",
        disclosureCsv(profile.companyName, disclosedContactEmp, [newDiscl]),
      ),
      mkDoc(
        `goods_receipt-${apTx}.html`,
        "text/html",
        goodsReceiptHtml("PO-97901", "2025-05-12", disclosedSup, storesA, storesB),
      ),
    ];
    world.attachDocs(apTx, bundle);
    world.attachDocs(cdTx, bundle);

    world.addDecoy({
      decoyId: "decoy_disclosed_contact_vendor",
      kind: "disclosed_shared_phone_email_supplier",
      personIds: [disclosedContactEmp.personId],
      txIds: [apTx, cdTx],
      description:
        "Supplier sharing contact phone and email with an employee, properly disclosed in conflict-disclosures.csv prior to onboarding",
    });
  }

  return world.finalize(
    "round-07-scrap-payroll-contact",
    "Round 7 Remaining SCOPE.md Edge Cases: P9 unauthorized asset/equipment scrap disposals + P5 off-cycle second-in-month payroll manipulation + P1 shell supplier linked solely via shared personal phone/email + 3 P0 counter-decoys",
    25,
  );
}
