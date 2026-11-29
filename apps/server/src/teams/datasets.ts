/**
 * Team datasets in ClickHouse Cloud (database `audit_clue_teams`, one for every environment). A dataset the browser
 * processed (ledger lines, record tables, documents as Markdown, source info) goes into four tables; the `datasets`
 * row is written last, so a dataset is listed only once all of it is stored. A failed upload deletes what it wrote.
 * Every value reaches ClickHouse as a bound query parameter or as row data, never inside SQL text.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { AuthError } from "../auth/routes.ts";
import type { Cloud } from "../cloud.ts";

export const TEAM_DB = "audit_clue_teams";
export const TABLE = {
  datasets: `${TEAM_DB}.datasets`,
  ledger: `${TEAM_DB}.ledger_lines`,
  tables: `${TEAM_DB}.record_tables`,
  documents: `${TEAM_DB}.documents`,
} as const;

const SCHEMA = [
  `CREATE DATABASE IF NOT EXISTS ${TEAM_DB}`,
  `CREATE TABLE IF NOT EXISTS ${TABLE.datasets} (
    team_id String, dataset_id String, name String, created_at DateTime64(3, 'UTC'),
    created_by String, created_by_name String, env LowCardinality(String), sources String,
    ledger_columns Array(String), ledger_source_columns Array(String), stats String, checks String, skipped String,
    rows UInt64, tables UInt32, documents UInt32, bytes UInt64
  ) ENGINE = MergeTree ORDER BY (team_id, dataset_id)`,
  `CREATE TABLE IF NOT EXISTS ${TABLE.ledger} (
    team_id String, dataset_id String, line UInt32, cells Array(String)
  ) ENGINE = MergeTree ORDER BY (team_id, dataset_id, line)`,
  `CREATE TABLE IF NOT EXISTS ${TABLE.tables} (
    team_id String, dataset_id String, path String, title String, meta Array(Tuple(String, String)),
    columns Array(String), rows Array(Array(String))
  ) ENGINE = MergeTree ORDER BY (team_id, dataset_id, path)`,
  `CREATE TABLE IF NOT EXISTS ${TABLE.documents} (
    team_id String, dataset_id String, path String, title String, format String, method LowCardinality(String),
    pages UInt16, markdown String
  ) ENGINE = MergeTree ORDER BY (team_id, dataset_id, path)`,
];

const ready = new WeakMap<Cloud, Promise<void>>();
function ensureSchema(cloud: Cloud): Promise<void> {
  let p = ready.get(cloud);
  if (!p) {
    p = (async () => {
      for (const sql of SCHEMA) await cloud.exec(sql);
    })();
    // A failed setup is retried on the next call, not cached.
    p.catch(() => ready.delete(cloud));
    ready.set(cloud, p);
  }
  return p;
}

// --- what the browser sends -------------------------------------------------------------------------------------

const Check = z.object({ level: z.enum(["ok", "warn", "error"]), text: z.string() });
const Source = z.object({ name: z.string(), size: z.number().nonnegative(), kind: z.string() });
export type TeamCheck = z.infer<typeof Check>;
export type TeamSource = z.infer<typeof Source>;

export const MAX_LEDGER_COLUMNS = 256;
const UploadMeta = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the dataset a name of 1 to 120 characters.")
    .max(120, "The dataset name can have at most 120 characters."),
  sources: z.array(Source),
  ledger: z
    .object({
      sourceColumns: z.array(z.string()).max(1000),
      columns: z.array(z.string()).min(1, "The ledger has no columns.").max(MAX_LEDGER_COLUMNS),
      stats: z.record(z.string(), z.unknown()),
      checks: z.array(Check),
    })
    .nullable(),
  checks: z.array(Check),
  skipped: z.array(z.object({ path: z.string(), reason: z.string() })),
});
const UploadTables = z.array(
  z.object({
    path: z.string(),
    title: z.string().nullish(),
    meta: z.array(z.tuple([z.string(), z.string()])),
    columns: z.array(z.string()),
    rows: z.array(z.array(z.string())),
  }),
);
const UploadDocuments = z.array(
  z.object({
    path: z.string(),
    title: z.string().nullish(),
    format: z.string(),
    method: z.enum(["docling", "ocr"]),
    pages: z.number().int().min(0).max(65535).nullish(),
    markdown: z.string(),
  }),
);

export type Upload = {
  meta: z.infer<typeof UploadMeta>;
  /** The gzip-compressed ledger CSV exactly as uploaded; null when the dataset has no ledger. */
  ledger: Uint8Array | null;
  tables: z.infer<typeof UploadTables>;
  documents: z.infer<typeof UploadDocuments>;
  /** Uploaded ledger file size plus the byte length of the tables and documents JSON. */
  bytes: number;
};

function parseField<S extends z.ZodType>(schema: S, field: string, text: string): z.infer<S> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AuthError(400, `The "${field}" field is not valid JSON.`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const where = issue.path.map(String).join(".");
    throw new AuthError(400, `The "${field}" field is not valid${where ? ` at ${where}` : ""}: ${issue.message}`);
  }
  return parsed.data;
}

