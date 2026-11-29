import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTrail, trailPath, verifyTrail } from "../audit/trail.ts";
import { loadConfig } from "../config.ts";
import { AccuseClient, accuseGates, type GateInput, gateStatus } from "./accuse.ts";

const REASONING =
  "Approved her own supplier's invoices and changed its bank account two days before each payment, per the records.";
const draft: GateInput["draft"] = {
  draft_id: "d-1",
  person_id: "p-1",
  name: "Ada Fenwick",
  employee_id: "100200",
  transaction_ids: ["GJ-2025-0000001"],
  document_ids: ["doc-1"],
  reasoning: REASONING,
};
const ready: GateInput = {
  cfg: { env: "production", accuse: true, token: "t", dataset: "final" },
  draft,
  verdict: "proven",
  stepUp: { role: "auditor", fresh: true },
  received: new Set(["doc-1"]),
  staff: { person_id: "p-1", name: "Ada Fenwick", employee_no: "100200" },
};
const failed = (i: GateInput) =>
  accuseGates(i)
    .filter((g) => !g.ok)
    .map((g) => g.id);

test("all gates pass only for a proven, freshly released draft with received documents in production", () => {
  expect(failed(ready)).toEqual([]);
  expect(gateStatus(accuseGates(ready))).toBeNull();
});

test("(a) a laptop or a production server with the switch off never sends", () => {
  expect(failed({ ...ready, cfg: { ...ready.cfg, env: "local" } })).toEqual(["production"]);
  expect(failed({ ...ready, cfg: { ...ready.cfg, accuse: false } })).toEqual(["switch"]);
  expect(gateStatus(accuseGates({ ...ready, cfg: { ...ready.cfg, env: "local" } }))).toBe(403);
});

test("(b) only proven: strong, insufficient or no check at all are refused", () => {
  for (const verdict of ["strong", "insufficient", null] as const) {
    expect(failed({ ...ready, verdict })).toEqual(["proven"]);
    expect(gateStatus(accuseGates({ ...ready, verdict }))).toBe(409);
  }
});

test("(c) Freigeben must be fresh, for this draft, by an admin or auditor", () => {
  expect(failed({ ...ready, stepUp: { role: "auditor", fresh: false } })).toEqual(["stepup"]);
  expect(failed({ ...ready, stepUp: { role: "viewer", fresh: true } })).toEqual(["stepup"]);
  expect(gateStatus(accuseGates({ ...ready, stepUp: { role: "viewer", fresh: true } }))).toBe(403);
  expect(failed({ ...ready, stepUp: { role: "admin", fresh: true } })).toEqual([]);
});

test("(d) every cited document must have come back from a request, and at least one is cited", () => {
  expect(failed({ ...ready, received: new Set() })).toEqual(["documents"]);
  const none = accuseGates({ ...ready, draft: { ...draft, document_ids: [] } });
  expect(none.filter((g) => !g.ok).map((g) => g.id)).toEqual(["documents", "payload"]);
});

test("(e) reasoning length and the staff directory are checked", () => {
  expect(failed({ ...ready, draft: { ...draft, reasoning: "too short" } })).toEqual(["payload"]);
  expect(failed({ ...ready, draft: { ...draft, reasoning: "x".repeat(4001) } })).toEqual(["payload"]);
  expect(failed({ ...ready, staff: { ...ready.staff!, employee_no: "999" } })).toEqual(["staff"]);
  expect(failed({ ...ready, staff: null })).toEqual(["staff"]);
});

test("(f) no token, no send", () => {
  expect(failed({ ...ready, cfg: { ...ready.cfg, token: null } })).toEqual(["token"]);
});

test("a draft without documents says what is missing: the planned request", () => {
  const gates = accuseGates({ ...ready, verdict: null, draft: { ...draft, document_ids: [] } });
  expect(gates.find((g) => g.id === "proven")!.detail).toContain("needs documents");
});

function client(env: Record<string, string>, http: typeof fetch) {
  const root = mkdtempSync(join(tmpdir(), "accuse-"));
  const cfg = loadConfig("final", { AUDIT_CLUE_BASE_URL: "https://challenge.test", ...env }, root);
  return { cfg, c: new AccuseClient(cfg, http) };
}
const PROD = { AUDIT_CLUE_ENV: "production", AUDIT_CLUE_ACCUSE: "on", AUDIT_CLUE_TOKEN: "t" };

