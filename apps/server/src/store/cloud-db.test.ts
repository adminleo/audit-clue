import { expect, test } from "bun:test";
import { loadConfig } from "../config.ts";
import { cloudDb, paramValue, sqlIdentifier, type CloudHttp } from "./cloud-db.ts";

/** The error a promise rejects with (the test fails if it resolves). */
async function rejection(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("expected a rejection");
}

const env = { CLICKHOUSE_URL: "https://ch.example:8443", CLICKHOUSE_USER: "u", CLICKHOUSE_PASSWORD: "p" };

function fakeHttp(reply: (url: URL, body: string) => unknown = () => ({ data: [] })) {
  const calls: { url: URL; init: RequestInit; body: string }[] = [];
  const http: CloudHttp = async (url, init) => {
    const body = typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body as Uint8Array);
    calls.push({ url, init, body });
    return Response.json(reply(url, body));
  };
  return { http, calls };
}

test("one database per dataset from cloudDatabase(), dev and production apart, created on open", async () => {
  const { http, calls } = fakeHttp();
  await cloudDb(loadConfig("local-acme-2", env), http);
  expect(calls[0]!.body).toBe("CREATE DATABASE IF NOT EXISTS audit_clue_dev_local_acme_2");
  await cloudDb(loadConfig("final", { ...env, AUDIT_CLUE_ENV: "production" }), http);
  expect(calls.at(-1)!.body).toBe("CREATE DATABASE IF NOT EXISTS audit_clue_final");
  expect(calls[0]!.url.searchParams.has("database")).toBe(false);
});

test("queries bind parameters server-side and run in the dataset's database", async () => {
  const { http, calls } = fakeHttp(() => ({ data: [{ n: "1" }] }));
  const db = await cloudDb(loadConfig("final", env), http);
  const rows = await db.rows("SELECT {ids:Array(String)} AS x, {k:UInt32}", { ids: ["a", "o'b"], k: 3 });
  const q = calls.at(-1)!;
  expect(rows).toEqual([{ n: "1" }]);
  expect(q.url.searchParams.get("database")).toBe("audit_clue_dev_final");
  expect(q.url.searchParams.get("param_ids")).toBe("['a','o\\'b']");
  expect(q.url.searchParams.get("param_k")).toBe("3");
  expect(q.body).not.toContain("o'b");
  expect(await db.hasTable("ledger")).toBe(true);
  expect(db.readsLocalFiles).toBe(false);
});

test("inserts send rows as the body, never in the SQL", async () => {
  const { http, calls } = fakeHttp();
  const db = await cloudDb(loadConfig("final", env), http);
  await db.insertJson("llm_calls", [{ a: 1 }, { a: 2 }]);
  expect(calls.at(-1)!.url.searchParams.get("query")).toBe("INSERT INTO llm_calls FORMAT JSONEachRow");
  expect(calls.at(-1)!.body).toBe('{"a":1}\n{"a":2}');
  await db.insertBody!(
    "INSERT INTO ledger SELECT * FROM input('a String') FORMAT CSVWithNames",
    Bun.gzipSync("a\n1\n"),
    {
      gzip: true,
    },
  );
  expect((calls.at(-1)!.init.headers as Record<string, string>)["Content-Encoding"]).toBe("gzip");
});

test("errors carry ClickHouse's first line, not the credentials", async () => {
  const http: CloudHttp = async () => new Response("Code: 60. Unknown table\nstack…", { status: 404 });
  expect(await rejection(cloudDb(loadConfig("final", env), http))).toContain(
    "ClickHouse Cloud HTTP 404: Code: 60. Unknown table",
  );
});

test("array parameters use ClickHouse literals", () => {
  expect(paramValue([1, 2])).toBe("[1,2]");
  expect(paramValue("x")).toBe("x");
});

test("table and database names are checked before they reach SQL", async () => {
  expect(sqlIdentifier("llm_calls")).toBe("llm_calls");
  for (const bad of ["x; DROP TABLE ledger", "other.ledger", "a-b", "../x", "", "`t`"])
    expect(() => sqlIdentifier(bad)).toThrow("unsafe");
  const { http, calls } = fakeHttp();
  const db = await cloudDb(loadConfig("final", env), http);
  const sent = calls.length;
  expect(await rejection(db.insertJson("t FORMAT CSV; DROP TABLE ledger", [{ a: 1 }]))).toContain("unsafe table");
  expect(await rejection(db.insertCsv("other.ledger", new Uint8Array()))).toContain("unsafe table");
  expect(calls.length).toBe(sent);
  expect(
    await rejection(cloudDb(loadConfig("final", { ...env, CLICKHOUSE_DATABASE_PREFIX: "x; DROP DATABASE y" }), http)),
  ).toContain("unsafe database");
});
