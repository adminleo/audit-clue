/** Generates the deterministic Testco Widgets ledger and company records for preview and workbench tests. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HEAD =
  "Entry number,Line,Line ID,Parent line ID,Posting date,Source,Document number,Memo,Account,Debit,Credit,Preparer,Approver,Status,Company,Company code,Preparer ID,Approver ID";

const record = (title: string, header: string, rows: string[]) =>
  `Record,${title}\nSource,"Testco Widgets, Inc."\n\n${header}\n${rows.join("\n")}\n`;

export function writeSampleCase(dataDir: string) {
  let tx = 0;
  const lines: string[] = [];
  /** One balanced entry: [account, debit, credit] lines. */
  function entry(
    day: string,
    source: string,
    doc: string,
    memo: string,
    legs: [string, number, number][],
    prep = "SYSTEM",
    prepId = "",
    appr = "",
    apprId = "",
  ) {
    tx++;
    const id = `GJ-2025-${String(tx).padStart(7, "0")}`;
    const [m, d, y] = [day.slice(5, 7), day.slice(8, 10), day.slice(0, 4)];
    legs.forEach(([acct, dr, cr], i) =>
      lines.push(
        [
          id,
          i + 1,
          `L-${tx}-${i}`,
          `L-${tx}-${i}`,
          `${m}/${d}/${y}`,
          source,
          doc,
          `"${memo}"`,
          `Source account ${acct}`,
          dr || "",
          cr || "",
          prep,
          appr,
          "posted",
          '"Testco Widgets, Inc."',
          "TW10",
          prepId,
          apprId,
        ].join(","),
      ),
    );
  }

  // Payroll: rep 100001 gets a January 2026 month 12× their usual; rep 100002 (the top seller) does not.
  for (const emp of ["100001", "100002", "100003"])
    for (let mo = 1; mo <= 13; mo++) {
      const day = mo <= 12 ? `2025-${String(mo).padStart(2, "0")}-25` : "2026-01-26";
      const wages = emp === "100001" && mo === 13 ? 60000 : 5000;
      entry(day, "Payroll", `PAYSLIP-${day.slice(0, 7)}-${emp}`, `Payroll ${day.slice(0, 7)} employee ${emp}`, [
        ["WAGES 001 Wages and salaries", wages, 0],
        ["CASH 002 Payroll bank account", 0, wages],
      ]);
    }
  // Sales: both reps sell and ship; 100002 sells far more.
  for (const [rep, n, amt] of [
    ["100001", 3, 1000],
    ["100002", 6, 9000],
  ] as const)
    for (let i = 0; i < n; i++) {
      const inv = `INV-${rep}${i}`;
      entry("2025-06-10", "Sales", inv, `Customer Co inv ${inv} SR ${rep}`, [
        ["AR 001 Accounts receivable", amt, 0],
        ["SERVICE REVENUE 001 Product sales", 0, amt],
      ]);
      entry(
        "2025-06-11",
        "Inventory",
        `DN-${rep}${i}`,
        `Cost of goods sold relief on shipment DN-${rep}${i} for ${inv}`,
        [
          ["COGS 001 Cost of goods sold", 100, 0],
          ["INVENTORY 001 Inventory", 0, 100],
        ],
      );
    }
  // Journals: the finance manager pays an unlisted payee and approves it himself; a tax payment is explained.
  entry(
    "2025-07-15",
    "General",
    "Not applicable - internal journal",
    "Wire payment - Shadow Consulting per agreement",
    [
      ["PROF FEES 001 Professional fees", 10000, 0],
      ["CASH 001 Cash", 0, 10000],
    ],
    "Finn Q. Manager",
    "p-00003",
    "Finn Q. Manager",
    "p-00003",
  );
  entry(
    "2025-07-16",
    "General",
    "Not applicable - internal journal",
    "Wire payment - State Department of Revenue sales tax",
    [
      ["SALES TAX 001 Sales tax payable", 4000, 0],
      ["CASH 001 Cash", 0, 4000],
    ],
    "Finn Q. Manager",
    "p-00003",
    "Boss B. Director",
    "p-00004",
  );

  const raw = join(dataDir, "raw");
  const rec = join(dataDir, "records");
  mkdirSync(raw, { recursive: true });
  for (const d of ["company", "access_rights", "authority_matrix", "delegations", "disclosures", "policy"])
    mkdirSync(join(rec, d), { recursive: true });
  writeFileSync(join(raw, "ledger.csv.gz"), Bun.gzipSync(new TextEncoder().encode(`${HEAD}\n${lines.join("\n")}\n`)));
  const files: Record<string, string> = {
    "company/staff-directory.csv": record(
      "Staff directory",
      "Person ID,Employee no,Name,Title,Department,Site,Manager",
      [
        "p-00001,100001,Ann A. Rep,Account executive,Sales,Head office,p-00004",
        "p-00002,100002,Ben B. Seller,Account executive,Sales,Head office,p-00004",
        "p-00003,100003,Finn Q. Manager,Finance manager,Finance,Head office,p-00004",
        "p-00004,100004,Boss B. Director,Sales director,Sales,Head office,",
      ],
    ),
    "company/supplier-list.csv": record("Supplier list", "Supplier ID,Name,Category,City", [
      "supplier-00001,Acme Supplies Ltd,goods,Town",
    ]),
    "company/customer-list.csv": record("Customer list", "Customer ID,Name,City", ["customer-00001,Customer Co,Town"]),
    "access_rights/all.csv": record("Access rights", "Role,Title,Right", [
      "fin_mgr,Finance manager,post manual journals",
      "rep,Account executive,release billing hold",
    ]),
    "authority_matrix/all.csv": record("Authority matrix", "Role,Title,Approval limit,Scope", [
      "fin_mgr,Finance manager,50000.00,own function",
      "sales_dir,Sales director,250000.00,own function",
    ]),
    "delegations/all.csv": record("Delegations", "From,To,Valid from,Valid to,Scope", []),
    "disclosures/all.csv": record("Disclosures", "Filed on,Employee,Supplier,Supplier ID,Nature", []),
    "policy/POL-PAY.html":
      "<html><head><title>Payments policy POL-PAY</title></head><body><section><h3>Payment runs</h3><p>Tuesday and Thursday</p></section></body></html>",
  };
  for (const [p, body] of Object.entries(files)) writeFileSync(join(rec, p), body);
  writeFileSync(
    join(rec, "index.csv"),
    `path,kind,subject ids,title\n${Object.keys(files)
      .map((p) => `${p},x,all,x`)
      .join("\n")}\n`,
  );
}