test("the client itself refuses on a laptop or with the switch off, before any network call", async () => {
  let calls = 0;
  const http = (async () => {
    calls++;
    return Response.json({});
  }) as unknown as typeof fetch;
  for (const env of [
    { AUDIT_CLUE_TOKEN: "t", AUDIT_CLUE_ACCUSE: "on" },
    { ...PROD, AUDIT_CLUE_ACCUSE: "off" },
    { ...PROD, AUDIT_CLUE_TOKEN: "" },
  ]) {
    const { c } = client(env, http);
    expect(await c.post(draft, "u").catch((e: Error) => e.message)).toContain("switched off");
    expect(await c.list().catch((e: Error) => e.message)).toContain("switched off");
    expect(await c.withdraw("acc-1", "u").catch((e: Error) => e.message)).toContain("switched off");
  }
  expect(calls).toBe(0);
});

test("a dataset that is not the challenge's (a team or local one) never sends, even in production", async () => {
  for (const dataset of ["local-team-d-0123456789abcdef", "local-acme"]) {
    const gates = accuseGates({ ...ready, cfg: { ...ready.cfg, dataset } });
    expect(failed({ ...ready, cfg: { ...ready.cfg, dataset } })).toEqual(["challenge"]);
    expect(gateStatus(gates)).toBe(403);
  }
  let calls = 0;
  const http = (async () => {
    calls++;
    return Response.json({});
  }) as unknown as typeof fetch;
  const root = mkdtempSync(join(tmpdir(), "accuse-"));
  const c = new AccuseClient(loadConfig("local-team-d-0123456789abcdef", PROD, root), http);
  expect(await c.post(draft, "u").catch((e: Error) => e.message)).toContain("not a challenge dataset");
  expect(await c.list().catch((e: Error) => e.message)).toContain("not a challenge dataset");
  expect(calls).toBe(0);
});

test("post: one idempotency key per accusation, retries on 429, logged and in the hash chain", async () => {
  const seen: { url: string; key: string | null; body: string }[] = [];
  let n = 0;
  const http = (async (url: string, init: RequestInit) => {
    seen.push({
      url,
      key: (init.headers as Record<string, string>)["Idempotency-Key"] ?? null,
      body: init.body as string,
    });
    return n++ === 0
      ? new Response("", { status: 429, headers: { "Retry-After": "0" } })
      : Response.json({ accusation_id: "acc-7" }, { status: 201 });
  }) as unknown as typeof fetch;
  const { cfg, c } = client(PROD, http);
  const res = await c.post(draft, "auditor@x");
  expect(res).toMatchObject({ status: 201, accusation_id: "acc-7" });
  expect(seen).toHaveLength(2);
  expect(seen[0]!.url).toBe("https://challenge.test/api/final/accuse");
  expect(seen[0]!.key).toBe(seen[1]!.key);
  expect(JSON.parse(seen[1]!.body)).toEqual({
    name: "Ada Fenwick",
    employee_id: "100200",
    transaction_ids: ["GJ-2025-0000001"],
    document_ids: ["doc-1"],
    reasoning: REASONING,
  });
  expect(c.idempotencyKey(JSON.parse(seen[1]!.body))).toBe(seen[1]!.key!);
  expect(c.log().map((e) => [e.action, e.http_status, e.accusation_id])).toEqual([["post", 201, "acc-7"]]);
  const trail = readTrail(trailPath(cfg.logDir));
  expect(trail.at(-1)!.kind).toBe("accuse_post");
  expect(verifyTrail(trailPath(cfg.logDir), []).problems).toEqual([]);
});

test("withdraw only takes a plain accusation id", async () => {
  const urls: string[] = [];
  const http = (async (url: string) => {
    urls.push(url);
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const { c } = client(PROD, http);
  expect(await c.withdraw("acc-7", "u")).toBe(204);
  expect(await c.withdraw("../team", "u").catch((e: Error) => e.message)).toBe("unexpected accusation id");
  expect(urls).toEqual(["https://challenge.test/api/final/accuse/acc-7"]);
});
