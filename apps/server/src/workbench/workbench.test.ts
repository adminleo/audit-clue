/**
 * The workbench on a small invented company: tests find the planted patterns, the data's own explanations
 * clear the look-alikes, and auditor decisions (pursue, dismiss, undo) change the cases. No network, no units.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Config, loadConfig } from "../config.ts";
import { type Db, openDb } from "../db.ts";
import { ingest } from "../ingest/index.ts";
import { PbcClient } from "../pbc/client.ts";
import { Store } from "../store.ts";
import type { WbDecision } from "@audit-clue/contracts";
import { Workbench } from "./engine.ts";

const HEAD =
  "Entry number,Line,Line ID,Parent line ID,Posting date,Source,Document number,Memo,Account,Debit,Credit,Preparer,Approver,Status,Company,Company code,Preparer ID,Approver ID";
const AUDITOR = { user_id: "u-test", name: "Test Auditor" };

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
  return id;
}

const record = (title: string, header: string, rows: string[]) =>
  `Record,${title}\nSource,"Testco Widgets, Inc."\n\n${header}\n${rows.join("\n")}\n`;

let root: string;
let cfg: Config;
let db: Db;
let wb: Workbench;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "wb-"));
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

  const raw = join(root, "data", "practice", "raw");
  const rec = join(root, "data", "practice", "records");
  mkdirSync(raw, { recursive: true });
  for (const d of ["company", "access_rights", "authority_matrix", "delegations", "disclosures", "policy"])
    mkdirSync(join(rec, d), { recursive: true });
  writeFileSync(join(raw, "ledger.csv.gz"), Bun.gzipSync(new TextEncoder().encode(`${HEAD}\n${lines.join("\n")}\n`)));
  writeFileSync(join(raw, "records.zip"), "");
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

  cfg = loadConfig("practice", { AUDIT_CLUE_DRY_RUN: "1", AUDIT_CLUE_BUDGET_PRACTICE: "10" }, root);
  db = await openDb(cfg);
  await ingest(cfg, db);
  wb = new Workbench(cfg, db, new PbcClient(cfg), new Store(cfg));
});

afterAll(() => db?.close());

test("an unusual pay month makes a case; the top seller's plain January rules out commission", async () => {
  const file = await wb.caseFile("c-p-00001");
  expect(file.card.reason).toBe("Account exec · Jan pay 12×");
  expect(file.gain.finding).toBe("Paid $55,000 above their usual month");
  const commission = file.explanations.find((e) => e.question === "Annual commission?");
  expect(commission).toMatchObject({ status: "unlikely", reason: "top seller ($54,000) got none" });
  expect(file.your_call).toMatchObject({
    kind: "request",
    label: "Request commission calc",
    consequence: "settles 1 case · 1 request",
  });
  expect((await wb.cases()).some((c) => c.person_id === "p-00002")).toBe(false);
});

test("a tax payee is explained by the data; an unlisted payee approved by its preparer is not", async () => {
  const tests = await wb.tests();
  const payee = tests.find((t) => t.test_id === "payee_not_in_master")!;
  expect(payee).toMatchObject({ explained: 2, unexplained: 2, explanation: "tax authority" });
  const self = tests.find((t) => t.test_id === "self_approval")!;
  expect(self.unexplained).toBe(2);
  const file = await wb.caseFile("c-p-00003");
  expect(file.tests.sort()).toEqual(["payee_not_in_master", "self_approval"]);
  expect(file.card.strength).toBe("supported");
});

test("pursuing a test moves its cases to Investigating; dismissing every test of a case removes it; undo restores it", async () => {
  await wb.decide({ target: { kind: "test", id: "pay_spike" }, action: "pursue", reason: null, value: null }, AUDITOR);
  const pursued = (await wb.cases()).find((c) => c.case_id === "c-p-00001")!;
  expect(pursued.state).toBe("investigating");
  expect(pursued.decided?.by).toBe("Test Auditor");

  const dismissals: WbDecision[] = [];
  for (const id of ["payee_not_in_master", "self_approval"])
    dismissals.push(
      await wb.decide(
        { target: { kind: "test", id }, action: "dismiss", reason: "agreed with the controller", value: null },
        AUDITOR,
      ),
    );
  expect((await wb.cases()).some((c) => c.case_id === "c-p-00003")).toBe(false);

  wb.undo(dismissals[1]!.decision_id, AUDITOR, "dismissed by mistake");
  expect((await wb.cases()).some((c) => c.case_id === "c-p-00003")).toBe(true);
  expect(wb.decisions.all().find((d) => d.decision_id === dismissals[1]!.decision_id)?.undone?.reason).toBe(
    "dismissed by mistake",
  );
});

test("actions are checked: a dismissal needs a reason and fraud is a valid conclusion only with one", async () => {
  const noReason = await wb
    .decide({ target: { kind: "case", id: "c-p-00001" }, action: "dismiss", reason: null, value: null }, AUDITOR)
    .catch((e: Error) => e);
  expect((noReason as Error).message).toContain("needs a reason");
  const badConclusion = await wb
    .decide({ target: { kind: "case", id: "c-p-00001" }, action: "conclude", reason: "x", value: "guilty" }, AUDITOR)
    .catch((e: Error) => e);
  expect((badConclusion as Error).message).toContain("fraud, error or no_issue");
  const d = await wb.decide(
    {
      target: { kind: "case", id: "c-p-00001" },
      action: "conclude",
      reason: "payslip shows a manual override",
      value: "fraud",
    },
    AUDITOR,
  );
  const card = (await wb.cases()).find((c) => c.case_id === "c-p-00001")!;
  expect(card).toMatchObject({ state: "concluded", conclusion: "fraud" });
  wb.undo(d.decision_id, AUDITOR, null);
  expect((await wb.cases()).find((c) => c.case_id === "c-p-00001")!.state).toBe("investigating");
});

test("sending a suggested request in dry run logs it and spends nothing; sending can't be undone", async () => {
  const sent = await wb.send("s-pay_spike", AUDITOR);
  expect(sent).toMatchObject({ mode: "dry_run", units: 0 });
  const decision = wb.decisions.all().find((d) => d.action === "send")!;
  expect(() => wb.undo(decision.decision_id, AUDITOR, null)).toThrow("cannot be undone");
  expect((await wb.requests()).suggestions.find((s) => s.suggestion_id === "s-pay_spike")?.status).toBe("sent");
});
