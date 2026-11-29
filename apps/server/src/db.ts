/** One persistent chDB session per dataset at data/{dataset}/chdb (PARTNERS.md, ClickHouse). */
import { join } from "node:path";
import { Session } from "chdb";
import type { Config } from "./config.ts";

export type Db = {
  /** Parameterised read: `{name:Type}` placeholders are bound server-side. */
  rows<T>(sql: string, params?: Record<string, unknown>): Promise<T[]>;
  exec(sql: string): Promise<void>;
  insertCsv(table: string, csv: Uint8Array): Promise<void>;
  /** Rows as data through the insert API, never spliced into SQL text. */
  insertJson(table: string, rows: Record<string, unknown>[]): Promise<void>;
  hasTable(name: string): Promise<boolean>;
  close(): void;
};

const TRAIL_TABLES = `
CREATE TABLE IF NOT EXISTS llm_calls (
  call_id String, ts DateTime64(3, 'UTC'), dataset LowCardinality(String),
  purpose LowCardinality(String), model String, lead_id Nullable(String), document_id Nullable(String),
  input_tokens UInt32, output_tokens UInt32, latency_ms UInt32, ok Bool, error Nullable(String)
) ENGINE = MergeTree ORDER BY ts`;

export function openDb(cfg: Config): Promise<Db> {
  return openDbAt(cfg.dataDir);
}

/**
 * The chDB session at `<dataDir>/chdb`. chDB allows one data directory per process: the server opens its configured
 * dataset here and every other one through `db-process.ts`.
 */
export async function openDbAt(dataDir: string): Promise<Db> {
  const session = new Session(join(dataDir, "chdb"));
  const db: Db = {
    async rows<T>(sql: string, params: Record<string, unknown> = {}) {
      const res = await session.queryBindAsync(sql, params, { format: "JSON" });
      return res.json<{ data: T[] }>().data;
    },
    async exec(sql) {
      await session.queryAsync(sql);
    },
    async insertCsv(table, csv) {
      await session.insert({ table, values: csv, format: "CSV" });
    },
    async insertJson(table, rows) {
      if (!rows.length) return;
      const ndjson = rows.map((r) => JSON.stringify(r)).join("\n");
      await session.insert({ table, values: new TextEncoder().encode(ndjson), format: "JSONEachRow" });
    },
    async hasTable(name) {
      const found = await db.rows<{ n: string }>(
        "SELECT count() AS n FROM system.tables WHERE database = currentDatabase() AND name = {name:String}",
        { name },
      );
      return Number(found[0]?.n) > 0;
    },
    close: () => session.close(),
  };
  await db.exec(TRAIL_TABLES);
  return db;
}
