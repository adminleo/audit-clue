/**
 * The ClickHouse Cloud database behind teams (`audit_clue_teams`, one for every environment and every local server):
 * its tables, created once per client with IF NOT EXISTS, and the wrapper that turns ClickHouse failures into a 502.
 */
import { AuthError } from "../auth/routes.ts";
import type { Cloud } from "../cloud.ts";

export const TEAM_DB = "audit_clue_teams";
export const TABLE = {
  teams: `${TEAM_DB}.teams`,
  members: `${TEAM_DB}.team_members`,
  datasets: `${TEAM_DB}.datasets`,
  ledger: `${TEAM_DB}.ledger_lines`,
  tables: `${TEAM_DB}.record_tables`,
  documents: `${TEAM_DB}.documents`,
  drafts: `${TEAM_DB}.team_drafts`,
} as const;

const SCHEMA = [
  `CREATE DATABASE IF NOT EXISTS ${TEAM_DB}`,
  `CREATE TABLE IF NOT EXISTS ${TABLE.teams} (
    team_id String, name String, code String, created_at DateTime64(3, 'UTC')
  ) ENGINE = MergeTree ORDER BY team_id`,
  `CREATE TABLE IF NOT EXISTS ${TABLE.members} (
    team_id String, email String, name String, joined_at DateTime64(3, 'UTC')
  ) ENGINE = MergeTree ORDER BY (team_id, email)`,
  `CREATE TABLE IF NOT EXISTS ${TABLE.datasets} (
    team_id String, dataset_id String, name String, created_at DateTime64(3, 'UTC'),
    created_by String, created_by_name String, env LowCardinality(String), sources String,
    ledger_columns Array(String), ledger_source_columns Array(String), ledger_roles String DEFAULT '{}',
    stats String, checks String, skipped String,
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
  // Accusation drafts (drafts.ts): a new row per change, the highest version wins (read with FINAL).
  `CREATE TABLE IF NOT EXISTS ${TABLE.drafts} (
    team_id String, dataset LowCardinality(String), draft_id String, version UInt64,
    updated_at DateTime64(3, 'UTC'), updated_by String, env LowCardinality(String),
    draft String, verdict LowCardinality(String), accuse_status LowCardinality(String), accusation_id String
  ) ENGINE = ReplacingMergeTree(version) ORDER BY (team_id, dataset, draft_id)`,
  // Added after the first datasets were stored: which column holds each ledger role (teams/open.ts reads it).
  `ALTER TABLE ${TABLE.datasets} ADD COLUMN IF NOT EXISTS ledger_roles String DEFAULT '{}' AFTER ledger_source_columns`,
];

const ready = new WeakMap<Cloud, Promise<void>>();
export function ensureSchema(cloud: Cloud): Promise<void> {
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

/** ClickHouse failures reach the client as 502 with ClickHouse's own reason, never as an internal error. */
export async function viaCloud<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError(502, `${what}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** "2026-11-28T20:30:00.123Z" → "2026-11-28 20:30:00.123", the form DateTime64 reads by default. */
export const chTime = (d: Date) => d.toISOString().replace("T", " ").replace("Z", "");
