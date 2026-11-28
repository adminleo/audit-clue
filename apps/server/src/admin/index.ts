/**
 * Aggregates over the free data for the admin dashboard. Read-only; never touches /pbc.
 * Counts are cast to UInt32 because chDB's JSON output quotes 64-bit integers.
 */
import type {
  AdminAccount,
  AdminMonthly,
  AdminOverview,
  AdminPeople,
  AdminPersonCount,
  AdminRecords,
} from "@audit-clue/contracts";
import type { Db } from "../db.ts";
import { RECORD_TABLES } from "../ingest/index.ts";

const TOP_PEOPLE = 15;

export async function overview(db: Db): Promise<AdminOverview> {
  const [row] = await db.rows<AdminOverview>(
    `SELECT toUInt32(count()) AS lines, toUInt32(uniqExact(tx_id)) AS entries,
       toUInt32((SELECT count() FROM persons)) AS persons,
       toUInt32((SELECT count() FROM suppliers)) AS suppliers,
       toUInt32((SELECT count() FROM customers)) AS customers,
       toString(min(posting_date)) AS first_date, toString(max(posting_date)) AS last_date,
       toString(sum(debit)) AS total_debit,
       toUInt32(uniqExactIf(tx_id, preparer_id IS NULL)) AS system_entries,
       toUInt32(countIf(approver_id IS NULL)) AS lines_without_approver,
       toUInt32(countIf(preparer_id IS NOT NULL AND preparer_id = approver_id)) AS self_approved_lines,
       toUInt32(uniqExactIf(tx_id, toYear(posting_date) > (SELECT toYear(min(posting_date)) FROM ledger))) AS entries_after_year_end
     FROM ledger`,
  );
  if (!row) throw new Error("ledger is empty");
  return row;
}

export function monthly(db: Db): Promise<AdminMonthly[]> {
  return db.rows<AdminMonthly>(
    `SELECT formatDateTime(toStartOfMonth(posting_date), '%Y-%m') AS month, toString(source) AS source,
       toUInt32(uniqExact(tx_id)) AS entries
     FROM ledger GROUP BY month, source ORDER BY month, source`,
  );
}

export async function people(db: Db): Promise<AdminPeople> {
  const ranked = (role: "preparer" | "approver") =>
    db.rows<AdminPersonCount>(
      `SELECT ${role}_id AS person_id, any(${role}) AS name, any(p.title) AS title,
         toUInt32(uniqExact(tx_id)) AS entries, toUInt32(count()) AS lines
       FROM ledger LEFT JOIN persons AS p ON p.person_id = ${role}_id
       WHERE ${role}_id IS NOT NULL
       GROUP BY person_id ORDER BY entries DESC, person_id LIMIT {limit:UInt32}`,
      { limit: TOP_PEOPLE },
    );
  const [preparers, approvers, self_approved] = await Promise.all([
    ranked("preparer"),
    ranked("approver"),
    db.rows<AdminPersonCount>(
      `SELECT preparer_id AS person_id, any(preparer) AS name, any(p.title) AS title,
         toUInt32(uniqExact(tx_id)) AS entries, toUInt32(count()) AS lines
       FROM ledger LEFT JOIN persons AS p ON p.person_id = preparer_id
       WHERE preparer_id IS NOT NULL AND preparer_id = approver_id
       GROUP BY person_id ORDER BY lines DESC, person_id`,
    ),
  ]);
  return { preparers, approvers, self_approved };
}

export function accounts(db: Db): Promise<AdminAccount[]> {
  return db.rows<AdminAccount>(
    `SELECT replaceRegexpOne(toString(account), '^Source account ', '') AS account, toUInt32(count()) AS lines,
       toString(sum(ifNull(debit, 0))) AS debit, toString(sum(ifNull(credit, 0))) AS credit
     FROM ledger GROUP BY account ORDER BY account`,
  );
}

/** One loaded records table, all columns as strings. `table` must be a RECORD_TABLES key (never user SQL). */
export async function records(db: Db, table: keyof typeof RECORD_TABLES): Promise<AdminRecords> {
  const zip_path = RECORD_TABLES[table];
  if (!(await db.hasTable(table))) return { table, zip_path, columns: [], rows: [] };
  const columns = (await db.rows<{ name: string }>(`DESCRIBE TABLE ${table}`)).map((c) => c.name);
  const rows = await db.rows<Record<string, string>>(`SELECT * FROM ${table}`);
  return { table, zip_path, columns, rows: rows.map((r) => columns.map((c) => r[c] ?? "")) };
}
