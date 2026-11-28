/** The employee number a memo names is looked up in the staff directory, not taken as the first long number. */
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { EMPLOYEE_NO_OF_MEMO } from "./controls.ts";

const db = await openDb(loadConfig("practice", {}, mkdtempSync(join(tmpdir(), "empno-"))));
afterAll(() => db.close());

test("claim numbers and other figures before the employee number are skipped", async () => {
  await db.exec("CREATE TABLE persons (person_id String, employee_no String) ENGINE = MergeTree ORDER BY tuple()");
  await db.exec("INSERT INTO persons VALUES ('p-00001', '567890'), ('p-00002', '123456')");
  await db.exec("CREATE TABLE ledger (tx_id String, memo String) ENGINE = MergeTree ORDER BY tuple()");
  await db.exec(`INSERT INTO ledger VALUES
    ('GJ-2028-0000001', 'Expense claim EC-1234 employee 567890'),
    ('GJ-2028-0000002', 'Claim EC-1234 · emp #123456'),
    ('GJ-2028-0000003', 'Expense claim EC-9999 employee 999999'),
    ('GJ-2028-0000004', 'Payroll 2028-01 employee 123456')`);
  const rows = await db.rows<{ tx_id: string; emp: string }>(
    `SELECT tx_id, ${EMPLOYEE_NO_OF_MEMO} AS emp FROM ledger ORDER BY tx_id`,
  );
  expect(rows.map((r) => r.emp)).toEqual(["567890", "123456", "", "123456"]);
});
