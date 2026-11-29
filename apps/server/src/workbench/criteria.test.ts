/**
 * The per-person criteria on a small invented company: whole-number allowances near the expense limit, a preparer's
 * usual payees and a bonus month the whole sales team shares are explained; claims cut to the cent and a payee
 * paid far more often than the preparer's others are not. No network, no units.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flagsByPerson, type WbTest } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import { type Db, openDb } from "../db.ts";
import { ingestLocalFiles } from "../ingest/index.ts";
import { PbcClient } from "../pbc/client.ts";
import { inside } from "../safe-path.ts";
import { Store } from "../store.ts";
import { Workbench } from "./engine.ts";
import type { Model } from "../llm/model.ts";
import { secondOpinion } from "../llm/second_opinion.ts";

const HEAD =
  "Entry number,Line,Line ID,Parent line ID,Posting date,Source,Document number,Memo,Account,Debit,Credit,Preparer,Approver,Status,Company,Company code,Preparer ID,Approver ID";
const record = (title: string, header: string, rows: string[]) =>
  `Record,${title}\nSource,Ridgeway Pumps\n\n${header}\n${rows.join("\n")}\n`;

/** Ridgeway Pumps: one entry per call, a debit and a credit leg. */
function writeCompany(dataDir: string) {
  const lines: string[] = [];
  let tx = 0;
  const entry = (
    day: string,
    source: string,
    doc: string,
    memo: string,
    amount: number,
    [debitAccount, creditAccount]: [string, string],
    prep = "",
    appr = "",
  ) => {
    tx++;
    const id = `GJ-2025-${String(tx).padStart(7, "0")}`;
    const date = `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`;
    const row = (line: number, account: string, debit: string, credit: string) =>
      [id, line, `L-${tx}-${line}`, `L-${tx}-${line}`, date, source, doc, `"${memo}"`, `Source account ${account}`]
        .concat([debit, credit, prep, appr, "posted", "Ridgeway Pumps", "RP10", prep, appr])
        .join(",");
    lines.push(row(1, debitAccount, amount.toFixed(2), ""), row(2, creditAccount, "", amount.toFixed(2)));
  };
  const day = (m: number, d = 25) => (m <= 12 ? `2025-${String(m).padStart(2, "0")}-${d}` : `2026-01-${d}`);

  // Payroll: the three account executives all get a January bonus five times their usual month.
  for (const emp of ["100006", "100007", "100008"])
    for (let m = 1; m <= 13; m++)
      entry(
        day(m),
        "Payroll",
        `PAYSLIP-${emp}-${m}`,
        `Payroll ${day(m).slice(0, 7)} employee ${emp}`,
        m === 13 ? 20000 : 4000,
        ["WAGES 001 Wages and salaries", "CASH 002 Payroll bank account"],
      );
  // Expenses: the technician's claims are cut to the cent just under 500; the account executive's are a whole 475.
  const claims: [string, number[]][] = [
    ["100005", [487.35, 492.1, 478.9, 495.55, 469.2, 481.75, 120.4, 88.15, 64.3, 210.9, 33.6, 145.25]],
    ["100006", [475, 475, 475, 475, 475, 475, 475, 475, 61.2, 34.75, 18.9, 77.45]],
  ];
  for (const [emp, amounts] of claims)
    amounts.forEach((amt, i) =>
      entry(
        day((i % 12) + 1, 10),
        "Expense Claims",
        `EC-${emp.slice(-1)}${i}`,
        `Expense claim EC-${emp.slice(-1)}${i} employee ${emp}`,
        amt,
        ["TRAVEL 001 Travel and expenses", "AP 002 Employee claims payable"],
      ),
    );
  // Journal payments: the accountant pays four payees once and Quiet Counsel four times; the treasurer pays all of
  // his three payees five times each. Each preparer's payments are approved by someone else.
  const wire = (m: number, payee: string, prep: string, appr: string) =>
    entry(
      day(m, 12),
      "General",
      "Not applicable - internal journal",
      `Wire payment - ${payee} per agreement`,
      900 + m,
      ["PROF FEES 001 Professional fees", "CASH 001 Cash"],
      prep,
      appr,
    );
  ["Alder Advisors", "Birch Partners", "Cedar Studio", "Dune Analytics"].forEach((p, i) =>
    wire(i + 1, p, "p-00001", "p-00003"),
  );
  for (const m of [2, 5, 8, 11]) wire(m, "Quiet Counsel", "p-00001", "p-00003");
  for (const p of ["Fern Holdings", "Grove Capital", "Heath Partners"])
    for (const m of [1, 3, 5, 7, 9]) wire(m, p, "p-00002", "p-00004");
  // Oak Insurance is the company's: both preparers pay it, the accountant four times.
  for (const m of [1, 4, 7, 10]) wire(m, "Oak Insurance", "p-00001", "p-00003");
  for (const m of [2, 6]) wire(m, "Oak Insurance", "p-00002", "p-00004");

  // Every file goes through the path guard, like the code under test (safe-path.ts).
  const raw = inside(dataDir, "raw");
  const rec = inside(dataDir, "records");
  mkdirSync(raw, { recursive: true });
  for (const d of ["company", "access_rights", "authority_matrix", "delegations", "disclosures", "policy"])
    mkdirSync(inside(rec, d), { recursive: true });
  writeFileSync(inside(raw, "ledger.csv.gz"), Bun.gzipSync(new TextEncoder().encode(`${HEAD}\n${lines.join("\n")}\n`)));
  const files: Record<string, string> = {
    "company/staff-directory.csv": record(
      "Staff directory",
      "Person ID,Employee no,Name,Title,Department,Site,Manager",
      [
        "p-00001,100001,Gale Ashby,General ledger accountant,Finance,Head office,p-00003",
        "p-00002,100002,Hal Brent,Treasury manager,Finance,Head office,p-00004",
        "p-00003,100003,Ivy Crane,Financial controller,Finance,Head office,p-00004",
        "p-00004,100004,Jon Dale,Chief financial officer,Finance,Head office,",
        "p-00005,100005,Kim Ellis,Field technician,Field service,Depot,p-00004",
        "p-00006,100006,Lee Ford,Account executive,Sales,Head office,p-00004",
        "p-00007,100007,Mo Grant,Account executive,Sales,Head office,p-00004",
        "p-00008,100008,Nia Hale,Account executive,Sales,Head office,p-00004",
      ],
    ),
    "company/supplier-list.csv": record("Supplier list", "Supplier ID,Name,Category,City", [
      "supplier-00001,Acme Supplies Ltd,goods,Town",
    ]),
    "company/customer-list.csv": record("Customer list", "Customer ID,Name,City", ["customer-00001,Customer Co,Town"]),
    "access_rights/all.csv": record("Access rights", "Role,Title,Right", [
      "gl,General ledger accountant,post manual journals",
    ]),
    "authority_matrix/all.csv": record("Authority matrix", "Role,Title,Approval limit,Scope", [
      "fc,Financial controller,50000.00,own function",
      "cfo,Chief financial officer,250000.00,own function",
    ]),
    "delegations/all.csv": record("Delegations", "From,To,Valid from,Valid to,Scope", []),
    "disclosures/all.csv": record("Disclosures", "Filed on,Employee,Supplier,Supplier ID,Nature", []),
  };
  for (const [p, body] of Object.entries(files)) writeFileSync(inside(rec, p), body);
  writeFileSync(
    inside(rec, "index.csv"),
    `path,kind,subject ids,title\n${Object.keys(files)
      .map((p) => `${p},x,all,x`)
      .join("\n")}\n`,
  );
}

