import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "chdb";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { ingestLocalFiles } from "../ingest/index.ts";
import { loadFacts } from "../workbench/facts.ts";
import { fakeCloud } from "./fake-cloud.ts";
import { ledgerExportSql, recordPaths, teamDatasetGate } from "./open.ts";
import { TABLE, TEAM_DB } from "./schema.ts";

const dirs: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "team-open-"));
  dirs.push(dir);
  return dir;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Runs the export the way ClickHouse Cloud would, on a local chDB holding these ledger lines. */
async function exported(columns: string[], roles: Record<string, string>, lines: string[][]) {
  const built = ledgerExportSql(columns, roles);
  if ("missing" in built) return built;
  const session = new Session(temp());
  try {
    await session.queryAsync(`CREATE DATABASE ${TEAM_DB}`);
    await session.queryAsync(
      `CREATE TABLE ${TABLE.ledger} (team_id String, dataset_id String, line UInt32, cells Array(String))
       ENGINE = MergeTree ORDER BY (team_id, dataset_id, line)`,
    );
    const rows = lines.map((cells, i) => ({ team_id: "t-1", dataset_id: "d-1", line: i + 1, cells }));
    rows.push({ team_id: "t-2", dataset_id: "d-1", line: 1, cells: lines[0]! });
    await session.insert({
      table: TABLE.ledger,
      values: new TextEncoder().encode(rows.map((r) => JSON.stringify(r)).join("\n")),
      format: "JSONEachRow",
    });
    const res = await session.queryBindAsync(
      built.sql,
      { team_id: "t-1", dataset_id: "d-1" },
      {
        format: "CSVWithNames",
      },
    );
    return { csv: res.text() };
  } finally {
    session.close();
  }
}

const FREE_COLUMNS = [
  "entry_number",
  "line",
  "line_id",
  "parent_line_id",
  "posting_date",
  "source",
  "document_number",
  "memo",
  "account",
  "debit",
  "credit",
  "preparer",
  "approver",
  "status",
  "company",
  "company_code",
  "preparer_id",
  "approver_id",
];

test("a ledger in the free layout comes back as the free ledger's CSV, line for line, only this team's", async () => {
  const line = (n: string, debit: string, credit: string) => [
    "GJ-2025-0000001",
    n,
    `L-${n}`,
    "",
    "2025-01-31",
    "GJ",
    "D-1",
    "Rent, January",
    "6100",
    debit,
    credit,
    "Ann Lee",
    "Bo Chu",
    "posted",
    "Anron",
    "AN",
    "p-1",
    "p-2",
  ];
  const out = await exported(FREE_COLUMNS, {}, [line("1", "100.00", ""), line("2", "", "100.00")]);
  expect(out).toEqual({
    csv:
      '"Entry number","Line","Line ID","Parent line ID","Posting date","Source","Document number","Memo","Account",' +
      '"Debit","Credit","Preparer","Approver","Status","Company","Company code","Preparer ID","Approver ID"\n' +
      '"GJ-2025-0000001","1","L-1","","01/31/2025","GJ","D-1","Rent, January","6100","100.00","","Ann Lee","Bo Chu","posted","Anron","AN","p-1","p-2"\n' +
      '"GJ-2025-0000001","2","L-2","","01/31/2025","GJ","D-1","Rent, January","6100","","100.00","Ann Lee","Bo Chu","posted","Anron","AN","p-1","p-2"\n',
  });
});

