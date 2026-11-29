import { describe, expect, test } from "bun:test";
import { gzipSync } from "node:zlib";
import { AuthError } from "../auth/routes.ts";
import {
  datasetUploader,
  deleteDataset,
  deleteTeamData,
  ledgerInsertSql,
  listDatasets,
  parseUpload,
  storeDataset,
} from "./datasets.ts";
import { type Call, fakeCloud, labels } from "./fake-cloud.ts";
import { TABLE } from "./schema.ts";

const USER = { email: "ada@example.org", name: "Ada Tester" };
const TEAM = "t-0123456789ab";
const CSV = 'date,payee,amount\n2026-01-01,Acme,10.00\n2026-01-02,"Bolt, Inc",20.50\n2026-01-03,Cog,5.00\n';

const meta = (over: Record<string, unknown> = {}) => ({
  name: "  Q1 ledger  ",
  sources: [{ name: "ledger.csv", size: 123, kind: "ledger" }],
  ledger: {
    sourceColumns: ["Date", "Payee", "Amount"],
    columns: ["date", "payee", "amount"],
    stats: { rows: 3 },
    checks: [{ level: "ok", text: "3 rows read" }],
  },
  checks: [
    { level: "warn", text: "1 file skipped" },
    { level: "ok", text: "3 rows read" },
  ],
  skipped: [{ path: "x.bin", reason: "unknown format" }],
  ...over,
});
const TABLES = [
  { path: "hr/staff.csv", title: "Staff", meta: [["source", "hr"]], columns: ["id", "name"], rows: [["1", "Ada"]] },
  { path: "hr/pay.csv", meta: [], columns: ["id"], rows: [] },
];
const DOCUMENTS = [
  { path: "policy.pdf", title: "Policy", format: "pdf", method: "docling", pages: 3, markdown: "# Policy" },
  { path: "scan.png", format: "png", method: "ocr", markdown: "scanned" },
];

function upload(over: { meta?: unknown; ledger?: Uint8Array | null; tables?: unknown; documents?: unknown } = {}) {
  const ledger = over.ledger === undefined ? new Uint8Array(gzipSync(CSV)) : over.ledger;
  const metaJson = JSON.stringify(over.meta ?? meta(ledger ? {} : { ledger: null }));
  return parseUpload({
    meta: metaJson,
    tables: JSON.stringify(over.tables ?? TABLES),
    documents: JSON.stringify(over.documents ?? DOCUMENTS),
    ledger,
  });
}

const sent = (calls: Call[]) => calls.filter((c) => !/^(CREATE|ALTER)\b/.test(c.sql));

describe("ledger insert SQL", () => {
  test("is built from the column count only", () => {
    expect(ledgerInsertSql(3)).toBe(
      "INSERT INTO audit_clue_teams.ledger_lines SELECT {team_id:String}, {dataset_id:String}, " +
        "rowNumberInAllBlocks() + 1, [c1, c2, c3] FROM input('c1 String, c2 String, c3 String') FORMAT CSVWithNames",
    );
    expect(ledgerInsertSql(1)).toContain("[c1] FROM input('c1 String')");
  });
});