describe("Ridgeway Pumps criteria", () => {
  let db: Db;
  let wb: Workbench;
  let tests: WbTest[];
  const red = (id: string) => tests.find((t) => t.test_id === id)!;

  beforeAll(async () => {
    const cfg = loadConfig(undefined, { AUDIT_CLUE_BUDGET_PRACTICE: "0" }, mkdtempSync(join(tmpdir(), "criteria-")));
    writeCompany(cfg.dataDir);
    db = await openDb(cfg);
    await ingestLocalFiles(cfg, db);
    wb = new Workbench(cfg, db, new PbcClient(cfg), new Store(cfg));
    tests = await wb.tests();
  });

  afterAll(() => db?.close());

  test("claims cut to the cent just under the limit are flagged; whole-number allowances are explained", () => {
    const claims = red("expense_near_limit");
    expect(claims.people).toEqual([{ person_id: "p-00005", name: "Kim Ellis", role: "actor" }]);
    expect(claims.explanation).toContain("whole-number amount: an allowance or per diem");
    expect(claims.unexplained).toBe(12); // six claims, two lines each
  });

  test("a payee paid far more often than the preparer's others is open; usual payees and their approvers are not", () => {
    const payee = red("payee_not_in_master");
    expect(payee.unexplained).toBe(8); // Quiet Counsel, four payments
    expect(payee.explanation).toContain("paid about as often as the preparer's other unlisted payees");
    expect(payee.explanation).toContain("not tied to one person");
    expect(payee.people).toEqual([
      { person_id: "p-00001", name: "Gale Ashby", role: "actor" },
      { person_id: "p-00003", name: "Ivy Crane", role: "keyed" },
    ]);
    const flags = flagsByPerson(tests);
    expect(flags.get("p-00001")?.map((f) => f.tag)).toEqual(["Off-list payee"]);
    expect(flags.get("p-00003")).toBeUndefined();
    expect(flags.get("p-00002")).toBeUndefined();
  });

  test("a pay month most of a job title shares is a company pay run, not a red flag", () => {
    const pay = red("pay_spike");
    expect(pay.exceptions).toBe(6); // three January bonuses
    expect(pay.unexplained).toBe(0);
    expect(pay.explanation).toContain("company pay run");
  });

  test("the evidence packet carries the job baseline, and the sources it builds open in the drawer", async () => {
    const packet = await wb.packet("c-p-00001");
    expect(packet.baseline.find((b) => b.test_id === "payee_not_in_master")).toMatchObject({
      title: "General ledger accountant",
      peers: 1,
      peers_flagged: 1,
      role: "actor",
    });
    expect(packet.sources.has("activity:p-00001")).toBe(true);
    // Sources the case file already shows (an explanation's records folder) are its own; these are the packet's.
    const built = [...packet.sources.keys()].filter((id) => /^(tx|hits|test|activity|person|rights):/.test(id));
    expect(built.length).toBeGreaterThan(5);
    for (const id of built) expect((await wb.source(id)).source_id).toBe(id);
  });

  test("a second opinion keeps only points with packet sources; free data alone never earns high confidence", async () => {
    const answer =
      (draft: object): Model =>
      async () => ({
        parts: [{ text: JSON.stringify(draft) }],
        inputTokens: 0,
        outputTokens: 0,
      });
    const base = {
      deciding: "Four payments to one unlisted payee",
      summary: "Leans knowing involvement",
      would_change: "An engagement letter",
      settle_suggestion_id: "s-not-on-the-plan",
      settle_why: "It would show the work",
    };
    const opinion = await wb.askSecondOpinion("c-p-00001", (packet) =>
      secondOpinion(
        answer({
          ...base,
          knowing: [
            { text: "Paid Quiet Counsel four times.", source_ids: ["hits:payee_not_in_master:p-00001"] },
            { text: "An invented entry.", source_ids: ["tx:GJ-2099-0000001"] },
          ],
          doing_their_job: [],
          verdict: "knowing",
          confidence: "high",
        }),
        "fake",
        packet,
      ),
    );
    expect(opinion.knowing.map((p) => p.text)).toEqual(["Paid Quiet Counsel four times."]);
    expect(opinion.dropped).toBe(1);
    expect(opinion.confidence).toBe("medium");
    expect(opinion.settle).toBeNull();
    expect((await wb.secondOpinion("c-p-00001")).opinion).toMatchObject({ verdict: "knowing", stale: false });

    const empty = await wb.askSecondOpinion("c-p-00001", (packet) =>
      secondOpinion(
        answer({ ...base, knowing: [], doing_their_job: [], verdict: "doing_their_job", confidence: "medium" }),
        "fake",
        packet,
      ),
    );
    expect(empty).toMatchObject({ verdict: "undecided", confidence: "low" });
  });
});

