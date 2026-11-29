import { expect, test } from "bun:test";
import { loadConfig } from "../config.ts";
import { cloudDatabase, cloudDb, paramValue, type CloudHttp } from "./cloud-db.ts";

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

test("one database per dataset, created on open", async () => {
  const { http, calls } = fakeHttp();
  await cloudDb(loadConfig("local-acme-2", env), http);
  expect(cloudDatabase("local-acme-2")).toBe("audit_clue_local_acme_2");
  expect(calls[0]!.body).toBe("CREATE DATABASE IF NOT EXISTS audit_clue_local_acme_2");
  expect(calls[0]!.url.searchParams.has("database")).toBe(false);
});

test("queries bind parameters server-side and run in the dataset's database", async () => {
  const { http, calls } = fakeHttp(() => ({ data: [{ n: "1" }] }));
  const db = await cloudDb(loadConfig("final", env), http);
  const rows = await db.rows("SELECT {ids:Array(String)} AS x, {k:UInt32}", { ids: ["a", "o'b"], k: 3 });
  const q = calls.at(-1)!;
  expect(rows).toEqual([{ n: "1" }]);
  expect(q.url.searchParams.get("database")).toBe("audit_clue_final");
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
  await expect(cloudDb(loadConfig("final", env), http)).rejects.toThrow(
    "ClickHouse Cloud HTTP 404: Code: 60. Unknown table",
  );
});

test("array parameters use ClickHouse literals", () => {
  expect(paramValue([1, 2])).toBe("[1,2]");
  expect(paramValue("x")).toBe("x");
});
