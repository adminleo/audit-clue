import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cloud, type CloudHttp } from "../cloud.ts";
import { loadConfig } from "../config.ts";
import { PbcClient } from "./client.ts";
import { REQUEST_TABLE, SharedRequests } from "./shared.ts";

/** A ClickHouse Cloud stand-in for the two request tables: ReplacingMergeTree keys, FINAL reads, datasets apart. */
function fakeCloud() {
  const log = new Map<string, Record<string, string>>();
  const responses = new Map<string, Record<string, string>>();
  const http: CloudHttp = async (url, init) => {
    const query = url.searchParams.get("query");
    const body = typeof init.body === "string" ? init.body : "";
    if (
      query?.startsWith(`INSERT INTO ${REQUEST_TABLE.log} `) ||
      query?.startsWith(`INSERT INTO ${REQUEST_TABLE.responses} `)
    ) {
      for (const line of body.split("\n").filter(Boolean)) {
        const row = JSON.parse(line) as Record<string, string>;
        if (query.includes(REQUEST_TABLE.log)) log.set(`${row.dataset}|${row.entry_key}`, row);
        else responses.set(`${row.dataset}|${row.tx_id}`, row);
      }
      return new Response("");
    }
    const sql = query ?? body;
    if (sql.startsWith("CREATE")) return new Response("");
    const dataset = url.searchParams.get("param_dataset");
    if (sql.startsWith(`SELECT entry FROM ${REQUEST_TABLE.log}`))
      return Response.json({
        data: [...log.values()]
          .filter((r) => r.dataset === dataset)
          .sort((a, b) => a.ts!.localeCompare(b.ts!))
          .map((r) => ({ entry: r.entry })),
      });
    if (sql.startsWith(`SELECT tx_id, response FROM ${REQUEST_TABLE.responses}`))
      return Response.json({
        data: [...responses.values()]
          .filter((r) => r.dataset === dataset)
          .map(({ tx_id, response }) => ({ tx_id, response })),
      });
    return new Response(`unmodelled statement: ${sql}`, { status: 500 });
  };
  return { cloud: new Cloud({ url: "https://example.invalid:8443", user: "u", password: "p" }, http), log, responses };
}

/** One teammate's local app: its own folders, the shared cloud, and an API that answers every request. */
function teammate(cloud: Cloud, dataset: "practice" | "final" = "practice") {
  const root = mkdtempSync(join(tmpdir(), "pbc-shared-"));
  const env = {
    AUDIT_CLUE_TOKEN: "t",
    AUDIT_CLUE_BASE_URL: "http://t",
    AUDIT_CLUE_DRY_RUN: "0",
    AUDIT_CLUE_BUDGET_PRACTICE: "5",
    AUDIT_CLUE_BUDGET_FINAL: "5",
  };
  const calls: string[][] = [];
  const http = (async (url: string, init: RequestInit) => {
    if (url.endsWith("/usage")) return Response.json({ metered_units: 0 });
    const ids: string[] = JSON.parse(init.body as string).transaction_ids;
    calls.push(ids);
    return Response.json({
      request_id: "r1",
      documents: ids.map((i) => ({
        document_id: `D-${i}`,
        filename: "po.pdf",
        content_type: "application/pdf",
        download_path: "/x",
      })),
      unavailable: [],
      metered: { transaction_units: ids.length },
    });
  }) as typeof fetch;
  const client = new PbcClient(loadConfig(dataset, env, root), http, new SharedRequests(cloud, dataset));
  return { client, calls };
}

const settle = () => new Promise((r) => setTimeout(r, 20));

test("a request one teammate sends reaches the other's cache, log and budget, once", async () => {
  const { cloud } = fakeCloud();
  const a = teammate(cloud);
  const b = teammate(cloud);
  expect((await a.client.request(["GJ-2025-0000101"], "who approved this payment")).mode).toBe("live");
  await settle();

  expect(await b.client.syncShared()).toEqual({ entries: 1, responses: 1 });
  expect(b.client.cached("GJ-2025-0000101")?.documents?.[0]?.document_id).toBe("D-GJ-2025-0000101");
  expect(b.client.unitsUsed()).toBe(1);
  expect(b.client.requestedIds()).toEqual(new Set(["GJ-2025-0000101"]));
  // Already here: nothing is added twice.
  expect(await b.client.syncShared()).toEqual({ entries: 0, responses: 0 });
  // The other teammate never asks for it again: it is answered from the shared cache, no unit spent.
  expect((await b.client.request(["GJ-2025-0000101"], "same entry from the other app")).mode).toBe("cache_hit");
  expect(b.calls).toHaveLength(0);
});

test("datasets stay apart, and nothing already on this machine is changed", async () => {
  const { cloud } = fakeCloud();
  const a = teammate(cloud);
  const onFinal = teammate(cloud, "final");
  await a.client.request(["GJ-2025-0000202"], "practice request only");
  await settle();
  expect(await onFinal.client.syncShared()).toEqual({ entries: 0, responses: 0 });
  expect(onFinal.client.cachedIds()).toEqual([]);

  // A's own request comes back from the cloud too: it is already in A's log and cache.
  expect(await a.client.syncShared()).toEqual({ entries: 0, responses: 0 });
  expect(a.client.unitsUsed()).toBe(1);
});

test("requests sent before sharing are uploaded by the next sync", async () => {
  const { cloud, log } = fakeCloud();
  const down = new Cloud(
    { url: "https://example.invalid:8443", user: "u", password: "p" },
    async () => new Response("down", { status: 503 }),
  );
  const root = teammate(down);
  await root.client.request(["GJ-2025-0000404"], "sent while the cloud was down");
  await settle();
  expect(log.size).toBe(0);
  // The same machine, now connected: its earlier request goes up and a teammate gets it.
  const again = new PbcClient(root.client.cfg, fetch, new SharedRequests(cloud, "practice"));
  expect(await again.syncShared()).toEqual({ entries: 0, responses: 0 });
  expect(log.size).toBe(1);
  const b = teammate(cloud);
  expect(await b.client.syncShared()).toEqual({ entries: 1, responses: 1 });
});

test("a failed upload never fails the request", async () => {
  const broken = new Cloud(
    { url: "https://example.invalid:8443", user: "u", password: "p" },
    async () => new Response("Code: 516. Authentication failed", { status: 500 }),
  );
  const a = teammate(broken);
  expect((await a.client.request(["GJ-2025-0000303"], "request while the cloud is down")).mode).toBe("live");
  expect(a.client.cached("GJ-2025-0000303")).not.toBeNull();
});