/** Validates the multipart fields of an upload (400 with a plain message when something is off). */
export function parseUpload(fields: {
  meta: string;
  tables: string;
  documents: string;
  ledger: Uint8Array | null;
}): Upload {
  const meta = parseField(UploadMeta, "meta", fields.meta);
  const tables = parseField(UploadTables, "tables", fields.tables);
  const documents = parseField(UploadDocuments, "documents", fields.documents);
  const { ledger } = fields;
  if (meta.ledger && !ledger)
    throw new AuthError(400, "The meta field describes a ledger, but no ledger file came with it.");
  if (!meta.ledger && ledger)
    throw new AuthError(400, "A ledger file came, but the meta field says there is no ledger.");
  if (ledger && !(ledger[0] === 0x1f && ledger[1] === 0x8b))
    throw new AuthError(400, "The ledger file must be gzip-compressed (the CSV as a .gz file).");
  return {
    meta,
    ledger,
    tables,
    documents,
    bytes: (ledger?.byteLength ?? 0) + Buffer.byteLength(fields.tables) + Buffer.byteLength(fields.documents),
  };
}

// --- what the team sees -----------------------------------------------------------------------------------------

export type TeamDataset = {
  dataset_id: string;
  name: string;
  created_at: string;
  created_by: { user_id: string; name: string };
  /** Ledger lines stored. */
  rows: number;
  /** Record tables stored. */
  tables: number;
  documents: number;
  bytes: number;
  sources: TeamSource[];
  checks: TeamCheck[];
};

// --- storing ----------------------------------------------------------------------------------------------------

/** The ledger CSV goes in as the request body; N is the only thing the SQL text is built from. */
export function ledgerInsertSql(columns: number): string {
  const names = Array.from({ length: columns }, (_, i) => `c${i + 1}`);
  return (
    `INSERT INTO ${TABLE.ledger} SELECT {team_id:String}, {dataset_id:String}, rowNumberInAllBlocks() + 1, ` +
    `[${names.join(", ")}] FROM input('${names.map((n) => `${n} String`).join(", ")}') FORMAT CSVWithNames`
  );
}

/**
 * The header line is skipped, not matched by name. Parallel parsing is off so `rowNumberInAllBlocks()` numbers the
 * lines in file order.
 */
const LEDGER_SETTINGS = { input_format_with_names_use_header: 0, input_format_parallel_parsing: 0 };
/** A big ledger takes a while to parse and write; the server's idle timeout (api/app.ts) is longer than this. */
const LEDGER_TIMEOUT_MS = 180_000;
const INSERT_TIMEOUT_MS = 120_000;

const LINES = `SELECT count() AS n FROM ${TABLE.ledger}
  WHERE team_id = {team_id:String} AND dataset_id = {dataset_id:String}`;

/** "2026-11-28T20:30:00.123Z" → "2026-11-28 20:30:00.123", the form DateTime64 reads by default. */
const chTime = (d: Date) => d.toISOString().replace("T", " ").replace("Z", "");