describe("storeDataset", () => {
  test("writes ledger_lines, record_tables, documents, then the datasets row", async () => {
    const { cloud, calls } = fakeCloud({ lines: 3 });
    const stored = await storeDataset(cloud, { teamId: TEAM, user: USER, upload: upload(), env: "test" });
    expect(labels(sent(calls))).toEqual([
      `INSERT ${TABLE.ledger}`,
      "SELECT",
      `INSERT ${TABLE.tables}`,
      `INSERT ${TABLE.documents}`,
      `INSERT ${TABLE.datasets}`,
    ]);
    // The database and its seven tables are created first, once per process and client.
    const creates = calls.filter((c) => c.sql.startsWith("CREATE"));
    expect(creates.map((c) => c.sql.split("\n")[0])).toEqual([
      "CREATE DATABASE IF NOT EXISTS audit_clue_teams",
      `CREATE TABLE IF NOT EXISTS ${TABLE.teams} (`,
      `CREATE TABLE IF NOT EXISTS ${TABLE.members} (`,
      `CREATE TABLE IF NOT EXISTS ${TABLE.datasets} (`,
      `CREATE TABLE IF NOT EXISTS ${TABLE.ledger} (`,
      `CREATE TABLE IF NOT EXISTS ${TABLE.tables} (`,
      `CREATE TABLE IF NOT EXISTS ${TABLE.documents} (`,
      `CREATE TABLE IF NOT EXISTS ${TABLE.drafts} (`,
    ]);
    expect(labels(calls.slice(0, 8))).toEqual(Array(8).fill("CREATE"));
    for (const call of creates.slice(1, -1)) expect(call.sql).toMatch(/ENGINE = MergeTree ORDER BY \(?team_id[,)]?/);
    // Drafts keep one row per change; the newest version wins (teams/drafts.ts).
    expect(creates.at(-1)!.sql).toMatch(
      /ENGINE = ReplacingMergeTree\(version\) ORDER BY \(team_id, dataset, draft_id\)/,
    );
    expect(creates[1]!.sql).toContain("team_id String, name String, code String, created_at DateTime64(3, 'UTC')");
    expect(creates[2]!.sql).toContain("team_id String, email String, name String, joined_at DateTime64(3, 'UTC')");
    expect(creates[2]!.sql).toEndWith("ENGINE = MergeTree ORDER BY (team_id, email)");

    expect(stored).toMatchObject({
      name: "Q1 ledger",
      created_by: USER,
      rows: 3,
      tables: 2,
      documents: 2,
      sources: [{ name: "ledger.csv", size: 123, kind: "ledger" }],
    });
    expect(stored.dataset_id).toMatch(/^d-[0-9a-f]{16}$/);
    // Ledger checks first, then the dataset's own; the same check is shown once.
    expect(stored.checks).toEqual([
      { level: "ok", text: "3 rows read" },
      { level: "warn", text: "1 file skipped" },
    ]);
  });

  test("the ledger goes in as the uploaded gzip bytes, with the ids as bound parameters", async () => {
    const { cloud, calls } = fakeCloud();
    const up = upload();
    const stored = await storeDataset(cloud, { teamId: TEAM, user: USER, upload: up });
    const call = calls.find((c) => c.sql.startsWith(`INSERT INTO ${TABLE.ledger}`))!;
    expect(call.headers["Content-Encoding"]).toBe("gzip");
    expect(call.headers.Authorization).toStartWith("Basic ");
    expect(call.body).toBe(up.ledger!);
    expect(call.sql).toBe(ledgerInsertSql(3));
    expect(call.params).toEqual({ team_id: TEAM, dataset_id: stored.dataset_id });
    expect(call.url.searchParams.get("input_format_with_names_use_header")).toBe("0");
    expect(call.url.searchParams.get("input_format_parallel_parsing")).toBe("0");
    // The count that becomes `rows` is a bound query too.
    const count = calls.find((c) => c.sql.startsWith("SELECT count()"))!;
    expect(count.params).toEqual({ team_id: TEAM, dataset_id: stored.dataset_id });
    expect(count.sql).not.toContain(TEAM);
  });

  test("no user text is ever part of the SQL; it is bound or sent as row data", async () => {
    const evil = "x'; DROP TABLE audit_clue_teams.datasets; --";
    const { cloud, calls } = fakeCloud();
    const up = upload({
      meta: meta({ name: evil, sources: [{ name: evil, size: 1, kind: evil }] }),
      tables: [{ path: evil, title: evil, meta: [[evil, evil]], columns: [evil], rows: [[evil]] }],
      documents: [{ path: evil, title: evil, format: evil, method: "ocr", markdown: evil }],
    });
    await storeDataset(cloud, { teamId: evil, user: { email: evil, name: evil }, upload: up });
    await listDatasets(cloud, evil);
    await datasetUploader(cloud, evil, evil);
    await deleteDataset(cloud, evil, evil);
    await deleteTeamData(cloud, evil);
    for (const call of calls) expect(call.sql).not.toContain("DROP TABLE");
    expect(calls.some((c) => c.params.team_id === evil)).toBe(true);
    const row = calls.find((c) => c.sql.startsWith(`INSERT INTO ${TABLE.datasets}`))!;
    expect(row.sql).toBe(`INSERT INTO ${TABLE.datasets} FORMAT JSONEachRow`);
    expect(JSON.parse(row.body as string)).toMatchObject({ team_id: evil, name: evil, created_by_name: evil });
  });

  test("record tables and documents are one JSON row each; the datasets row carries the counts", async () => {
    const { cloud, calls } = fakeCloud({ lines: 3 });
    const up = upload();
    const stored = await storeDataset(cloud, { teamId: TEAM, user: USER, upload: up, env: "test" });
    const ids = { team_id: TEAM, dataset_id: stored.dataset_id };
    const rowsOf = (table: string) =>
      (calls.find((c) => c.sql === `INSERT INTO ${table} FORMAT JSONEachRow`)!.body as string)
        .split("\n")
        .map((l) => JSON.parse(l));
    expect(rowsOf(TABLE.tables)).toEqual([
      {
        ...ids,
        path: "hr/staff.csv",
        title: "Staff",
        meta: [["source", "hr"]],
        columns: ["id", "name"],
        rows: [["1", "Ada"]],
      },
      { ...ids, path: "hr/pay.csv", title: "", meta: [], columns: ["id"], rows: [] },
    ]);
    expect(rowsOf(TABLE.documents)).toEqual([
      { ...ids, path: "policy.pdf", title: "Policy", format: "pdf", method: "docling", pages: 3, markdown: "# Policy" },
      { ...ids, path: "scan.png", title: "", format: "png", method: "ocr", pages: 0, markdown: "scanned" },
    ]);
    const [row] = rowsOf(TABLE.datasets);
    expect(row.created_at).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}$/);
    expect(row).toMatchObject({
      ...ids,
      name: "Q1 ledger",
      created_by: "ada@example.org",
      created_by_name: "Ada Tester",
      env: "test",
      ledger_columns: ["date", "payee", "amount"],
      ledger_source_columns: ["Date", "Payee", "Amount"],
      rows: 3,
      tables: 2,
      documents: 2,
      bytes: up.bytes,
    });
    expect(JSON.parse(row.stats)).toEqual({ rows: 3 });
    expect(JSON.parse(row.skipped)).toEqual([{ path: "x.bin", reason: "unknown format" }]);
    expect(JSON.parse(row.sources)).toEqual([{ name: "ledger.csv", size: 123, kind: "ledger" }]);
  });

  test("bytes are the ledger file plus the tables and documents JSON", () => {
    const ledger = new Uint8Array(gzipSync(CSV));
    const tables = JSON.stringify(TABLES);
    const documents = JSON.stringify([{ ...DOCUMENTS[0], markdown: "Zoë – ✓" }]);
    const up = parseUpload({ meta: JSON.stringify(meta()), tables, documents, ledger });
    const size = (s: string) => new TextEncoder().encode(s).length;
    expect(up.bytes).toBe(ledger.byteLength + size(tables) + size(documents));
  });

  test("a dataset without a ledger skips the ledger insert and has no lines", async () => {
    const { cloud, calls } = fakeCloud();
    const stored = await storeDataset(cloud, {
      teamId: TEAM,
      user: USER,
      upload: upload({ ledger: null, tables: [], documents: [] }),
    });
    expect(labels(sent(calls))).toEqual([`INSERT ${TABLE.datasets}`]);
    expect(stored).toMatchObject({ rows: 0, tables: 0, documents: 0 });
  });

  for (const failing of [TABLE.ledger, TABLE.tables, TABLE.documents, TABLE.datasets]) {
    test(`a failure writing ${failing.split(".")[1]} deletes what was written and says why`, async () => {
      const { cloud, calls } = fakeCloud({
        fail: (c) => (c.sql.startsWith(`INSERT INTO ${failing}`) ? "Code: 241. DB::Exception: memory limit" : null),
      });
      const err = await storeDataset(cloud, { teamId: TEAM, user: USER, upload: upload() }).catch((e) => e);
      expect(err).toBeInstanceOf(AuthError);
      expect(err.status).toBe(502);
      expect(err.message).toContain("The dataset was not stored");
      expect(err.message).toContain("HTTP 500: Code: 241. DB::Exception: memory limit");
      expect(err.message).not.toContain("second line");
      const datasetId = calls.find((c) => c.sql.startsWith("INSERT INTO"))!.params.dataset_id!;
      const deletes = calls.filter((c) => c.sql.startsWith("DELETE"));
      expect(labels(deletes)).toEqual([
        `DELETE ${TABLE.ledger}`,
        `DELETE ${TABLE.tables}`,
        `DELETE ${TABLE.documents}`,
        `DELETE ${TABLE.datasets}`,
      ]);
      for (const d of deletes) {
        expect(d.sql).toEndWith("WHERE team_id = {team_id:String} AND dataset_id = {dataset_id:String}");
        expect(d.params).toEqual({ team_id: TEAM, dataset_id: datasetId });
      }
      // Nothing after the failed write, and the datasets row (what lists a dataset) was not written before it.
      const order = labels(calls.slice(0, calls.indexOf(deletes[0]!)));
      expect(order.at(-1)).toBe(`INSERT ${failing}`);
      if (failing !== TABLE.datasets) expect(order).not.toContain(`INSERT ${TABLE.datasets}`);
    });
  }

  test("a failure to clean up is reported too", async () => {
    const { cloud } = fakeCloud({
      fail: (c) =>
        c.sql.startsWith(`INSERT INTO ${TABLE.documents}`) || c.sql.startsWith("DELETE") ? "Code: 999. gone" : null,
    });
    const err = await storeDataset(cloud, { teamId: TEAM, user: USER, upload: upload() }).catch((e) => e);
    expect(err.status).toBe(502);
    expect(err.message).toContain("could not be removed");
  });

  test("a ClickHouse that cannot be set up is a 502, not an internal error", async () => {
    const { cloud } = fakeCloud({
      fail: (c) => (c.sql.startsWith("CREATE DATABASE") ? "Code: 516. Authentication failed" : null),
    });
    const err = await storeDataset(cloud, { teamId: TEAM, user: USER, upload: upload() }).catch((e) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(err.status).toBe(502);
    expect(err.message).toContain("Authentication failed");
  });
});

