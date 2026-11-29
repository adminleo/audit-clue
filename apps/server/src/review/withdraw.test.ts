import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccusationDraft } from "@audit-clue/contracts";
import { Cloud, type CloudHttp } from "../cloud.ts";
import { loadConfig } from "../config.ts";
import { setWithdrawal, SharedWithdrawals, syncWithdrawals, WITHDRAWALS_TABLE, withWithdrawals } from "./withdraw.ts";

/** ClickHouse Cloud stand-in for the withdrawals table: latest `at` per (dataset, draft) wins, datasets apart. */
function fakeCloud() {
  const rows = new Map<string, Record<string, string | number>>();
  const http: CloudHttp = async (url, init) => {
    const query = url.searchParams.get("query");
    const body = typeof init.body === "string" ? init.body : "";
    if (query?.startsWith(`INSERT INTO ${WITHDRAWALS_TABLE} `)) {
      for (const line of body.split("\n").filter(Boolean)) {
        const r = JSON.parse(line) as Record<string, string | number>;
        const key = `${r.dataset}|${r.draft_id}`;
        const had = rows.get(key);
        if (!had || String(had.at) <= String(r.at)) rows.set(key, r);
      }
      return new Response("");
    }
    if (body.startsWith("CREATE")) return new Response("");
    if (body.startsWith("SELECT draft_id")) {
      const dataset = url.searchParams.get("param_dataset");
      return Response.json({ data: [...rows.values()].filter((r) => r.dataset === dataset) });
    }
    return new Response(`unmodelled: ${body}`, { status: 500 });
  };
  return { cloud: new Cloud({ url: "https://example.invalid:8443", user: "u", password: "p" }, http), rows };
}

const cfgOf = () => loadConfig("practice", {}, mkdtempSync(join(tmpdir(), "withdraw-")));
const draft = { draft_id: "d-1", person_id: "x-1", name: "Ada Example", status: "ready" } as AccusationDraft;

test("a withdrawn draft says who, when and why; restoring it takes the status back", async () => {
  const cfg = cfgOf();
  expect(withWithdrawals(cfg, [draft])[0]!.status).toBe("ready");
  await setWithdrawal(cfg, null, "d-1", { withdrawn: true, reason: "Another lead is stronger", by: "Auditor A" });
  const out = withWithdrawals(cfg, [draft])[0]!;
  expect(out.status).toBe("withdrawn");
  expect(out.withdrawal).toMatchObject({ by: "Auditor A", reason: "Another lead is stronger" });
  await setWithdrawal(cfg, null, "d-1", { withdrawn: false, reason: "Restored", by: "Auditor A" });
  expect(withWithdrawals(cfg, [draft])[0]!.status).toBe("ready");
});

test("a withdrawal in one app reaches every app; datasets stay apart", async () => {
  const { cloud } = fakeCloud();
  const a = cfgOf();
  const b = cfgOf();
  await setWithdrawal(a, new SharedWithdrawals(cloud, "practice"), "d-1", {
    withdrawn: true,
    reason: "Proof no longer holds",
    by: "Auditor A",
  });
  expect(await syncWithdrawals(b, new SharedWithdrawals(cloud, "practice"))).toBe(1);
  expect(withWithdrawals(b, [draft])[0]!.status).toBe("withdrawn");
  expect(await syncWithdrawals(b, new SharedWithdrawals(cloud, "practice"))).toBe(0);
  const onFinal = loadConfig("final", {}, mkdtempSync(join(tmpdir(), "withdraw-")));
  expect(await syncWithdrawals(onFinal, new SharedWithdrawals(cloud, "final"))).toBe(0);
});

test("the later call wins, and a call made while offline goes up with the next sync", async () => {
  const { cloud, rows } = fakeCloud();
  const a = cfgOf();
  const b = cfgOf();
  // A withdraws offline; B, connected, never saw it.
  await setWithdrawal(a, null, "d-1", { withdrawn: true, reason: "Another lead is stronger", by: "Auditor A" });
  expect(rows.size).toBe(0);
  await syncWithdrawals(a, new SharedWithdrawals(cloud, "practice"));
  expect(rows.size).toBe(1);
  // B restores it later: that later call reaches A.
  await syncWithdrawals(b, new SharedWithdrawals(cloud, "practice"));
  await new Promise((r) => setTimeout(r, 5));
  await setWithdrawal(b, new SharedWithdrawals(cloud, "practice"), "d-1", {
    withdrawn: false,
    reason: "Restored",
    by: "Auditor B",
  });
  await syncWithdrawals(a, new SharedWithdrawals(cloud, "practice"));
  expect(withWithdrawals(a, [draft])[0]!.status).toBe("ready");
});
