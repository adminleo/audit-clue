/**
 * The `Db` interface on the team's ClickHouse Cloud service instead of local chDB (AUDIT_CLUE_STORE=cloud). One
 * database per dataset (audit_clue_<dataset>), so datasets never mix and the detectors run unchanged. Everything
 * goes over the HTTPS interface: parameters are bound server-side, rows are sent as data, never spliced into SQL.
 */
import { type Config, cloudDatabase } from "../config.ts";
import type { Db } from "../db.ts";
import { assertSafeId } from "../safe-path.ts";

export type CloudHttp = (url: URL, init: RequestInit) => Promise<Response>;

/**
 * A database or table name as it may appear in SQL: a safe ID (safe-path.ts) that is also a plain identifier
 * (letters, digits, underscore, no dots), so it can never close the statement or name another database.
 */
export function sqlIdentifier(name: string, what = "identifier"): string {
  assertSafeId(name, what);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`unsafe ${what}: ${JSON.stringify(name)}`);
  return name;
}

/** A bound parameter in ClickHouse's text format: arrays as [..] literals, everything else as plain text. */
export function paramValue(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (typeof x === "number" ? String(x) : quote(String(x)))).join(",")}]`;
  return String(v);
}
const quote = (s: string) => `'${s.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

export async function cloudDb(cfg: Config, http: CloudHttp = (url, init) => fetch(url, init)): Promise<Db> {
  const cc = cfg.clickhouse;
  if (!cc) throw new Error("AUDIT_CLUE_STORE=cloud needs CLICKHOUSE_URL, CLICKHOUSE_USER and CLICKHOUSE_PASSWORD");
  // audit_clue_<dataset> in production, audit_clue_dev_<dataset> on a laptop (config.ts), checked before use.
  const database = sqlIdentifier(cloudDatabase(cfg), "database");
  const timeoutMs = Number(Bun.env.CLICKHOUSE_TIMEOUT_MS ?? 300_000);
  const auth = `Basic ${btoa(`${cc.user}:${cc.password}`)}`;

  async function post(
    params: Record<string, string>,
    body: RequestInit["body"],
    headers: Record<string, string> = {},
    db: string | null = database,
  ): Promise<Response> {
    const url = new URL(cc!.url);
    if (db) url.searchParams.set("database", db);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await http(url, {
      method: "POST",
      headers: { Authorization: auth, ...headers },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const reason = (await res.text()).split("\n")[0]?.slice(0, 300);
      throw new Error(`ClickHouse Cloud HTTP ${res.status}${reason ? `: ${reason}` : ""}`);
    }
    return res;
  }

  await post({}, `CREATE DATABASE IF NOT EXISTS ${database}`, {}, null);

  const db: Db = {
    readsLocalFiles: false,
    async rows<T>(sql: string, params: Record<string, unknown> = {}) {
      const bound = Object.fromEntries(Object.entries(params).map(([k, v]) => [`param_${k}`, paramValue(v)]));
      const res = await post({ ...bound, default_format: "JSON" }, sql);
      return ((await res.json()) as { data: T[] }).data;
    },
    async exec(sql) {
      await (await post({}, sql)).text();
    },
    async insertCsv(table, csv) {
      await (
        await post({ query: `INSERT INTO ${sqlIdentifier(table, "table")} FORMAT CSV` }, csv as RequestInit["body"])
      ).text();
    },
    async insertJson(table, rows) {
      if (!rows.length) return;
      const ndjson = rows.map((r) => JSON.stringify(r)).join("\n");
      await (await post({ query: `INSERT INTO ${sqlIdentifier(table, "table")} FORMAT JSONEachRow` }, ndjson)).text();
    },
    async insertBody(sql, body, { gzip = false } = {}) {
      await (
        await post({ query: sql }, body as RequestInit["body"], gzip ? { "Content-Encoding": "gzip" } : {})
      ).text();
    },
    async hasTable(name) {
      const found = await db.rows<{ n: string }>(
        "SELECT count() AS n FROM system.tables WHERE database = currentDatabase() AND name = {name:String}",
        { name },
      );
      return Number(found[0]?.n) > 0;
    },
    close: () => {},
  };
  return db;
}