test("a ledger under other names is read by the roles the browser found; lines and line IDs are made up per entry", async () => {
  const columns = ["journal", "booked", "gl", "dr", "cr", "by"];
  const roles = { entry: "journal", date: "booked", account: "gl", debit: "dr", credit: "cr", preparer: "by" };
  const out = await exported(columns, roles, [
    ["J1", "03/02/2025", "1000", "5", "", "Kim"],
    ["J1", "03/02/2025", "2000", "", "5", "Kim"],
    ["J2", "not a date", "1000", "1", "", "Kim"],
    ["J3", "2025-03-04", "1000", "2", "", "Kim"],
  ]);
  if (!("csv" in out)) throw new Error("expected a CSV");
  const rows = out.csv.trim().split("\n").slice(1);
  // The undated line is left out; the rest keep their order.
  expect(rows).toEqual([
    '"J1","1","J1-1","","03/02/2025","","","","1000","5","","Kim","","","","","",""',
    '"J1","2","J1-2","","03/02/2025","","","","2000","","5","Kim","","","","","",""',
    '"J3","1","J3-1","","03/04/2025","","","","1000","2","","Kim","","","","","",""',
  ]);
});

test("a ledger without the columns the checks need cannot be opened, and says which", () => {
  expect(ledgerExportSql(["journal", "gl", "amount"], { entry: "journal", account: "gl" })).toEqual({
    missing: ["posting date", "debit", "credit"],
  });
});

test("a folder every archive path starts with is dropped, unless the paths already sit where the ingest looks", () => {
  expect(recordPaths(["acme/company/staff-directory.csv", "acme/board/m.pdf"])("acme/board/m.pdf")).toBe("board/m.pdf");
  expect(recordPaths(["company/staff-directory.csv", "company/x.csv"])("company/x.csv")).toBe("company/x.csv");
  expect(recordPaths(["a/x.csv", "b/y.csv"])("a/x.csv")).toBe("a/x.csv");
});

function team(fc: ReturnType<typeof fakeCloud>, email: string) {
  fc.tables[TABLE.teams] = [{ team_id: "t-1", name: "Audit", code: "ABCDEF", created_at: "2026-01-01 00:00:00.000" }];
  fc.tables[TABLE.members] = [{ team_id: "t-1", email, name: "Ann", joined_at: "2026-01-01 00:00:00.000" }];
}

const LEDGER_CSV =
  "Entry number,Line,Line ID,Parent line ID,Posting date,Source,Document number,Memo,Account,Debit,Credit," +
  "Preparer,Approver,Status,Company,Company code,Preparer ID,Approver ID\n" +
  "GJ-2025-0000001,1,L-1,,01/31/2025,GJ,D-1,Rent,6100,100.00,,Ann Lee,Bo Chu,posted,Anron,AN,p-1,p-2\n" +
  "GJ-2025-0000001,2,L-2,,01/31/2025,GJ,D-1,Rent,1000,,100.00,Ann Lee,Bo Chu,posted,Anron,AN,p-1,p-2\n";

