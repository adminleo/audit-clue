/**
 * The team's request log in ClickHouse Cloud (`audit_clue_requests`): every live request and the response it got,
 * per dataset. Each local app writes its own requests there and reads its teammates' back into its cache and log
 * (`PbcClient.syncShared`), so every app shows the same requests, the same documents and the same units spent. The
 * documents themselves are fetched on first view from the API (downloads are not metered). Local datasets never
 * leave the machine and are not shared.
 */
import { z } from "zod";
import { PbcLogEntry } from "@audit-clue/contracts";
import type { Cloud } from "../cloud.ts";

export const REQUEST_DB = "audit_clue_requests";
export const REQUEST_TABLE = { log: `${REQUEST_DB}.log`, responses: `${REQUEST_DB}.responses` } as const;

const SCHEMA = [
  `CREATE DATABASE IF NOT EXISTS ${REQUEST_DB}`,
  `CREATE TABLE IF NOT EXISTS ${REQUEST_TABLE.log} (
    dataset LowCardinality(String), entry_key String, ts String, entry String
  ) ENGINE = ReplacingMergeTree ORDER BY (dataset, entry_key)`,
  `CREATE TABLE IF NOT EXISTS ${REQUEST_TABLE.responses} (
    dataset LowCardinality(String), tx_id String, response String
  ) ENGINE = ReplacingMergeTree ORDER BY (dataset, tx_id)`,
];

/** One live request, whoever sent it: its idempotency key and time. */
export const entryKey = (e: Pick<PbcLogEntry, "idempotency_key" | "ts">) => `${e.idempotency_key}|${e.ts}`;

export type SharedResponse = { tx_id: string; response: unknown };

export class SharedRequests {
  private ready: Promise<void> | null = null;

  constructor(
    private readonly cloud: Cloud,
    readonly dataset: string,
  ) {}

  private schema(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        for (const sql of SCHEMA) await this.cloud.exec(sql);
      })();
      // A failed setup is retried on the next call.
      this.ready.catch(() => (this.ready = null));
    }
    return this.ready;
  }

  /** A live request and the response cached for each of its entries. */
  async push(entry: PbcLogEntry, responses: SharedResponse[]): Promise<void> {
    await this.schema();
    await this.cloud.insert(REQUEST_TABLE.responses, [
      ...responses.map((r) => ({ dataset: this.dataset, tx_id: r.tx_id, response: JSON.stringify(r.response) })),
    ]);
    await this.cloud.insert(REQUEST_TABLE.log, [
      { dataset: this.dataset, entry_key: entryKey(entry), ts: entry.ts, entry: JSON.stringify(entry) },
    ]);
  }

  /** Everything the team has requested on this dataset, oldest first. */
  async pull(): Promise<{ entries: PbcLogEntry[]; responses: SharedResponse[] }> {
    await this.schema();
    const entries = await this.cloud.query(
      z.object({ entry: z.string() }),
      `SELECT entry FROM ${REQUEST_TABLE.log} FINAL WHERE dataset = {dataset:String} ORDER BY ts`,
      { dataset: this.dataset },
    );
    const responses = await this.cloud.query(
      z.object({ tx_id: z.string(), response: z.string() }),
      `SELECT tx_id, response FROM ${REQUEST_TABLE.responses} FINAL WHERE dataset = {dataset:String}`,
      { dataset: this.dataset },
    );
    return {
      entries: entries.map((r) => PbcLogEntry.parse(JSON.parse(r.entry))),
      responses: responses.map((r) => ({ tx_id: r.tx_id, response: JSON.parse(r.response) as unknown })),
    };
  }
}