describe("parseUpload", () => {
  const bad = (over: Parameters<typeof upload>[0]) => {
    try {
      upload(over);
    } catch (e) {
      return e as AuthError;
    }
    throw new Error("expected a 400");
  };
  const gz = new Uint8Array(gzipSync(CSV));

  test("rejects what the contract does not allow, with plain messages", () => {
    for (const bodies of [
      { meta: meta({ name: "   " }) },
      { meta: meta({ name: "x".repeat(121) }) },
      { meta: meta({ checks: [{ level: "fatal", text: "?" }] }) },
      { meta: meta({ ledger: { sourceColumns: [], columns: [], stats: {}, checks: [] } }) },
      { meta: { name: "no sources" } },
      { tables: [{ path: "a", meta: [], columns: [], rows: [[1]] }] },
      { documents: [{ path: "a", format: "pdf", method: "tesseract", markdown: "" }] },
    ]) {
      const err = bad({ ledger: gz, ...bodies });
      expect(err.status).toBe(400);
      expect(err.message).toMatch(/^The "(meta|tables|documents)" field is not valid/);
    }
    expect(bad({ ledger: gz, meta: meta({ name: "x".repeat(121) }) }).message).toContain("at most 120 characters");
  });

  test("the name is trimmed", () => {
    expect(upload().meta.name).toBe("Q1 ledger");
  });

  test("a ledger must be present exactly when meta describes one, and be gzip", () => {
    expect(bad({ ledger: null, meta: meta() }).message).toContain("no ledger file");
    expect(bad({ ledger: gz, meta: meta({ ledger: null }) }).message).toContain("says there is no ledger");
    expect(bad({ ledger: new TextEncoder().encode(CSV) }).message).toContain("gzip-compressed");
  });

  test("JSON that is not JSON", () => {
    expect(() => parseUpload({ meta: "{", tables: "[]", documents: "[]", ledger: null })).toThrow(
      'The "meta" field is not valid JSON.',
    );
  });
});

