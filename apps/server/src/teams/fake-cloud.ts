/**
 * A fake ClickHouse Cloud for the team tests: a small in-memory model of the `audit_clue_teams` tables behind the same
 * HTTP interface the real `Cloud` client uses. It records every request and answers exactly the statements the team
 * code sends (teams.ts `SQL`, the dataset queries); anything else is an HTTP 500, so a new statement cannot slip past
 * the tests unmodelled. Nothing here touches the network.
 */
import { Cloud, type CloudHttp } from "../cloud.ts";
import { TABLE } from "./schema.ts";
import { DRAFT_SQL } from "./drafts.ts";
import { MOVE_SQL, SQL } from "./teams.ts";

export type Call = {
  /** The statement: the `query` URL parameter (inserts) or the request body (everything else). */
  sql: string;
  /** Bound `{name:Type}` values, without the `param_` prefix. */
  params: Record<string, string>;
  /** The settings and everything else that went in the URL. */
  url: URL;
  headers: Record<string, string>;
  body: string | Uint8Array;
};

export type Row = Record<string, unknown>;

export type FakeOptions = {
  /** Returns a ClickHouse error text to answer this call with an HTTP 500, or null to let it through. */
  fail?: (call: Call) => string | null;
  /** What `count()` answers for the ledger lines (ClickHouse sends UInt64 as a string). */
  lines?: number;
  /** Datasets that exist already (rows of the `datasets` table). */
  datasets?: { team_id: string; dataset_id: string; created_by: string }[];
  /** Rows the dataset listing answers instead of the stored ones. */
  listed?: Record<string, unknown>[];
  /** What the ledger export (open.ts, `FORMAT CSVWithNames`) answers. */
  exported?: string;
};

export type FakeCloud = {
  cloud: Cloud;
  /** Another client of the same fake service: a second local server sharing one ClickHouse. */
  connect(): Cloud;
  calls: Call[];
  /** What the service holds, table by table (keys are the `TABLE` names). */
  tables: Record<string, Row[]>;
};

const norm = (sql: string) => sql.replace(/\s+/g, " ").trim();
const cmp = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
/** DateTime64 text as the code inserts it → epoch milliseconds, sent back as a string like ClickHouse's Int64. */
const millis = (text: unknown) => String(Date.parse(`${String(text).replace(" ", "T")}Z`));