test("a member's first open writes the dataset in the free layout, and the ingest loads it", async () => {
  const fc = fakeCloud({ exported: LEDGER_CSV });
  team(fc, "ann@example.org");
  fc.tables[TABLE.datasets] = [
    {
      team_id: "t-1",
      dataset_id: "d-1",
      created_by: "ann@example.org",
      ledger_columns: FREE_COLUMNS,
      ledger_roles: "{}",
      rows: 2,
    },
  ];
  fc.tables[TABLE.tables] = [
    {
      team_id: "t-1",
      dataset_id: "d-1",
      path: "acme/company/staff-directory.csv",
      meta: [["Company", "Anron, Inc."]],
      columns: ["Person ID", "Employee No", "Name", "Title", "Department", "Site", "Manager"],
      rows: [["p-1", "100001", "Ann Lee", "Clerk", "Finance", "HQ", ""]],
    },
  ];
  fc.tables[TABLE.documents] = [
    { team_id: "t-1", dataset_id: "d-1", path: "acme/board/minutes.pdf", markdown: "# Minutes\n\nApproved." },
    {
      team_id: "t-1",
      dataset_id: "d-1",
      path: "acme/policy/POL-EXP.html",
      markdown: "# Expense Policy\n\n### Second approval from\n\nUSD 500\n",
    },
  ];
  const home = temp();
  const cfg = loadConfig("local-team-d-1", {}, home);
  const gate = teamDatasetGate(fc.cloud);
  await gate("Ann@Example.org ", "d-1", cfg.dataDir);

  expect(new TextDecoder().decode(Bun.gunzipSync(readFileSync(join(cfg.dataDir, "raw", "ledger.csv.gz"))))).toBe(
    LEDGER_CSV,
  );
  expect(readFileSync(join(cfg.dataDir, "records", "company", "staff-directory.csv"), "utf8")).toBe(
    'Company,"Anron, Inc."\n\nPerson ID,Employee No,Name,Title,Department,Site,Manager\np-1,100001,Ann Lee,Clerk,Finance,HQ,\n',
  );
  expect(readFileSync(join(cfg.dataDir, "records", "board", "minutes.pdf.md"), "utf8")).toBe("# Minutes\n\nApproved.");
  expect(existsSync(`${cfg.dataDir}.partial`)).toBe(false);

  const db = await openDb(cfg);
  try {
    await ingestLocalFiles(cfg, db);
    expect(await db.rows("SELECT tx_id, line, toString(debit) AS debit FROM ledger ORDER BY line")).toEqual([
      { tx_id: "GJ-2025-0000001", line: 1, debit: "100" },
      { tx_id: "GJ-2025-0000001", line: 2, debit: null },
    ]);
    expect(await db.rows("SELECT person_id, name FROM persons")).toEqual([{ person_id: "p-1", name: "Ann Lee" }]);
    const facts = await loadFacts(cfg, db);
    expect(facts.policies).toContainEqual({
      doc: "POL-EXP",
      title: "Expense Policy",
      label: "Second approval from",
      value: "USD 500",
      zip_path: "policy/POL-EXP.html.md",
      pdf_path: null,
    });
  } finally {
    db.close();
  }

  // Opened again: no second copy.
  const exports = () => fc.calls.filter((c) => c.sql.endsWith("FORMAT CSVWithNames")).length;
  expect(exports()).toBe(1);
  await gate("ann@example.org", "d-1", cfg.dataDir);
  expect(exports()).toBe(1);
});

test("someone outside the team, or a dataset the team does not have, is refused before anything is copied", async () => {
  const fc = fakeCloud({ exported: LEDGER_CSV });
  team(fc, "ann@example.org");
  fc.tables[TABLE.datasets] = [{ team_id: "t-1", dataset_id: "d-1", created_by: "ann@example.org" }];
  const dir = join(temp(), "data", "local-team-d-1");
  const gate = teamDatasetGate(fc.cloud);
  const refusal = (p: Promise<void>) =>
    p.then(
      () => null,
      (e: unknown) => e,
    );
  expect(await refusal(gate("eve@example.org", "d-1", dir))).toMatchObject({ status: 403 });
  expect(await refusal(gate("ann@example.org", "d-2", dir))).toMatchObject({ status: 403 });
  expect(existsSync(dir)).toBe(false);
  expect(await refusal(teamDatasetGate(null)("ann@example.org", "d-1", dir))).toMatchObject({ status: 503 });
});

test("a shared ledger without a posting date column is refused with the reason, and nothing is left behind", async () => {
  const fc = fakeCloud();
  team(fc, "ann@example.org");
  fc.tables[TABLE.datasets] = [
    {
      team_id: "t-1",
      dataset_id: "d-1",
      created_by: "ann@example.org",
      ledger_columns: ["entry_number", "account", "debit", "credit"],
      ledger_roles: "{}",
      rows: 4,
    },
  ];
  const dir = join(temp(), "data", "local-team-d-1");
  const error = await teamDatasetGate(fc.cloud)("ann@example.org", "d-1", dir).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toMatchObject({
    status: 409,
    message: "This dataset's ledger has no posting date column, so the Analyst cannot open it.",
  });
  expect(existsSync(dir) || existsSync(`${dir}.partial`)).toBe(false);
});