describe("listing and deleting", () => {
  test("lists a team's datasets as the contract's TeamDataset, newest first as stored", async () => {
    const { cloud, calls } = fakeCloud({
      listed: [
        {
          dataset_id: "d-2",
          name: "Newer",
          created_ms: "1795000000123",
          created_by: "bob@example.org",
          created_by_name: "Bob",
          rows: "42",
          tables: 1,
          documents: 0,
          bytes: "2048",
          sources: JSON.stringify([{ name: "a.csv", size: 5, kind: "ledger" }]),
          checks: JSON.stringify([{ level: "ok", text: "fine" }]),
        },
      ],
    });
    const datasets = await listDatasets(cloud, TEAM);
    expect(datasets).toEqual([
      {
        dataset_id: "d-2",
        name: "Newer",
        created_at: new Date(1795000000123).toISOString(),
        created_by: { email: "bob@example.org", name: "Bob" },
        rows: 42,
        tables: 1,
        documents: 0,
        bytes: 2048,
        sources: [{ name: "a.csv", size: 5, kind: "ledger" }],
        checks: [{ level: "ok", text: "fine" }],
      },
    ]);
    const select = calls.find((c) => c.sql.startsWith("SELECT dataset_id"))!;
    expect(select.params).toEqual({ team_id: TEAM });
    expect(select.sql).toContain("WHERE team_id = {team_id:String} ORDER BY created_at DESC");
  });

  test("finds who uploaded a dataset, inside the team only", async () => {
    const { cloud } = fakeCloud({ datasets: [{ team_id: TEAM, dataset_id: "d-1", created_by: "eve@example.org" }] });
    expect(await datasetUploader(cloud, TEAM, "d-1")).toBe("eve@example.org");
    expect(await datasetUploader(cloud, "t-other", "d-1")).toBeNull();
    expect(await datasetUploader(cloud, TEAM, "d-2")).toBeNull();
  });

  test("deleting a dataset deletes its rows from all four tables, the datasets row last", async () => {
    const { cloud, calls } = fakeCloud();
    await deleteDataset(cloud, TEAM, "d-1");
    expect(labels(sent(calls))).toEqual([
      `DELETE ${TABLE.ledger}`,
      `DELETE ${TABLE.tables}`,
      `DELETE ${TABLE.documents}`,
      `DELETE ${TABLE.datasets}`,
    ]);
    for (const c of sent(calls)) {
      expect(c.sql).toEndWith("WHERE team_id = {team_id:String} AND dataset_id = {dataset_id:String}");
      expect(c.params).toEqual({ team_id: TEAM, dataset_id: "d-1" });
    }
  });

  test("a dissolved team loses every dataset: the same DELETE for the whole team", async () => {
    const { cloud, calls } = fakeCloud();
    await deleteTeamData(cloud, TEAM);
    expect(labels(sent(calls))).toHaveLength(4);
    for (const c of sent(calls)) {
      expect(c.sql).toEndWith("WHERE team_id = {team_id:String}");
      expect(c.params).toEqual({ team_id: TEAM });
    }
  });

  test("a failed delete is a 502 and stops before the datasets row, so it can be repeated", async () => {
    const { cloud, calls } = fakeCloud({
      fail: (c) => (c.sql.startsWith("DELETE") && c.sql.includes(TABLE.documents) ? "Code: 1. nope" : null),
    });
    const err = await deleteDataset(cloud, TEAM, "d-1").catch((e) => e);
    expect(err.status).toBe(502);
    expect(calls.some((c) => c.sql.startsWith(`DELETE FROM ${TABLE.datasets}`))).toBe(false);
  });
});