/** ClickHouse failures reach the client as 502 with ClickHouse's own reason, never as an internal error. */
async function viaCloud<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError(502, `${what}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Stores one dataset for a team and returns it as the team will see it. On any failure what was written for it is
 * deleted again and the answer is a 502 with the reason.
 */
export function storeDataset(
  cloud: Cloud,
  input: { teamId: string; user: { user_id: string; name: string }; upload: Upload; env?: string },
): Promise<TeamDataset> {
  const { teamId, user, upload } = input;
  const { meta, ledger, tables, documents } = upload;
  const datasetId = "d-" + randomBytes(8).toString("hex");
  const ids = { team_id: teamId, dataset_id: datasetId };
  return viaCloud("The dataset was not stored", async () => {
    await ensureSchema(cloud);
    const createdAt = new Date();
    const seen = new Set<string>();
    const checks = [...(meta.ledger?.checks ?? []), ...meta.checks].filter((c) => {
      const key = `${c.level}\u0000${c.text}`;
      return !seen.has(key) && seen.add(key);
    });
    let rows = 0;
    try {
      if (meta.ledger && ledger) {
        await cloud.insertGzip(ledgerInsertSql(meta.ledger.columns.length), ledger, {
          params: ids,
          settings: LEDGER_SETTINGS,
          timeoutMs: LEDGER_TIMEOUT_MS,
        });
        const [counted] = await cloud.query(z.object({ n: z.coerce.number() }), LINES, ids, {
          select_sequential_consistency: 1,
        });
        rows = counted?.n ?? 0;
      }
      await cloud.insert(
        TABLE.tables,
        tables.map((t) => ({
          ...ids,
          path: t.path,
          title: t.title ?? "",
          meta: t.meta,
          columns: t.columns,
          rows: t.rows,
        })),
        { timeoutMs: INSERT_TIMEOUT_MS },
      );
      await cloud.insert(
        TABLE.documents,
        documents.map((d) => ({
          ...ids,
          path: d.path,
          title: d.title ?? "",
          format: d.format,
          method: d.method,
          pages: d.pages ?? 0,
          markdown: d.markdown,
        })),
        { timeoutMs: INSERT_TIMEOUT_MS },
      );
      await cloud.insert(TABLE.datasets, [
        {
          ...ids,
          name: meta.name,
          created_at: chTime(createdAt),
          created_by: user.user_id,
          created_by_name: user.name,
          env: input.env ?? (Bun.env.AUDIT_CLUE_ENV || "development"),
          sources: JSON.stringify(meta.sources),
          ledger_columns: meta.ledger?.columns ?? [],
          ledger_source_columns: meta.ledger?.sourceColumns ?? [],
          stats: JSON.stringify(meta.ledger?.stats ?? {}),
          checks: JSON.stringify(checks),
          skipped: JSON.stringify(meta.skipped),
          rows,
          tables: tables.length,
          documents: documents.length,
          bytes: upload.bytes,
        },
      ]);
    } catch (err) {
      const cleaned = await removeRows(cloud, teamId, datasetId).then(
        () => true,
        () => false,
      );
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(cleaned ? reason : `${reason} (the partly written data could not be removed, it is not shown)`);
    }
    return {
      dataset_id: datasetId,
      name: meta.name,
      created_at: createdAt.toISOString(),
      created_by: { user_id: user.user_id, name: user.name },
      rows,
      tables: tables.length,
      documents: documents.length,
      bytes: upload.bytes,
      sources: meta.sources,
      checks,
    };
  });
}

// --- reading ----------------------------------------------------------------------------------------------------

const Listed = z.object({
  dataset_id: z.string(),
  name: z.string(),
  created_ms: z.coerce.number(),
  created_by: z.string(),
  created_by_name: z.string(),
  rows: z.coerce.number(),
  tables: z.coerce.number(),
  documents: z.coerce.number(),
  bytes: z.coerce.number(),
  sources: z.string(),
  checks: z.string(),
});

/** The team's datasets, newest first. Only complete ones exist here: the `datasets` row is the last thing written. */
export function listDatasets(cloud: Cloud, teamId: string): Promise<TeamDataset[]> {
  return viaCloud("The team's datasets could not be read", async () => {
    await ensureSchema(cloud);
    const rows = await cloud.query(
      Listed,
      `SELECT dataset_id, name, toUnixTimestamp64Milli(created_at) AS created_ms, created_by, created_by_name,
              rows, tables, documents, bytes, sources, checks
       FROM ${TABLE.datasets} WHERE team_id = {team_id:String} ORDER BY created_at DESC, dataset_id LIMIT 1000`,
      { team_id: teamId },
    );
    return rows.map((r) => ({
      dataset_id: r.dataset_id,
      name: r.name,
      created_at: new Date(r.created_ms).toISOString(),
      created_by: { user_id: r.created_by, name: r.created_by_name },
      rows: r.rows,
      tables: r.tables,
      documents: r.documents,
      bytes: r.bytes,
      sources: z.array(Source).parse(JSON.parse(r.sources)),
      checks: z.array(Check).parse(JSON.parse(r.checks)),
    }));
  });
}

/** Who uploaded a dataset of this team, or null when the team has no such dataset. */
export function datasetUploader(cloud: Cloud, teamId: string, datasetId: string): Promise<string | null> {
  return viaCloud("The dataset could not be looked up", async () => {
    await ensureSchema(cloud);
    const [found] = await cloud.query(
      z.object({ created_by: z.string() }),
      `SELECT created_by FROM ${TABLE.datasets}
       WHERE team_id = {team_id:String} AND dataset_id = {dataset_id:String} LIMIT 1`,
      { team_id: teamId, dataset_id: datasetId },
    );
    return found?.created_by ?? null;
  });
}

// --- deleting ---------------------------------------------------------------------------------------------------

/**
 * Lightweight DELETE of a dataset's rows (every dataset of the team when `datasetId` is null) in all four tables.
 * The `datasets` row goes last, so a delete that stops half way can be repeated while the dataset is still listed.
 */
async function removeRows(cloud: Cloud, teamId: string, datasetId: string | null): Promise<void> {
  await ensureSchema(cloud);
  const params: Record<string, string> = { team_id: teamId };
  let where = "team_id = {team_id:String}";
  if (datasetId !== null) {
    params.dataset_id = datasetId;
    where += " AND dataset_id = {dataset_id:String}";
  }
  for (const table of [TABLE.ledger, TABLE.tables, TABLE.documents, TABLE.datasets])
    await cloud.exec(`DELETE FROM ${table} WHERE ${where}`, params);
}

export function deleteDataset(cloud: Cloud, teamId: string, datasetId: string): Promise<void> {
  return viaCloud("The dataset was not deleted", () => removeRows(cloud, teamId, datasetId));
}

/** Everything a dissolved team stored. */
export function deleteTeamData(cloud: Cloud, teamId: string): Promise<void> {
  return viaCloud("The team's datasets were not deleted", () => removeRows(cloud, teamId, null));
}
