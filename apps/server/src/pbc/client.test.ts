import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { PbcClient } from "./client.ts";
import { PbcRequestBody, WbSendBody } from "@audit-clue/contracts";

function make({ dryRun = false, budget = 3, teamUnits = 0 as number | null } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pbc-"));
  const env = {
    AUDIT_CLUE_TOKEN: "t",
    AUDIT_CLUE_BASE_URL: "http://t",
    AUDIT_CLUE_DRY_RUN: dryRun ? "1" : "0",
    AUDIT_CLUE_BUDGET_PRACTICE: String(budget),
  };
  const calls: string[][] = [];
  const http = (async (url: string, init: RequestInit) => {
    if (url.endsWith("/api/practice/usage")) {
      if (teamUnits === null) return new Response("down", { status: 503 });
      return Response.json({ metered_units: teamUnits + calls.flat().length });
    }
    const ids: string[] = JSON.parse(init.body as string).transaction_ids;
    calls.push(ids);
    return Response.json({
      request_id: "r1",
      documents: ids.map((i) => ({
        document_id: `D-${i}`,
        filename: "a.pdf",
        content_type: "application/pdf",
        download_path: "/x",
      })),
      unavailable: [],
      metered: { transaction_units: ids.length },
    });
  }) as typeof fetch;
  return { client: new PbcClient(loadConfig("practice", env, root), http), calls };
}

test("cache, repeat, budget", async () => {
  const { client, calls } = make();
  expect((await client.request(["GJ-2025-0000001"], "first look at lead")).mode).toBe("live");
  expect((await client.request(["GJ-2025-0000001"], "same id again")).mode).toBe("cache_hit");
  expect((await client.request(["GJ-2025-0000001", "GJ-2025-0000002"], "mixed request")).mode).toBe("blocked_repeat");
  expect((await client.request(["GJ-2025-0000003", "GJ-2025-0000004", "GJ-2025-0000005"], "too many units")).mode).toBe(
    "blocked_budget",
  );
  expect(calls).toHaveLength(1);
  expect(client.unitsUsed()).toBe(1);
  expect(client.receivedDocumentIds()).toEqual(new Set(["D-GJ-2025-0000001"]));
});

test("concurrent requests for the same ID spend one unit", async () => {
  const { client, calls } = make();
  const modes = await Promise.all([
    client.request(["GJ-2025-0000007"], "parallel request a"),
    client.request(["GJ-2025-0000007"], "parallel request b"),
  ]);
  expect(modes.map((m) => m.mode)).toEqual(["live", "cache_hit"]);
  expect(calls).toHaveLength(1);
});

test("both send routes require explicit approval and enforce the reviewed dataset, mode, entries and cost", async () => {
  const tx_ids = ["GJ-2025-0000001"];
  const approval = { confirm: true as const, dataset: "practice", dry_run: false, tx_ids, max_units: 1 };
  const reason = "Identify who approved the payment";
  expect(PbcRequestBody.safeParse({ tx_ids, reason }).success).toBe(false);
  expect(WbSendBody.safeParse({ confirm: true }).success).toBe(false);
  const { client, calls } = make();
  for (const change of [{ dataset: "final" }, { dry_run: true }, { tx_ids: ["GJ-2025-0000002"] }, { max_units: 0 }]) {
    const rejected = await client
      .request(tx_ids, reason, null, { ...approval, ...change })
      .catch((err: Error) => err.message);
    expect(rejected).toContain("Review the entries");
  }
  expect(calls).toHaveLength(0);
  const attempts = await Promise.all([
    client.request(tx_ids, reason, null, approval),
    client.request(tx_ids, reason, null, approval),
  ]);
  expect(attempts.map((entry) => entry.mode)).toEqual(["live", "cache_hit"]);
  expect(calls).toHaveLength(1);
});

test("dry run sends nothing", async () => {
  const { client, calls } = make({ dryRun: true });
  expect((await client.request(["GJ-2025-0000009"], "dry run check")).mode).toBe("dry_run");
  expect(calls).toEqual([]);
  expect(client.unitsUsed()).toBe(0);
});

test("units the team spent elsewhere count against the budget", async () => {
  const { client, calls } = make({ budget: 3, teamUnits: 2 });
  expect((await client.request(["GJ-2025-0000011"], "fits the team budget")).mode).toBe("live");
  const blocked = await client.request(["GJ-2025-0000012"], "team budget is spent");
  expect(blocked.mode).toBe("blocked_budget");
  expect(blocked.error).toContain("used by the team");
  expect(calls).toHaveLength(1);
});

test("no live request when team usage cannot be read", async () => {
  const { client, calls } = make({ teamUnits: null });
  const entry = await client.request(["GJ-2025-0000013"], "usage endpoint is down");
  expect(entry.mode).toBe("blocked_budget");
  expect(entry.error).toContain("team usage unavailable");
  expect(calls).toEqual([]);
});

test("a local dataset answers from its own folder and never calls the network", async () => {
  const root = mkdtempSync(join(tmpdir(), "pbc-local-"));
  const cfg = loadConfig("local-acme", {}, root);
  const docs = join(cfg.dataDir, "pbc", "GJ-2025-0000021");
  mkdirSync(docs, { recursive: true });
  writeFileSync(join(docs, "invoice.html"), "<p>Invoice INV-1</p>");
  const calls: string[] = [];
  const client = new PbcClient(cfg, (async (url: string) => {
    calls.push(url);
    return new Response("no", { status: 500 });
  }) as unknown as typeof fetch);

  const entry = await client.request(["GJ-2025-0000021", "GJ-2025-0000022"], "local intake check");
  expect(entry.mode).toBe("live");
  expect(entry.document_ids).toEqual(["GJ-2025-0000021-1"]);
  expect(entry.unavailable.map((u) => u.reference)).toEqual(["GJ-2025-0000022"]);
  const doc = client.cachedResponses()[0]!.documents![0]!;
  expect(readFileSync(await client.download(doc), "utf8")).toBe("<p>Invoice INV-1</p>");
  expect(calls).toEqual([]);
});
