/**
 * Opening a team dataset in the Analyst. The workbench reads one chDB per dataset from `data/<dataset>/` (api/app.ts
 * `makeContext`); a team dataset becomes the local dataset `local-team-<dataset_id>`: on first use its ledger, record
 * tables and documents are copied from ClickHouse Cloud into that folder, in the same layout as the free data, and
 * from there the ingest, detectors and graph run unchanged. A local dataset never reaches the Audit Clue API, so no
 * request on it can spend units. Only members of the dataset's team may open it; that is checked on every request
 * (cached for a minute).
 */
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { AuthError } from "../auth/routes.ts";
import type { Cloud } from "../cloud.ts";
import { RECORD_TABLES } from "../ingest/index.ts";
import { inside } from "../safe-path.ts";
import { TABLE, viaCloud } from "./schema.ts";
import { datasetUploader, LedgerRoles } from "./datasets.ts";
import { teamOf } from "./teams.ts";

export const TEAM_DATASET_PREFIX = "local-team-";

/** `local-team-d-0123…` → `d-0123…`; null for any other dataset. */
export function teamDatasetId(dataset: string | undefined | null): string | null {
  return dataset?.startsWith(TEAM_DATASET_PREFIX) ? dataset.slice(TEAM_DATASET_PREFIX.length) : null;
}

type Role = keyof LedgerRoles;

/**
 * The free ledger's header, which the ingest reads (`ingest/index.ts`), and where each column comes from in a team
 * ledger: the role the browser recognised, else a column of the same normalised name. Order = the free ledger's.
 */
const TARGETS: { header: string; role?: Role; name: string }[] = [
  { header: "Entry number", role: "entry", name: "entry_number" },
  { header: "Line", role: "line", name: "line" },
  { header: "Line ID", name: "line_id" },
  { header: "Parent line ID", name: "parent_line_id" },
  { header: "Posting date", role: "date", name: "posting_date" },
  { header: "Source", name: "source" },
  { header: "Document number", name: "document_number" },
  { header: "Memo", role: "memo", name: "memo" },
  { header: "Account", role: "account", name: "account" },
  { header: "Debit", role: "debit", name: "debit" },
  { header: "Credit", role: "credit", name: "credit" },
  { header: "Preparer", role: "preparer", name: "preparer" },
  { header: "Approver", role: "approver", name: "approver" },
  { header: "Status", name: "status" },
  { header: "Company", role: "company", name: "company" },
  { header: "Company code", name: "company_code" },
  { header: "Preparer ID", name: "preparer_id" },
  { header: "Approver ID", name: "approver_id" },
];
const REQUIRED: { role: Role; label: string }[] = [
  { role: "entry", label: "entry number" },
  { role: "date", label: "posting date" },
  { role: "account", label: "account" },
  { role: "debit", label: "debit" },
  { role: "credit", label: "credit" },
];

/**
 * The SELECT that turns a team ledger (`cells` arrays) into the free ledger's CSV: dates as month/day/year, a line
 * number per entry and a line ID where the file had none. Lines without a readable date are left out (the ingest
 * needs one; the Datasets page already warned about them). The SQL text is built from code-owned names and column
 * numbers only; the team and dataset IDs are bound parameters. `missing` names the required columns it lacks.
 */
export function ledgerExportSql(columns: string[], roles: LedgerRoles): { sql: string } | { missing: string[] } {
  const at = (t: { role?: Role; name: string }) => {
    const byRole = t.role ? roles[t.role] : undefined;
    const i = columns.indexOf(byRole ?? t.name);
    return i >= 0 ? `cells[${i + 1}]` : null;
  };
  const col = new Map(TARGETS.map((t) => [t.header, at(t)]));
  const missing = REQUIRED.filter((r) => !col.get(TARGETS.find((t) => t.role === r.role)!.header)).map((r) => r.label);
  if (missing.length) return { missing };
  const entry = col.get("Entry number")!;
  const date = `parseDateTimeBestEffortUSOrNull(${col.get("Posting date")!})`;
  const given = col.get("Line");
  const ordinal = `toString(row_number() OVER (PARTITION BY ${entry} ORDER BY line))`;
  const lineNo = given ? `if(toUInt32OrZero(${given}) > 0, ${given}, ${ordinal})` : ordinal;
  const expr = (header: string): string => {
    if (header === "Line") return lineNo;
    if (header === "Posting date") return `formatDateTime(${date}, '%m/%d/%Y')`;
    if (header === "Line ID") return col.get(header) ?? `concat(${entry}, '-', ${lineNo})`;
    return col.get(header) ?? "''";
  };
  const select = TARGETS.map((t) => `${expr(t.header)} AS \`${t.header}\``).join(",\n  ");
  return {
    sql:
      `SELECT\n  ${select}\nFROM ${TABLE.ledger}\n` +
      `WHERE team_id = {team_id:String} AND dataset_id = {dataset_id:String} AND ${date} IS NOT NULL\n` +
      `ORDER BY line\nFORMAT CSVWithNames`,
  };
}

/** A CSV field, quoted only when it has to be (so "Lessor,Name" preamble lines read as the free files do). */
const field = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
const csvLine = (cells: string[]) => cells.map(field).join(",");

/** A record table as the free records CSVs are written: its key/value preamble, a blank line, then the table. */
export function recordCsv(t: { meta: [string, string][]; columns: string[]; rows: string[][] }): string {
  const table = [csvLine(t.columns), ...t.rows.map(csvLine)].join("\n");
  return t.meta.length ? `${t.meta.map(([k, v]) => csvLine([k, v])).join("\n")}\n\n${table}\n` : `${table}\n`;
}

