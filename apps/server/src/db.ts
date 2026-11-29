/**
 * The data store behind every query. Local by default: one persistent chDB session per dataset at
 * data/{dataset}/chdb (PARTNERS.md, ClickHouse). AUDIT_CLUE_STORE=cloud puts the same tables on the team's ClickHouse
 * Cloud service instead (store/cloud-db.ts); nothing else changes.
 */
import { join } from "node:path";
import { Session } from "chdb";
import type { Config } from "./config.ts";
import { cloudDb } from "./store/cloud-db.ts";

export type Db = {
  /** Parameterised read: `{name:Type}` placeholders are bound server-side. */
  rows<T>(sql: string, params?: Record<string, unknown>): Promise<T[]>;
  exec(sql: string): Promise<void>;
  insertCsv(table: string, csv: Uint8Array): Promise<void>;
  /** Rows as data through the insert API, never spliced into SQL text. */
  insertJson(table: string, rows: Record<string, unknown>[]): Promise<void>;
  hasTable(name: string): Promise<boolean>;
  close(): void;
  /** false when the store cannot read files on this machine (`file(...)`); a remote store gets them in the request body. */
  readsLocalFiles?: boolean;
  /** `INSERT … FROM input(…) FORMAT …` with the data as the body (remote stores; gzip-compressed when flagged). */
  insertBody?(sql: string, body: Uint8Array, opts?: { gzip?: boolean }): Promise<void>;
};

const TRAIL_TABLES = `
CREATE TABLE IF NOT EXISTS llm_calls (
  call_id String, ts DateTime64(3, 'UTC'), dataset LowCardinality(String),
  purpose LowCardinality(String), model String, lead_id Nullable(String), document_id Nullable(String),
  input_tokens UInt32, output_tokens UInt32, latency_ms UInt32, ok Bool, error Nullable(String)
) ENGINE = MergeTree ORDER BY ts`;

export async function openDb(cfg: Config): Promise<Db> {
  if (cfg.store === "cloud") {
    const db = await cloudDb(cfg);
    await db.exec(TRAIL_TABLES);
    return db;
  }
  const session = new Session(join(cfg.dataDir, "chdb"));
  const db: Db = {
    readsLocalFiles: true,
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