export function fakeCloud(opts: FakeOptions = {}): FakeCloud {
  const calls: Call[] = [];
  const tables: Record<string, Row[]> = {};
  const rows = (table: string) => (tables[table] ??= []);
  for (const d of opts.datasets ?? [])
    rows(TABLE.datasets).push({ created_at: "2026-01-01 00:00:00.000", created_by_name: "", ...d });

  const data = (found: Row[]) => Response.json({ data: found });
  const refuse = (text: string) => new Response(`Code: 62. ${text}`, { status: 500 });

  function answer(call: Call): Response {
    const { sql, params } = call;
    if (sql.startsWith("CREATE") || sql.startsWith("ALTER")) return new Response("");

    if (sql.startsWith("INSERT INTO")) {
      const table = sql.match(/^INSERT INTO (\S+)/)![1]!;
      // A solo team's datasets copied to the team its member moved to (teams.ts `MOVE_SQL`).
      if (MOVE_SQL.includes(sql)) {
        for (const r of rows(table).filter((r) => r.team_id === params.from))
          rows(table).push({ ...r, team_id: params.to });
        return new Response("");
      }
      if (sql.endsWith("FORMAT JSONEachRow"))
        for (const line of String(call.body).split("\n")) rows(table).push(JSON.parse(line));
      // The gzip CSV of a ledger: one marker row per upload is enough to see it written and deleted.
      else rows(table).push({ team_id: params.team_id, dataset_id: params.dataset_id });
      return new Response("");
    }

    if (sql.startsWith("DELETE FROM")) {
      const parsed = norm(sql).match(/^DELETE FROM (\S+) WHERE (.+)$/);
      const conditions = (parsed?.[2] ?? "").split(" AND ").map((c) => c.match(/^(\w+) = \{(\w+):String\}$/));
      if (!parsed || conditions.some((c) => !c)) return refuse(`unmodelled statement: ${sql.slice(0, 80)}`);
      const keep = rows(parsed[1]!).filter((r) => !conditions.every((c) => r[c![1]!] === params[c![2]!]));
      tables[parsed[1]!] = keep;
      return new Response("");
    }

    const is = (statement: string) => norm(sql) === norm(statement);
    if (is(SQL.teamOfEmail)) {
      const mine = rows(TABLE.members)
        .filter((m) => m.email === params.email)
        .sort((a, b) => cmp(a.joined_at, b.joined_at) || cmp(a.team_id, b.team_id))[0];
      return data(mine ? [{ team_id: mine.team_id }] : []);
    }
    if (is(SQL.team)) {
      const team = rows(TABLE.teams).find((t) => t.team_id === params.team_id);
      return data(
        team ? [{ team_id: team.team_id, name: team.name, code: team.code, created_ms: millis(team.created_at) }] : [],
      );
    }
    if (is(SQL.teamOfCode)) {
      const team = rows(TABLE.teams).find((t) => t.code === params.code);
      return data(team ? [{ team_id: team.team_id }] : []);
    }
    if (is(SQL.members))
      return data(
        rows(TABLE.members)
          .filter((m) => m.team_id === params.team_id)
          .sort((a, b) => cmp(a.joined_at, b.joined_at) || cmp(a.email, b.email))
          .map((m) => ({ email: m.email, name: m.name, joined_ms: millis(m.joined_at) })),
      );

    if (is(DRAFT_SQL.list) || is(DRAFT_SQL.one)) {
      // FINAL on a ReplacingMergeTree(version): the highest version per (team, dataset, draft).
      const newest = new Map<string, Row>();
      for (const r of rows(TABLE.drafts))
        if (
          r.team_id === params.team_id &&
          r.dataset === params.dataset &&
          (!params.draft_id || r.draft_id === params.draft_id)
        ) {
          const was = newest.get(String(r.draft_id));
          if (!was || Number(r.version) > Number(was.version)) newest.set(String(r.draft_id), r);
        }
      return data(
        [...newest.values()]
          .sort((a, b) => cmp(a.draft_id, b.draft_id))
          // ClickHouse sends UInt64 as a JSON string.
          .map((r) => ({ ...r, version: String(r.version) })),
      );
    }
    if (sql.startsWith("SELECT count()")) return data([{ n: String(opts.lines ?? 3) }]);
    const ofDataset = (table: string) =>
      rows(table).filter((r) => r.team_id === params.team_id && r.dataset_id === params.dataset_id);
    if (sql.startsWith("SELECT ledger_columns"))
      return data(
        ofDataset(TABLE.datasets).map((d) => ({
          ledger_columns: d.ledger_columns ?? [],
          ledger_roles: d.ledger_roles ?? "{}",
          rows: String((d.rows as number | undefined) ?? 0),
        })),
      );
    // The ledger as the free ledger's CSV (open.ts): the fake answers with the text the test gives.
    if (sql.endsWith("FORMAT CSVWithNames")) return new Response(opts.exported ?? "");
    if (sql.startsWith("SELECT path, meta"))
      return data(ofDataset(TABLE.tables).map(({ path, meta, columns, rows }) => ({ path, meta, columns, rows })));
    if (sql.startsWith("SELECT path, markdown"))
      return data(ofDataset(TABLE.documents).map(({ path, markdown }) => ({ path, markdown })));
    if (sql.startsWith("SELECT created_by")) {
      const found = rows(TABLE.datasets).find(
        (d) => d.team_id === params.team_id && d.dataset_id === params.dataset_id,
      );
      return data(found ? [{ created_by: found.created_by }] : []);
    }
    if (sql.startsWith("SELECT dataset_id")) {
      if (opts.listed) return data(opts.listed);
      return data(
        rows(TABLE.datasets)
          .filter((d) => d.team_id === params.team_id)
          .sort((a, b) => cmp(b.created_at, a.created_at) || cmp(a.dataset_id, b.dataset_id))
          .map((d) => ({
            ...d,
            created_ms: millis(d.created_at),
            // ClickHouse sends UInt64 as a JSON string.
            rows: String((d.rows as number | undefined) ?? 0),
            tables: d.tables ?? 0,
            documents: d.documents ?? 0,
            bytes: String((d.bytes as number | undefined) ?? 0),
            sources: d.sources ?? "[]",
            checks: d.checks ?? "[]",
          })),
      );
    }
    return refuse(`unmodelled statement: ${sql.slice(0, 80)}`);
  }

  const http: CloudHttp = async (url, init) => {
    const body = init.body as string | Uint8Array;
    const params: Record<string, string> = {};
    for (const [k, v] of url.searchParams) if (k.startsWith("param_")) params[k.slice("param_".length)] = v;
    const call: Call = {
      sql: (url.searchParams.get("query") ?? (typeof body === "string" ? body : "")).trim(),
      params,
      url,
      headers: init.headers as Record<string, string>,
      body,
    };
    calls.push(call);
    const failure = opts.fail?.(call);
    if (failure) return new Response(`${failure}\nmore detail on a second line`, { status: 500 });
    return answer(call);
  };

  const connect = () => new Cloud({ url: "https://example.invalid:8443", user: "u", password: "p" }, http);
  return { cloud: connect(), connect, calls, tables };
}

/** The statements of the calls, one short label each: `CREATE`, `INSERT <table>`, `DELETE <table>`, `SELECT`. */
export function labels(calls: Call[]): string[] {
  return calls.map((c) => {
    const insert = c.sql.match(/^INSERT INTO (\S+)/);
    if (insert) return `INSERT ${insert[1]}`;
    const del = c.sql.match(/^DELETE FROM (\S+)/);
    if (del) return `DELETE ${del[1]}`;
    return c.sql.split(" ")[0]!;
  });
}
