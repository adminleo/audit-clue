/**
 * Loads the free data (ledger + records zip, no token, no units) into chDB.
 * Downloads it first when data/{dataset}/raw is empty.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { $ } from "bun";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";

/** chDB table ← path inside the records zip. Missing files are skipped (the Final may differ). */
export const RECORD_TABLES = {
  persons: "company/staff-directory.csv",
  suppliers: "company/supplier-list.csv",
  customers: "company/customer-list.csv",
  disclosures: "disclosures/all.csv",
  delegations: "delegations/all.csv",
  access_rights: "access_rights/all.csv",
  authority: "authority_matrix/all.csv",
} as const;

const LEDGER_TABLE = `
CREATE TABLE ledger (
  tx_id String, line UInt32, line_id String, parent_line_id String, posting_date Date,
  source LowCardinality(String), document_number String, memo String, account LowCardinality(String),
  debit Nullable(Decimal(18, 2)), credit Nullable(Decimal(18, 2)),
  preparer String, approver String, status LowCardinality(String), company String, company_code LowCardinality(String),
  preparer_id Nullable(String), approver_id Nullable(String)
) ENGINE = MergeTree ORDER BY (tx_id, line)`;

const sqlString = (s: string) => `'${s.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const snake = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

/** Splits one CSV line, honouring double-quoted fields. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted && ch === '"' && line[i + 1] === '"') {
      field += '"';
      i++;
    } else if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) {
      out.push(field);
      field = "";
    } else field += ch;
  }
  out.push(field);
  return out;
}

/** Records CSVs carry a metadata preamble, a blank line, then the table (SCOPE §2.2). */
export function parseRecordCsv(text: string): { columns: string[]; body: string } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blank = lines.findIndex((l) => l.trim() === "");
  const start = blank === -1 ? 0 : blank + 1;
  return {
    columns: splitCsvLine(lines[start] ?? "").map(snake),
    body: lines
      .slice(start + 1)
      .filter((l) => l.trim())
      .join("\n"),
  };
}

async function download(cfg: Config, rawDir: string, recordsDir: string) {
  mkdirSync(rawDir, { recursive: true });
  for (const [kind, file] of [
    ["ledger", "ledger.csv.gz"],
    ["records", "records.zip"],
  ] as const) {
    if (existsSync(join(rawDir, file))) continue;
    if (cfg.local) {
      // A local company may bring a plain ledger.csv or an already unpacked records folder.
      const plain = join(rawDir, "ledger.csv");
      if (kind === "ledger" && existsSync(plain)) {
        await Bun.write(join(rawDir, file), Bun.gzipSync(readFileSync(plain)));
        continue;
      }
      if (kind === "records" && existsSync(recordsDir)) continue;
      throw new Error(`${cfg.dataset}: put ${file} into ${rawDir} (local datasets are never downloaded)`);
    }
    const res = await fetch(`${cfg.baseUrl}/api/${cfg.dataset}/downloads/${kind}`);
    if (!res.ok) throw new Error(`free download ${cfg.dataset}/${kind} failed: HTTP ${res.status}`);
    await Bun.write(join(rawDir, file), res);
  }
  if (!existsSync(recordsDir)) {
    // Unpack beside the target and rename only on success: a failed unzip must not leave an empty
    // records folder that every later start would take as "already unpacked".
    const partial = `${recordsDir}.partial`;
    rmSync(partial, { recursive: true, force: true });
    mkdirSync(partial, { recursive: true });
    try {
      await $`unzip -qo ${join(rawDir, "records.zip")} -d ${partial}`.quiet();
    } catch (err) {
      rmSync(partial, { recursive: true, force: true });
      throw new Error(`could not unpack ${join(rawDir, "records.zip")}: ${(err as Error).message}`);
    }
    renameSync(partial, recordsDir);
  }
}

export async function ingest(cfg: Config, db: Db, { force = false } = {}): Promise<void> {
  if (!force && (await db.hasTable("ledger"))) return;
  await download(cfg, join(cfg.dataDir, "raw"), join(cfg.dataDir, "records"));
  await ingestLocalFiles(cfg, db);
}

/** Load the ledger and extracted records already on disk. Used by the offline preview. */
export async function ingestLocalFiles(cfg: Config, db: Db): Promise<void> {
  const rawDir = join(cfg.dataDir, "raw");
  const recordsDir = join(cfg.dataDir, "records");

  await db.exec("DROP TABLE IF EXISTS ledger");
  await db.exec(LEDGER_TABLE);
  await db.exec(`
    INSERT INTO ledger
    SELECT \`Entry number\`, toUInt32(\`Line\`), \`Line ID\`, \`Parent line ID\`,
      toDate(parseDateTime(\`Posting date\`, '%m/%d/%Y')), \`Source\`, \`Document number\`, \`Memo\`, \`Account\`,
      toDecimal64OrNull(\`Debit\`, 2), toDecimal64OrNull(\`Credit\`, 2),
      \`Preparer\`, \`Approver\`, \`Status\`, \`Company\`, \`Company code\`,
      nullIf(\`Preparer ID\`, ''), nullIf(\`Approver ID\`, '')
    FROM file(${sqlString(join(rawDir, "ledger.csv.gz"))}, 'CSVWithNames')
    SETTINGS input_format_csv_use_best_effort_in_schema_inference = 0, schema_inference_make_columns_nullable = 0`);

  for (const [table, zipPath] of Object.entries(RECORD_TABLES)) {
    const path = join(recordsDir, zipPath);
    await db.exec(`DROP TABLE IF EXISTS ${table}`);
    if (!existsSync(path)) {
      console.warn(`ingest: ${zipPath} not in the ${cfg.dataset} records, table ${table} skipped`);
      continue;
    }
    const { columns, body } = parseRecordCsv(readFileSync(path, "utf8"));
    await db.exec(
      `CREATE TABLE ${table} (${columns.map((c) => `\`${c}\` String`).join(", ")}) ENGINE = MergeTree ORDER BY tuple()`,
    );
    if (body) await db.insertCsv(table, new TextEncoder().encode(body));
  }
}