test("Treasury and Property off-list wires surface as unexplained exceptions while debt service and recurring rent stay explained", async () => {
  const localCfg = loadConfig(
    undefined,
    { AUDIT_CLUE_BUDGET_PRACTICE: "0" },
    mkdtempSync(join(tmpdir(), "criteria-tp-")),
  );
  const lines: string[] = [];
  let tx = 0;
  const entry = (
    day: string,
    source: string,
    doc: string,
    memo: string,
    amount: number,
    [dr, cr]: [string, string],
    prep: string,
    appr: string,
  ) => {
    tx++;
    const id = `GJ-2025-${String(tx).padStart(7, "0")}`;
    const date = `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`;
    const row = (line: number, account: string, debit: string, credit: string) =>
      [id, line, `L-${tx}-${line}`, `L-${tx}-${line}`, date, source, doc, `"${memo}"`, `Source account ${account}`]
        .concat([debit, credit, prep, appr, "posted", "Harbor Works", "HW10", prep, appr])
        .join(",");
    lines.push(row(1, dr, amount.toFixed(2), ""), row(2, cr, "", amount.toFixed(2)));
  };

  // Positive 1: Treasury off-list wires (2x by Treasury manager p-00002 to unlisted escrow payee).
  entry(
    "2025-04-11",
    "Treasury",
    "WIRE-T01",
    "Treasury wire - Meridian Escrow Advisors - arrangement fee",
    18500,
    ["PROF FEES 001 Advisory fees", "BANK 001 Operating bank"],
    "p-00002",
    "p-00004",
  );
  entry(
    "2025-07-18",
    "Treasury",
    "WIRE-T02",
    "Treasury wire - Meridian Escrow Advisors - settlement",
    21400,
    ["PROF FEES 001 Advisory fees", "BANK 001 Operating bank"],
    "p-00002",
    "p-00004",
  );

  // Positive 2: Property off-list wires (2x by Property clerk p-00001 to unlisted valuation payee).
  entry(
    "2025-05-14",
    "Property",
    "WIRE-P01",
    "Property wire - Crestline Valuation Partners Q2",
    14200,
    ["FACILITIES 001 Property management fees", "BANK 001 Operating bank"],
    "p-00001",
    "p-00003",
  );
  entry(
    "2025-09-19",
    "Property",
    "WIRE-P02",
    "Property wire - Crestline Valuation Partners Q3",
    15800,
    ["FACILITIES 001 Property management fees", "BANK 001 Operating bank"],
    "p-00001",
    "p-00003",
  );

  // Counter-decoy 1: Legitimate Treasury loan-interest wires (4x by p-00005).
  for (const [idx, dt] of ["2025-02-05", "2025-03-05", "2025-04-05", "2025-05-05"].entries()) {
    entry(
      dt,
      "Treasury",
      `WIRE-D0${idx}`,
      `Treasury wire - First National Bank loan interest ${dt.slice(0, 7)}`,
      12000,
      ["INTEREST 001 Term loan interest", "BANK 001 Operating bank"],
      "p-00005",
      "p-00004",
    );
  }

  // Counter-decoy 2: Legitimate Property monthly rent alternating across 2 clerks (p-00005 & p-00006).
  for (const [idx, dt] of [
    "2025-01-02",
    "2025-02-03",
    "2025-03-03",
    "2025-04-02",
    "2025-05-02",
    "2025-06-02",
  ].entries()) {
    entry(
      dt,
      "Property",
      `WIRE-R0${idx}`,
      `Property wire - Oakridge Realty LLC monthly rent ${dt.slice(0, 7)}`,
      16500,
      ["RENT 001 Rent and occupancy", "BANK 001 Operating bank"],
      idx % 2 === 0 ? "p-00005" : "p-00006",
      "p-00003",
    );
  }

  // Counter-decoy 3: Single Property real-estate capital acquisition by p-00006.
  entry(
    "2025-08-01",
    "Property",
    "WIRE-CAP01",
    "Property wire - Civic Title Escrow building purchase",
    125000,
    ["FA 002 Buildings", "BANK 001 Operating bank"],
    "p-00006",
    "p-00004",
  );

  const raw = inside(localCfg.dataDir, "raw");
  const rec = inside(localCfg.dataDir, "records");
  mkdirSync(raw, { recursive: true });
  for (const d of ["company", "access_rights", "authority_matrix", "delegations", "disclosures", "policy"])
    mkdirSync(inside(rec, d), { recursive: true });
  writeFileSync(inside(raw, "ledger.csv.gz"), Bun.gzipSync(new TextEncoder().encode(`${HEAD}\n${lines.join("\n")}\n`)));
  const files: Record<string, string> = {
    "company/staff-directory.csv": record(
      "Staff directory",
      "Person ID,Employee no,Name,Title,Department,Site,Manager",
      [
        "p-00001,200001,Alex Reed,Property accountant,Facilities,HQ,p-00003",
        "p-00002,200002,Blair Chen,Treasury manager,Finance,HQ,p-00004",
        "p-00003,200003,Casey Patel,Controller,Finance,HQ,p-00004",
        "p-00004,200004,Drew Meyer,CFO,Finance,HQ,",
        "p-00005,200005,Erin Novak,Treasury analyst,Finance,HQ,p-00004",
        "p-00006,200006,Fran Diaz,Facilities analyst,Facilities,HQ,p-00003",
      ],
    ),
    "company/supplier-list.csv": record("Supplier list", "Supplier ID,Name,Category,City", [
      "supplier-00001,Standard Parts Co,goods,Town",
    ]),
    "company/customer-list.csv": record("Customer list", "Customer ID,Name,City", ["customer-00001,Client Co,Town"]),
    "access_rights/all.csv": record("Access rights", "Role,Title,Right", []),
    "authority_matrix/all.csv": record("Authority matrix", "Role,Title,Approval limit,Scope", [
      "fc,Controller,50000.00,own function",
      "cfo,CFO,250000.00,own function",
    ]),
    "delegations/all.csv": record("Delegations", "From,To,Valid from,Valid to,Scope", []),
    "disclosures/all.csv": record("Disclosures", "Filed on,Employee,Supplier,Supplier ID,Nature", []),
  };
  for (const [p, body] of Object.entries(files)) writeFileSync(inside(rec, p), body);
  writeFileSync(
    inside(rec, "index.csv"),
    `path,kind,subject ids,title\n${Object.keys(files)
      .map((p) => `${p},x,all,x`)
      .join("\n")}\n`,
  );

  const localDb = await openDb(localCfg);
  try {
    await ingestLocalFiles(localCfg, localDb);
    const localWb = new Workbench(localCfg, localDb, new PbcClient(localCfg), new Store(localCfg));
    const localTests = await localWb.tests();
    const payeeTest = localTests.find((t) => t.test_id === "payee_not_in_master")!;
    // 2 Treasury wires + 2 Property wires = 4 entries = 8 ledger lines unexplained.
    expect(payeeTest.unexplained).toBe(8);
    expect(payeeTest.explanation).toContain("treasury financing or debt-service obligation");
    expect(payeeTest.explanation).toContain("recurring lease or rent schedule");
    expect(payeeTest.explanation).toContain("single real-estate capital acquisition");
    const actorIds = payeeTest.people
      .filter((p) => p.role === "actor")
      .map((p) => p.person_id)
      .sort();
    expect(actorIds).toEqual(["p-00001", "p-00002"]);
    // Legitimate Treasury debt clerk (p-00005) and Property rent/capex clerk (p-00006) are NOT flagged.
    const flags = flagsByPerson(localTests);
    expect(flags.get("p-00001")?.map((f) => f.tag)).toEqual(["Off-list payee"]);
    expect(flags.get("p-00002")?.map((f) => f.tag)).toEqual(["Off-list payee"]);
    expect(flags.get("p-00005")).toBeUndefined();
    expect(flags.get("p-00006")).toBeUndefined();
  } finally {
    localDb.close();
  }
});
