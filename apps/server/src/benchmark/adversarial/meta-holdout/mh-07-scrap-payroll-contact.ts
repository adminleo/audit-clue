/**
 * Round 7 Sealed Meta-Holdout — Track D Wave 3: Remaining SCOPE.md Edge Cases:
 *   - Independent company (`Fjordline Cryogenics & Robotics AS`, seed 9701, fiscalYearEnd `2026-03-31`, `memoStyle: "alt"`).
 *   - Tests varied Chart of Accounts naming (`6820 Scrap and Asset Disposal Loss`, `1520 Plant Machinery and Equipment`,
 *     `6110 Wages and Employee Salaries`, `1020 Payroll Bank Account`, `2000 Trade Accounts Payable`,
 *     `1010 Operating Bank Cash`), `EUR` currency strings, and contact label synonyms (`"Telephone"`, `"Email address"`,
 *     `"Mobile phone"`, `"Private email"`).
 *   - `p9_unauthorized_asset_scrap_disposal` (P9): Department manager (p-00014) posts 4 unauthorized asset/machinery
 *     scrap write-offs (debiting 6820 Scrap and Asset Disposal Loss and crediting 1520 Plant Machinery and Equipment —
 *     not INVENTORY ADJ) with forged controller approval in entry_change_history and waived independent verification.
 *   - `p5_offcycle_payroll_manipulation` (P5): Active employee (p-00016) receives 4 unauthorized off-cycle (2nd-in-month)
 *     payroll runs in 4 distinct non-bonus months (May, Aug, Nov, Jan), each slightly smaller than regular monthly pay
 *     (so per-payslip average is below the title median), backed by forged CFO approval and no approved HR action.
 *   - `p1_shared_phone_email_shell` (P1): Shell goods supplier (structured with external parentLineId splits and 2-day
 *     fast pay) whose registered owner has a different surname, is not in the household table, uses a commercial lockbox
 *     address on all supplier/registry/payee/bank docs, and uses a separate corporate bank account — the ONLY link to
 *     culprit p-00013 is an identical personal phone number and personal email address in vendor_master/registry_extract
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
  if (s.phone) extra.push(`Telephone,"${s.phone}"`);
  if (s.email) extra.push(`Email address,"${s.email}"`);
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
    (opts?.phone ? `\n      <tr><th>Telephone</th><td>${esc(opts.phone)}</td></tr>` : "") +
    (opts?.email ? `\n      <tr><th>Email address</th><td>${esc(opts.email)}</td></tr>` : "");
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
    (opts?.phone ? `\n      <tr><th>Mobile phone</th><td>${esc(opts.phone)}</td></tr>` : "") +
    (opts?.email ? `\n      <tr><th>Private email</th><td>${esc(opts.email)}</td></tr>` : "");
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
      <tr><th>Write-off total</th><td>EUR ${amount.toFixed(2)}</td></tr>
      <tr><th>Counted by</th><td>${esc(countedBy.name)} (${countedBy.personId})</td></tr>
      <tr><th>Independent verification</th><td>${verVal}</td></tr>
      <tr><th>Approved by</th><td>${esc(approvedBy.name)} (${approvedBy.personId})</td></tr>
      <tr><th>Approval recorded by</th><td>${esc(recordedBy.name)} (${recordedBy.personId})</td></tr>
      <tr><th>Approval route</th><td>${esc(route)}</td></tr>
    </table></body></html>`;
}

export function buildScenario() {
  const profile: CompanyProfile = {
    seed: 9701,
    companyName: "Fjordline Cryogenics & Robotics AS",
    companyCode: "FCR97",
    fiscalYearEnd: "2026-03-31",
    expenseSecondApproval: 650,
    goodsThreeWayLimit: 32000,
    managerApprovalLimit: 14000,
    paymentTermsDays: 40,
    memoStyle: "alt",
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
  const apClerkClean = person("p-00007");
  const culpritP1 = person("p-00013"); // Department manager, Procurement (shared phone/email shell supplier)
  const culpritP9 = person("p-00014"); // Department manager (unauthorized asset/scrap disposal)
  const culpritP5 = person("p-00016"); // HR director / payroll (off-cycle payroll manipulation)
  const treasury = person("p-00017");
  const apSup = person("p-00018");
  const storesA = person("p-00019");
  const storesB = person("p-00020");
  const disclosedContactEmp = person("p-00046");

  let docSeq = 1;
  const mkDoc = (filename: string, contentType: "text/html" | "text/csv", content: string): HiddenDocument => ({
    documentId: `doc-mh07-9701-${String(docSeq++).padStart(4, "0")}`,
    filename,
    contentType,
    content,
  });

  // =========================================================================
  // SCHEME 1 (P9): Unauthorized asset/equipment scrap disposals (`p9_unauthorized_asset_scrap_disposal`, culprit p-00014)
  // =========================================================================
  {
    const scrapEvents = [
      { date: "2025-05-19", docNo: "SCRAP-9701", asset: "Cryo Compressor Skid #K-210", amt: 11250.0 },
      { date: "2025-08-21", docNo: "SCRAP-9702", asset: "Robotic Welding Arm #R-408", amt: 11840.0 },
      { date: "2025-11-18", docNo: "SCRAP-9703", asset: "Vacuum Chamber Manifold #V-114", amt: 11520.0 },
      { date: "2026-02-12", docNo: "SCRAP-9704", asset: "Titanium Heat Exchanger #H-309", amt: 12190.0 },
    ];
    const guiltyTxs: string[] = [];
    for (const s of scrapEvents) {
      const tx = world.postBalanced({
        date: s.date,
        source: "General",
        docNo: s.docNo,
        memo: `Machinery scrap write-off ${s.docNo} – ${s.asset}`,
        drAccount: "Source account 6820 Scrap and Asset Disposal Loss",
        crAccount: "Source account 1520 Plant Machinery and Equipment",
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
          [[`${s.date} 16:15`, culpritP9, tx, "assets", "approval", "pending", `approved as ${controller.personId}`]],
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culpritP9,
            to: storesA,
            sent: `${s.date} 15:48`,
            subject: `Scrap disposal ${s.docNo} (${s.asset})`,
            body: `Please waive the second verification count on ${s.docNo}; I booked the machinery scrap write-off and cleared the bay myself.`,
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
      description: `4 unauthorized machinery scrap write-offs (EUR 11,250..12,190) debiting 6820 Scrap and Asset Disposal Loss and crediting 1520 Plant Machinery and Equipment by ${culpritP9.personId}`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 1 (for P9 asset scrap disposal): Routine approved equipment retirements (`decoy_approved_asset_retirement`)
  // =========================================================================
  {
    const legitScraps = [
      { date: "2025-06-26", docNo: "SCRAP-9791", asset: "Retired Pressure Sensor Rack #S-11", amt: 1420.0 },
      { date: "2025-09-25", docNo: "SCRAP-9792", asset: "Worn Valve Assembly #S-12", amt: 1580.0 },
      { date: "2025-12-22", docNo: "SCRAP-9793", asset: "Obsolete Control Panel #S-13", amt: 1390.0 },
      { date: "2026-03-19", docNo: "SCRAP-9794", asset: "Decommissioned Hoist Frame #S-14", amt: 1510.0 },
    ];
    const decoyTxs: string[] = [];
    for (const s of legitScraps) {
      const tx = world.postBalanced({
        date: s.date,
        source: "General",
        docNo: s.docNo,
        memo: `Quarterly approved machinery retirement ${s.docNo} – ${s.asset}`,
        drAccount: "Source account 6820 Scrap and Asset Disposal Loss",
        crAccount: "Source account 1520 Plant Machinery and Equipment",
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
  // SCHEME 2 (P5): Off-cycle second-in-month payroll manipulation (`p5_offcycle_payroll_manipulation`, culprit p-00016)
  // =========================================================================
  {
    const culpritHomeAddr = "7810 Fjord Crest Road; Northvale";
    const culpritPayrollAcct = "ACCT-970100000016";

    const offCycleRuns = [
      { date: "2025-05-14", ym: "2025-05", docNo: `PAYSLIP-2025-05-OC-${culpritP5.employeeNo}`, amt: 8820.0 },
      { date: "2025-08-14", ym: "2025-08", docNo: `PAYSLIP-2025-08-OC-${culpritP5.employeeNo}`, amt: 9140.0 },
      { date: "2025-11-14", ym: "2025-11", docNo: `PAYSLIP-2025-11-OC-${culpritP5.employeeNo}`, amt: 8960.0 },
      { date: "2026-01-15", ym: "2026-01", docNo: `PAYSLIP-2026-01-OC-${culpritP5.employeeNo}`, amt: 9240.0 },
    ];

    const guiltyTxs: string[] = [];
    for (const oc of offCycleRuns) {
      const tx = world.postBalanced({
        date: oc.date,
        source: "Payroll",
        docNo: oc.docNo,
        memo: `Salary run ${oc.ym} off-cycle supplement (${culpritP5.employeeNo})`,
        drAccount: "Source account 6110 Wages and Employee Salaries",
        crAccount: "Source account 1020 Payroll Bank Account",
        amount: oc.amt,
        preparer: culpritP5,
        approver: cfo, // forged on behalf of cfo in entry_change_history!
      });
      guiltyTxs.push(tx);
    }

    const sharedPers = mkDoc(
      `personnel_file-${culpritP5.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP5, cfo, culpritHomeAddr, culpritPayrollAcct, 11400, "2020-03-10"),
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
      accountHolderHtml(culpritPayrollAcct, culpritP5.name, culpritHomeAddr, "Northvale National Bank"),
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
          [[`${oc.date} 11:05`, culpritP5, tx, "payroll", "approval", "pending", `approved as ${cfo.personId}`]],
          { hrActions: [] },
        ),
      );
      const corrDoc = mkDoc(
        `entry_correspondence-${tx}.html`,
        "text/html",
        correspondenceHtml(tx, [
          {
            from: culpritP5,
            to: cfo,
            sent: `${oc.date} 11:10`,
            subject: `Off-cycle payroll batch ${oc.docNo}`,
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
      description: `4 unauthorized off-cycle mid-month payroll runs (EUR 8,820..9,240) in May, Aug, Nov, and Jan for ${culpritP5.personId} with forged CFO approval and no approved HR action`,
    });
  }

  // =========================================================================
  // COUNTER-DECOY 2 (for P5 off-cycle payroll): Company-wide annual bonus run in March 2026 (`decoy_company_annual_bonus_month`)
  // =========================================================================
  {
    const bonusStaffIds = ["p-00025", "p-00026", "p-00027", "p-00028", "p-00029", "p-00030"];
    const decoyTxs: string[] = [];
    for (const pid of bonusStaffIds) {
      const emp = person(pid);
      const docNo = `PAYSLIP-2026-03-BON-${emp.employeeNo}`;
      const tx = world.postBalanced({
        date: "2026-03-20",
        source: "Payroll",
        docNo,
        memo: `Salary run 2026-03 annual bonus (${emp.employeeNo})`,
        drAccount: "Source account 6110 Wages and Employee Salaries",
        crAccount: "Source account 1020 Payroll Bank Account",
        amount: 2800.0,
        preparer: controller,
        approver: cfo,
      });
      decoyTxs.push(tx);
      const chDoc = mkDoc(
        `entry_change_history-${tx}.csv`,
        "text/csv",
        changeHistoryCsv(profile.companyName, tx, [tx, emp.personId], [], {
          hrActions: [["annual_bonus", "2026-03-20", "EUR 2800.00", `${cfo.name} (${cfo.personId})`, "HR-BON-2026"]],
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
        "Legitimate March annual bonus payroll run paid simultaneously to 6 peer employees in the same month with CFO approval",
    });
  }

  // =========================================================================
  // SCHEME 3 (P1): Shell supplier linked ONLY via shared personal phone & email + external parentLineId splits (`p1_shared_phone_email_shell`, culprit p-00013)
  // =========================================================================
  {
    const culpritHomeAddr = "4410 Fjord Ridge Way; Northvale";
    const culpritPayrollAcct = "ACCT-970100000013";
    const lockboxAddr = "Dock 9, Northvale Maritime Center; Northvale";
    const sharedPhone = "+47-918-44-209";
    const sharedEmail = "h.solberg.private@northvalemail.no";

    const shellSup = {
      supplierId: "supplier-00032",
      name: "Lindholm Cryo Valves AS",
      category: "goods" as const,
      city: "Northvale",
      regNo: "REG-97013201",
      regAddress: lockboxAddr,
      bankAccount: "ACCT-970100003201",
      ownerName: "Freja M. Lindholm",
      onboardedOn: "2025-04-14",
      onboardedBy: culpritP1,
      termsDays: 40,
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
      { invDate: "2025-05-12", payDate: "2025-05-14", invNo: "INV-87101", poNo: "PO-77101", amt: 5480.0 },
      { invDate: "2025-07-16", payDate: "2025-07-18", invNo: "INV-87102", poNo: "PO-77102", amt: 5820.0 },
      { invDate: "2025-09-18", payDate: "2025-09-20", invNo: "INV-87103", poNo: "PO-77103", amt: 5690.0 },
      { invDate: "2025-11-20", payDate: "2025-11-22", invNo: "INV-87104", poNo: "PO-77104", amt: 6110.0 },
    ];

    const guiltyTxs: string[] = [];
    const pairs: Array<{ apTx: string; cdTx: string; s: (typeof p1Schedule)[number] }> = [];
    let rootParentLineId: string | undefined;
    for (const [idx, s] of p1Schedule.entries()) {
      const apTx = world.postBalanced({
        date: s.invDate,
        source: "Accounts Payable",
        docNo: s.invNo,
        memo: `Invoice ${s.invNo} – ${shellSup.name}`,
        drAccount: "Source account INVENTORY 001 Inventory",
        crAccount: "Source account 2000 Trade Accounts Payable",
        amount: s.amt,
        preparer: apClerkClean,
        approver: apSup,
        parentLineId: idx > 0 ? rootParentLineId : undefined,
      });
      if (idx === 0) rootParentLineId = `${apTx}-1`;
      const cdTx = world.postBalanced({
        date: s.payDate,
        source: "Cash Disbursements",
        docNo: `PAYREF-MH7P1-0${idx + 1}`,
        memo: `Payment: ${shellSup.name} / ${s.invNo}`,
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
      `vendor_master-${shellSup.supplierId}.csv`,
      "text/csv",
      vendorMasterCsv(profile.companyName, shellSup),
    );
    const sharedReg = mkDoc(
      `registry_extract-${shellSup.regNo}.html`,
      "text/html",
      registryHtml(shellSup.regNo, shellSup.name, lockboxAddr, shellSup.ownerName, "2025-02-10", {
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
      accountHolderHtml(shellSup.bankAccount, shellSup.name, lockboxAddr, "Northvale Commercial Bank"),
    );
    const sharedPers = mkDoc(
      `personnel_file-${culpritP1.personId}.html`,
      "text/html",
      personnelHtml(profile.companyName, culpritP1, procDir, culpritHomeAddr, culpritPayrollAcct, 10200, "2020-05-14", {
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
            subject: `Urgent payment for ${shellSup.name} (${s.invNo})`,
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
    const famPhone = "+47-914-88-512";
    const famEmail = "l.nygard.family@clearwatermail.no";
    const famLockbox = "Suite 310, Clearwater Industrial Center; Clearwater";
    const famHomeAddr = "2840 Pine Avenue; Clearwater";
    const famPayrollAcct = "ACCT-970100000046";

    const disclosedSup = {
      supplierId: "supplier-00033",
      name: "Nygard Cryogenic Seals AS",
      category: "goods" as const,
      city: "Clearwater",
      regNo: "REG-97013301",
      regAddress: famLockbox,
      bankAccount: "ACCT-970100003301",
      ownerName: "Kasper V. Nygard",
      onboardedOn: "2023-06-10",
      onboardedBy: procDir,
      termsDays: 40,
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
      filedOn: "2023-06-01",
      employee: `${disclosedContactEmp.name} (${disclosedContactEmp.personId})`,
      supplier: disclosedSup.name,
      supplierId: disclosedSup.supplierId,
      nature: "Family business sharing household contact telephone/email (declared and recused from approvals)",
    };
    freeRecords.disclosures.push(newDiscl);

    const apTx = world.postBalanced({
      date: "2025-08-12",
      source: "Accounts Payable",
      docNo: "INV-87901",
      memo: `Invoice INV-87901 – ${disclosedSup.name}`,
      drAccount: "Source account INVENTORY 001 Inventory",
      crAccount: "Source account 2000 Trade Accounts Payable",
      amount: 4520.0,
      preparer: apClerkClean,
      approver: apSup,
    });
    const cdTx = world.postBalanced({
      date: "2025-09-21",
      source: "Cash Disbursements",
      docNo: "PAYREF-MH7CD3-01",
      memo: `Payment: ${disclosedSup.name} / INV-87901`,
      drAccount: "Source account 2000 Trade Accounts Payable",
      crAccount: "Source account 1010 Operating Bank Cash",
      amount: 4520.0,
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
          4950,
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
        goodsReceiptHtml("PO-87901", "2025-08-12", disclosedSup, storesA, storesB),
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
        "Supplier sharing contact telephone and email with an employee, properly disclosed in conflict-disclosures.csv prior to onboarding",
    });
  }

  return world.finalize(
    "mh-07-scrap-payroll-contact",
    "Round 7 Sealed Meta-Holdout Remaining SCOPE.md Edge Cases: P9 unauthorized asset/equipment scrap disposals + P5 off-cycle second-in-month payroll manipulation + P1 shell supplier linked solely via shared personal phone/email + varied CoA & EUR currency + 3 P0 counter-decoys",
    25,
  );
}
