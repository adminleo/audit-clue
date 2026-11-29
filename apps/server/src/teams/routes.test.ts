import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { RouteValue } from "../api/app.ts";
import { AuthError } from "../auth/routes.ts";
import { AuthStore, type Team } from "../auth/store.ts";
import { TABLE, type TeamDataset } from "./datasets.ts";
import { type Call, fakeCloud, type FakeCloud, type FakeOptions, labels } from "./fake-cloud.ts";
import { JOIN_LIMIT, teamRoutes } from "./routes.ts";

type Handler = (req: Request & { params: Record<string, string> }) => Response | Promise<Response>;
/** The JSON a route answers with: each test reads the field its route sends. */
type Body = { error?: string; ok?: boolean; team?: Team | null; datasets?: TeamDataset[]; dataset?: TeamDataset };
type Answer = { status: number; json: Body };

function need<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("the answer lacks a field the test reads");
  return value;
}

let dir: string;
let store: AuthStore;
let routes: Record<string, RouteValue>;
let fake: FakeCloud | null;
const id: Record<"ada" | "bob" | "cy" | "di", string> = { ada: "", bob: "", cy: "", di: "" };

const CSV = "date,payee,amount\n2026-01-01,Acme,10.00\n2026-01-02,Bolt,20.50\n";
const LEDGER = new Uint8Array(gzipSync(CSV));
const META = {
  name: "Q1",
  sources: [{ name: "ledger.csv", size: 99, kind: "ledger" }],
  ledger: {
    sourceColumns: ["Date", "Payee", "Amount"],
    columns: ["date", "payee", "amount"],
    stats: { rows: 2 },
    checks: [],
  },
  checks: [{ level: "ok", text: "fine" }],
  skipped: [],
};
const TABLES = [{ path: "hr/staff.csv", meta: [], columns: ["id"], rows: [["1"]] }];
const DOCUMENTS = [{ path: "a.pdf", format: "pdf", method: "docling", pages: 1, markdown: "# A" }];

function setup(cloud: FakeOptions | null = {}) {
  fake = cloud ? fakeCloud(cloud) : null;
  routes = teamRoutes(store, fake?.cloud ?? null, (req) => {
    const user = store.user(req.headers.get("x-user") ?? "");
    if (!user) throw new AuthError(401, "login required");
    return user;
  });
}

/** Calls a route as a user (a key of `id`), the way Bun would: JSON or multipart body, `params` for `:name` parts. */
async function call(
  as: keyof typeof id | null,
  method: string,
  route: string,
  body?: unknown,
  params: Record<string, string> = {},
): Promise<Answer> {
  const headers: Record<string, string> = as ? { "x-user": id[as] } : {};
  const init: RequestInit = { method, headers };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    headers["content-type"] = "application/json";
  }
  const req = Object.assign(new Request(`http://x${route}`, init), { params });
  try {
    const res = await (routes[route] as Record<string, Handler>)[method]!(req);
    return { status: res.status, json: (await res.json()) as Body }; // our own routes answer Body-shaped JSON
  } catch (e) {
    if (e instanceof AuthError) return { status: e.status, json: { error: e.message } };
    throw e;
  }
}

async function makeTeam(as: keyof typeof id, name = "Crew"): Promise<Team> {
  const r = await call(as, "POST", "/api/team", { name });
  expect(r.status).toBe(201);
  return need(r.json.team);
}

function upload(over: { meta?: unknown; ledger?: Uint8Array | string | null } = {}) {
  const f = new FormData();
  f.set("meta", JSON.stringify(over.meta ?? (over.ledger === null ? { ...META, ledger: null } : META)));
  if (over.ledger !== null) {
    const ledger = over.ledger ?? LEDGER;
    f.set("ledger", typeof ledger === "string" ? ledger : new File([ledger], "ledger.csv.gz"));
  }
  f.set("tables", JSON.stringify(TABLES));
  f.set("documents", JSON.stringify(DOCUMENTS));
  return f;
}