/**
 * Archive paths as the files should sit under `records/`: a folder every path starts with (a zip made from a folder)
 * is dropped, so `acme/company/staff-directory.csv` lands where the ingest looks for it.
 */
export function recordPaths(paths: string[]): (path: string) => string {
  const first = paths.map((p) => (p.includes("/") ? p.slice(0, p.indexOf("/") + 1) : null));
  const shared = first[0] && first.every((f) => f === first[0]) ? first[0] : null;
  const known = new Set<string>(Object.values(RECORD_TABLES));
  // Keep the paths when they already match the free layout.
  if (!shared || paths.some((p) => known.has(p))) return (p) => p;
  return (p) => p.slice(shared.length);
}

const Meta = z.object({
  ledger_columns: z.array(z.string()),
  ledger_roles: z.string(),
  rows: z.coerce.number(),
});
const Table = z.object({
  path: z.string(),
  meta: z.array(z.tuple([z.string(), z.string()])),
  columns: z.array(z.string()),
  rows: z.array(z.array(z.string())),
});
const Doc = z.object({ path: z.string(), markdown: z.string() });

const BIG_READ_MS = 180_000;

/** Writes a team dataset into `dataDir` (raw/ledger.csv.gz, records/…): next to it first, renamed when complete. */
async function materialise(cloud: Cloud, teamId: string, datasetId: string, dataDir: string): Promise<void> {
  const ids = { team_id: teamId, dataset_id: datasetId };
  const [meta] = await cloud.query(
    Meta,
    `SELECT ledger_columns, ledger_roles, rows FROM ${TABLE.datasets}
     WHERE team_id = {team_id:String} AND dataset_id = {dataset_id:String} LIMIT 1`,
    ids,
  );
  if (!meta) throw new AuthError(404, "This dataset is no longer shared with your team.");

  const partial = `${dataDir}.partial`;
  rmSync(partial, { recursive: true, force: true });
  try {
    const raw = join(partial, "raw");
    mkdirSync(raw, { recursive: true });
    let csv: Uint8Array<ArrayBuffer>;
    if (meta.ledger_columns.length && meta.rows > 0) {
      const built = ledgerExportSql(meta.ledger_columns, LedgerRoles.parse(JSON.parse(meta.ledger_roles || "{}")));
      if ("missing" in built)
        throw new AuthError(
          409,
          `This dataset's ledger has no ${built.missing.join(", ")} column, so the Analyst cannot open it.`,
        );
      csv = await cloud.bytes(built.sql, ids, { timeoutMs: BIG_READ_MS });
    } else {
      // Records only: an empty ledger with the free header, so the ingest and the checks still run.
      csv = new TextEncoder().encode(`${TARGETS.map((t) => field(t.header)).join(",")}\n`);
    }
    writeFileSync(join(raw, "ledger.csv.gz"), Bun.gzipSync(csv));

    const tables = await cloud.query(
      Table,
      `SELECT path, meta, columns, rows FROM ${TABLE.tables}
       WHERE team_id = {team_id:String} AND dataset_id = {dataset_id:String}`,
      ids,
    );
    const docs = await cloud.query(
      Doc,
      `SELECT path, markdown FROM ${TABLE.documents}
       WHERE team_id = {team_id:String} AND dataset_id = {dataset_id:String}`,
      ids,
    );
    const records = join(partial, "records");
    mkdirSync(records, { recursive: true });
    const place = recordPaths([...tables.map((t) => t.path), ...docs.map((d) => d.path)]);
    const write = (path: string, text: string) => {
      const target = inside(records, place(path));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    };
    for (const t of tables) write(t.path, recordCsv(t));
    // Documents are kept as the Markdown the browser made of them (the originals never left the browser).
    for (const d of docs) write(`${d.path}.md`, d.markdown);

    rmSync(dataDir, { recursive: true, force: true });
    mkdirSync(dirname(dataDir), { recursive: true });
    renameSync(partial, dataDir);
  } catch (err) {
    rmSync(partial, { recursive: true, force: true });
    throw err;
  }
}

const ACCESS_TTL_MS = 60_000;

/**
 * The gate `makeContext` calls before it opens a `local-team-*` dataset: the caller must be in the team that shares
 * it (403 otherwise, 503 without ClickHouse); the first open copies it into `dataDir`.
 */
export function teamDatasetGate(cloud: Cloud | null) {
  const allowed = new Map<string, { teamId: string; until: number }>();
  const copies = new Map<string, Promise<void>>();
  return async (email: string, datasetId: string, dataDir: string): Promise<void> => {
    if (!cloud) throw new AuthError(503, "Team datasets need ClickHouse; it is not configured on this server.");
    const key = `${email.trim().toLowerCase()}\u0000${datasetId}`;
    let access = allowed.get(key);
    if (!access || access.until < Date.now()) {
      const teamId = await viaCloud("Your team could not be read", async () => {
        const team = await teamOf(cloud, email.trim().toLowerCase());
        if (!team) return null;
        return (await datasetUploader(cloud, team.team_id, datasetId)) === null ? null : team.team_id;
      });
      if (!teamId) {
        allowed.delete(key);
        throw new AuthError(403, "This dataset is not shared with your team.");
      }
      access = { teamId, until: Date.now() + ACCESS_TTL_MS };
      allowed.set(key, access);
    }
    // A shared dataset never changes, so one copy serves for good (a deleted one fails the access check above).
    if (existsSync(join(dataDir, "raw", "ledger.csv.gz"))) return;
    let copy = copies.get(datasetId);
    if (!copy) {
      const { teamId } = access;
      copy = viaCloud("The dataset could not be copied from ClickHouse", () =>
        materialise(cloud, teamId, datasetId, dataDir),
      );
      copy.catch(() => copies.delete(datasetId));
      copies.set(datasetId, copy);
    }
    await copy;
  };
}