const sent = (calls: Call[]) => calls.filter((c) => !c.sql.startsWith("CREATE"));
const events = () => store.events().map((e) => e.event);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "team-routes-"));
  store = new AuthStore(dir);
  (Object.keys(id) as (keyof typeof id)[]).forEach((name, n) => {
    id[name] = store.createUser({
      email: `${name}@example.org`,
      name: `${name[0]!.toUpperCase()}${name.slice(1)} Tester`,
      role: "viewer",
      phone: `+49151000000${n}0`,
      password: "correct horse battery",
      createdBy: "test",
    }).user_id;
  });
  setup();
});
afterEach(() => {
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("login", () => {
  test("every team route needs a logged-in user", async () => {
    for (const [route, method] of [
      ["/api/team", "GET"],
      ["/api/team", "POST"],
      ["/api/team/join", "POST"],
      ["/api/team/leave", "POST"],
      ["/api/team/datasets", "GET"],
      ["/api/team/datasets", "POST"],
      ["/api/team/datasets/:dataset_id", "DELETE"],
    ] as const)
      expect((await call(null, method, route, {}, { dataset_id: "d-1" })).status).toBe(401);
  });
});

describe("create, show, join", () => {
  test("GET is null without a team; POST creates one (201) and GET shows it with its code and members", async () => {
    expect(await call("ada", "GET", "/api/team")).toEqual({ status: 200, json: { team: null } });
    const r = await call("ada", "POST", "/api/team", { name: "  Audit Crew " });
    expect(r.status).toBe(201);
    expect(r.json.team).toMatchObject({ name: "Audit Crew", owner_id: id.ada });
    expect(need(r.json.team).code).toMatch(/^[A-HJ-NP-Z]{6}$/);
    expect(need(r.json.team).members).toEqual([
      expect.objectContaining({ user_id: id.ada, name: "Ada Tester", email: "ada@example.org", owner: true }),
    ]);
    const team = need(r.json.team);
    expect(Object.keys(team).sort()).toEqual(["code", "created_at", "members", "name", "owner_id", "team_id"]);
    expect(Object.keys(team.members[0]!).sort()).toEqual(["email", "joined_at", "name", "owner", "user_id"]);
    expect((await call("ada", "GET", "/api/team")).json).toEqual({ team: r.json.team });
  });

  test("a team name is 2 to 60 characters after trimming; one team per user (409)", async () => {
    for (const name of ["", " a ", "x".repeat(61)])
      expect((await call("ada", "POST", "/api/team", { name })).status).toBe(400);
    expect((await call("ada", "POST", "/api/team", {})).status).toBe(400);
    expect((await call("ada", "POST", "/api/team", "{not json")).status).toBe(400);
    expect((await call("ada", "POST", "/api/team", { name: "ab" })).status).toBe(201);
    expect((await call("ada", "POST", "/api/team", { name: "x".repeat(60) })).status).toBe(409);
    const again = await call("ada", "POST", "/api/team", { name: "Other" });
    expect(again.json.error).toMatch(/already in a team/);
  });

  test("joining by code: case, spaces and dashes do not matter; a second team is refused (409)", async () => {
    const team = await makeTeam("ada");
    const typed = `${team.code.slice(0, 3)}-${team.code.slice(3)}`.toLowerCase();
    const joined = await call("bob", "POST", "/api/team/join", { code: typed });
    expect(joined.status).toBe(200);
    const members = need(joined.json.team).members;
    expect(members.map((m) => m.user_id)).toEqual([id.ada, id.bob]);
    expect(members.map((m) => m.owner)).toEqual([true, false]);
    // In a team already: 409, with the right code or a wrong one.
    expect((await call("bob", "POST", "/api/team/join", { code: team.code })).status).toBe(409);
    expect((await call("bob", "POST", "/api/team/join", { code: "ZZZZZZ" })).status).toBe(409);
    const other = await makeTeam("cy", "Other");
    expect((await call("bob", "POST", "/api/team/join", { code: other.code })).status).toBe(409);
    expect(need((await call("cy", "GET", "/api/team")).json.team).members).toHaveLength(1);
  });

  test("an unknown code is 404 with a plain message", async () => {
    await makeTeam("ada");
    expect(await call("bob", "POST", "/api/team/join", { code: "ZZZZZZ" })).toEqual({
      status: 404,
      json: { error: "No team has this code." },
    });
    expect((await call("bob", "POST", "/api/team/join", {})).status).toBe(400);
  });

  test("after 10 wrong codes in an hour: 429, even with the right code; other users are not affected", async () => {
    const team = await makeTeam("ada");
    for (let i = 0; i < JOIN_LIMIT.limit; i++)
      expect((await call("bob", "POST", "/api/team/join", { code: `WRONG${i}` })).status).toBe(404);
    expect((await call("bob", "POST", "/api/team/join", { code: "ZZZZZZ" })).status).toBe(429);
    expect((await call("bob", "POST", "/api/team/join", { code: team.code })).status).toBe(429);
    expect((await call("bob", "GET", "/api/team")).json.team).toBeNull();
    expect((await call("cy", "POST", "/api/team/join", { code: "ZZZZZZ" })).status).toBe(404);
    expect((await call("cy", "POST", "/api/team/join", { code: team.code })).status).toBe(200);
    expect(events()).toContain("team_join_limited");
    expect(JSON.stringify(store.events())).not.toContain(team.code);
  });

  test("right codes do not count against the limit", async () => {
    const team = await makeTeam("ada");
    for (let i = 0; i < JOIN_LIMIT.limit - 1; i++) await call("bob", "POST", "/api/team/join", { code: `WRONG${i}` });
    expect((await call("bob", "POST", "/api/team/join", { code: team.code })).status).toBe(200);
  });
});

describe("leave", () => {
  test("a member leaves; the owner leaving passes ownership on; ClickHouse is not touched", async () => {
    const team = await makeTeam("ada");
    await call("bob", "POST", "/api/team/join", { code: team.code });
    await call("cy", "POST", "/api/team/join", { code: team.code });
    expect(await call("cy", "POST", "/api/team/leave")).toEqual({ status: 200, json: { team: null } });
    expect((await call("ada", "POST", "/api/team/leave")).json).toEqual({ team: null });
    const left = need((await call("bob", "GET", "/api/team")).json.team);
    expect(left.owner_id).toBe(id.bob);
    expect(left.members.map((m) => m.user_id)).toEqual([id.bob]);
    expect(fake!.calls).toEqual([]);
  });

  test("the last member leaving dissolves the team and deletes its datasets from ClickHouse", async () => {
    const team = await makeTeam("ada");
    await call("bob", "POST", "/api/team/join", { code: team.code });
    await call("ada", "POST", "/api/team/leave");
    expect(fake!.calls).toEqual([]);
    expect(await call("bob", "POST", "/api/team/leave")).toEqual({ status: 200, json: { team: null } });
    const deletes = sent(fake!.calls);
    expect(labels(deletes)).toEqual([
      `DELETE ${TABLE.ledger}`,
      `DELETE ${TABLE.tables}`,
      `DELETE ${TABLE.documents}`,
      `DELETE ${TABLE.datasets}`,
    ]);
    for (const d of deletes) {
      expect(d.sql).toEndWith("WHERE team_id = {team_id:String}");
      expect(d.params).toEqual({ team_id: team.team_id });
    }
    expect((await call("bob", "GET", "/api/team")).json.team).toBeNull();
    // The code is dead.
    expect((await call("cy", "POST", "/api/team/join", { code: team.code })).status).toBe(404);
    expect(events()).toContain("team_dissolved");
  });

  test("if ClickHouse cannot delete the datasets, the last member stays and can try again", async () => {
    setup({ fail: (c) => (c.sql.startsWith("DELETE") ? "Code: 1. down" : null) });
    const team = await makeTeam("ada");
    const r = await call("ada", "POST", "/api/team/leave");
    expect(r.status).toBe(502);
    expect(r.json.error).toContain("not deleted");
    expect(need((await call("ada", "GET", "/api/team")).json.team).team_id).toBe(team.team_id);
  });

  test("without ClickHouse configured the last member just leaves; without a team leaving does nothing", async () => {
    setup(null);
    expect(await call("ada", "POST", "/api/team/leave")).toEqual({ status: 200, json: { team: null } });
    await makeTeam("ada");
    expect((await call("ada", "POST", "/api/team/leave")).status).toBe(200);
    expect((await call("ada", "GET", "/api/team")).json.team).toBeNull();
  });
});

describe("datasets: access", () => {
  test("without a team: 403 'Join a team first.'", async () => {
    for (const [method, body] of [
      ["GET", undefined],
      ["POST", upload()],
      ["DELETE", undefined],
    ] as const) {
      const route = method === "DELETE" ? "/api/team/datasets/:dataset_id" : "/api/team/datasets";
      expect(await call("ada", method, route, body, { dataset_id: "d-1" })).toEqual({
        status: 403,
        json: { error: "Join a team first." },
      });
    }
    expect(fake!.calls).toEqual([]);
  });

  test("with a team but no ClickHouse: 503", async () => {
    setup(null);
    await makeTeam("ada");
    expect((await call("ada", "GET", "/api/team/datasets")).status).toBe(503);
    expect((await call("ada", "POST", "/api/team/datasets", upload())).status).toBe(503);
    const del = await call("ada", "DELETE", "/api/team/datasets/:dataset_id", undefined, { dataset_id: "d-1" });
    expect(del.status).toBe(503);
  });
});

describe("datasets: list and upload", () => {
  test("GET lists the caller's team datasets only (the team id is bound, never taken from the request)", async () => {
    const team = await makeTeam("ada");
    setup({
      listed: [
        {
          dataset_id: "d-1",
          name: "Q1",
          created_ms: "1795000000000",
          created_by: id.ada,
          created_by_name: "Ada Tester",
          rows: "2",
          tables: 1,
          documents: 1,
          bytes: "10",
          sources: "[]",
          checks: "[]",
        },
      ],
    });
    const r = await call("ada", "GET", "/api/team/datasets");
    expect(r.status).toBe(200);
    expect(r.json.datasets).toEqual([
      {
        dataset_id: "d-1",
        name: "Q1",
        created_at: new Date(1795000000000).toISOString(),
        created_by: { user_id: id.ada, name: "Ada Tester" },
        rows: 2,
        tables: 1,
        documents: 1,
        bytes: 10,
        sources: [],
        checks: [],
      },
    ]);
    const select = fake!.calls.find((c) => c.sql.startsWith("SELECT dataset_id"))!;
    expect(select.params).toEqual({ team_id: team.team_id });
  });

  test("POST stores a multipart upload: gzip ledger, tables, documents, datasets row last; 201", async () => {
    const team = await makeTeam("ada");
    await call("bob", "POST", "/api/team/join", { code: team.code });
    const r = await call("bob", "POST", "/api/team/datasets", upload());
    expect(r.status).toBe(201);
    expect(r.json.dataset).toMatchObject({
      name: "Q1",
      created_by: { user_id: id.bob, name: "Bob Tester" },
      rows: 3, // what the fake's count() answers
      tables: 1,
      documents: 1,
      sources: META.sources,
      checks: META.checks,
    });
    expect(need(r.json.dataset).bytes).toBeGreaterThan(LEDGER.byteLength);
    expect(Object.keys(need(r.json.dataset)).sort()).toEqual([
      "bytes",
      "checks",
      "created_at",
      "created_by",
      "dataset_id",
      "documents",
      "name",
      "rows",
      "sources",
      "tables",
    ]);
    expect(labels(sent(fake!.calls))).toEqual([
      `INSERT ${TABLE.ledger}`,
      "SELECT",
      `INSERT ${TABLE.tables}`,
      `INSERT ${TABLE.documents}`,
      `INSERT ${TABLE.datasets}`,
    ]);
    const ledger = fake!.calls.find((c) => c.sql.startsWith(`INSERT INTO ${TABLE.ledger}`))!;
    expect(ledger.headers["Content-Encoding"]).toBe("gzip");
    expect(new Uint8Array(ledger.body as Uint8Array)).toEqual(LEDGER);
    expect(ledger.params).toEqual({ team_id: team.team_id, dataset_id: need(r.json.dataset).dataset_id });
    expect(events()).toContain("team_dataset_added");
  });

  test("a dataset without ledger needs none", async () => {
    await makeTeam("ada");
    const r = await call("ada", "POST", "/api/team/datasets", upload({ ledger: null }));
    expect(r.status).toBe(201);
    expect(need(r.json.dataset).rows).toBe(0);
  });

  test("bad uploads are 400 and write nothing", async () => {
    await makeTeam("ada");
    const json = await call("ada", "POST", "/api/team/datasets", { meta: "x" });
    expect(json.status).toBe(400);
    expect(json.json.error).toContain("multipart/form-data");
    const noMeta = new FormData();
    noMeta.set("tables", "[]");
    expect((await call("ada", "POST", "/api/team/datasets", noMeta)).status).toBe(400);
    expect((await call("ada", "POST", "/api/team/datasets", upload({ ledger: "plain text" }))).status).toBe(400);
    const badLedger = upload({ ledger: new Uint8Array([1, 2, 3]) });
    expect((await call("ada", "POST", "/api/team/datasets", badLedger)).status).toBe(400);
    const badName = upload({ meta: { ...META, name: " " } });
    expect((await call("ada", "POST", "/api/team/datasets", badName)).status).toBe(400);
    expect((await call("ada", "POST", "/api/team/datasets", upload({ ledger: null, meta: META }))).status).toBe(400);
    expect(fake!.calls).toEqual([]);
  });

  test("a ClickHouse failure is 502 with its reason; what was written is deleted", async () => {
    setup({ fail: (c) => (c.sql.startsWith(`INSERT INTO ${TABLE.documents}`) ? "Code: 241. memory limit" : null) });
    await makeTeam("ada");
    const r = await call("ada", "POST", "/api/team/datasets", upload());
    expect(r.status).toBe(502);
    expect(r.json.error).toContain("Code: 241. memory limit");
    expect(labels(sent(fake!.calls)).filter((l) => l.startsWith("DELETE"))).toHaveLength(4);
    expect(sent(fake!.calls).some((c) => c.sql.startsWith(`INSERT INTO ${TABLE.datasets}`))).toBe(false);
    expect(events()).toContain("team_dataset_failed");
  });
});

describe("datasets: delete rights", () => {
  /** Ada owns the team; Bob uploaded d-1; Cy is a plain member. */
  async function crew() {
    const team = await makeTeam("ada");
    await call("bob", "POST", "/api/team/join", { code: team.code });
    await call("cy", "POST", "/api/team/join", { code: team.code });
    setup({ datasets: [{ team_id: team.team_id, dataset_id: "d-1", created_by: id.bob }] });
    return team;
  }
  const del = (as: keyof typeof id, dataset_id = "d-1") =>
    call(as, "DELETE", "/api/team/datasets/:dataset_id", undefined, { dataset_id });

  test("the uploader can delete it: all four tables, scoped to team and dataset", async () => {
    const team = await crew();
    expect(await del("bob")).toEqual({ status: 200, json: { ok: true } });
    const deletes = sent(fake!.calls).filter((c) => c.sql.startsWith("DELETE"));
    expect(deletes).toHaveLength(4);
    for (const d of deletes) expect(d.params).toEqual({ team_id: team.team_id, dataset_id: "d-1" });
    expect(events()).toContain("team_dataset_deleted");
  });

  test("the team owner can delete it", async () => {
    await crew();
    expect((await del("ada")).status).toBe(200);
  });

  test("another member cannot: 403, nothing deleted", async () => {
    await crew();
    const r = await del("cy");
    expect(r.status).toBe(403);
    expect(sent(fake!.calls).some((c) => c.sql.startsWith("DELETE"))).toBe(false);
  });

  test("an unknown dataset, or one of another team, is 404; a non-member gets 403", async () => {
    await crew();
    expect((await del("ada", "d-nope")).status).toBe(404);
    // Di owns another team; d-1 belongs to Ada's team, so the lookup (scoped to Di's team) finds nothing.
    await makeTeam("di", "Elsewhere");
    expect((await del("di")).status).toBe(404);
    expect(sent(fake!.calls).some((c) => c.sql.startsWith("DELETE"))).toBe(false);
  });

  test("ownership passes on: the new owner may delete other people's datasets", async () => {
    await crew();
    await call("ada", "POST", "/api/team/leave");
    // Bob joined first of the two remaining, so he owns the team now; Cy is the plain member.
    expect((await del("cy")).status).toBe(403);
    expect((await del("bob")).status).toBe(200);
  });
});
