import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { gzipSync } from "node:zlib";
import type { RouteValue } from "../api/app.ts";
import { AuthError } from "../auth/routes.ts";
import { AuthStore } from "../auth/store.ts";
import type { TeamDataset } from "./datasets.ts";
import { type Call, fakeCloud, type FakeCloud, type FakeOptions, labels } from "./fake-cloud.ts";
import { TABLE } from "./schema.ts";
import { JOIN_LIMIT, teamRoutes } from "./routes.ts";
import type { Team } from "./teams.ts";

type Handler = (req: Request & { params: Record<string, string> }) => Response | Promise<Response>;
/** The JSON a route answers with: each test reads the field its route sends. */
type Body = { error?: string; ok?: boolean; team?: Team | null; datasets?: TeamDataset[]; dataset?: TeamDataset };
type Answer = { status: number; json: Body };
type Name = "ada" | "bob" | "cy" | "di";
const NAMES: Name[] = ["ada", "bob", "cy", "di"];

/** One local server: its own sign-in database (so its own user ids), the team routes, and a ClickHouse client. */
type Server = { store: AuthStore; routes: Record<string, RouteValue>; ids: Record<Name, string> };

const MESSAGE_503 = "Teams need ClickHouse; it is not configured on this server.";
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
const email = (name: Name) => `${name}@example.org`;
const display = (name: Name) => `${name[0]!.toUpperCase()}${name.slice(1)} Tester`;

const dirs: string[] = [];
const servers: Server[] = [];
let fake: FakeCloud;

/** `cloud: null` is a server without ClickHouse. `shout` makes the account emails reach the routes in capitals. */
function startServer(cloud: FakeCloud | null, opts: { shout?: boolean } = {}): Server {
  const dir = mkdtempSync(joinPath(tmpdir(), "team-routes-"));
  dirs.push(dir);
  const store = new AuthStore(dir);
  const ids = {} as Record<Name, string>;
  NAMES.forEach((name, n) => {
    ids[name] = store.createUser({
      email: email(name),
      name: display(name),
      role: "viewer",
      phone: `+49151000000${n}0`,
      password: "correct horse battery",
      createdBy: "test",
    }).user_id;
  });
  const routes = teamRoutes(store, cloud ? cloud.connect() : null, (req) => {
    const user = store.user(req.headers.get("x-user") ?? "");
    if (!user) throw new AuthError(401, "login required");
    return opts.shout ? { ...user, email: user.email.toUpperCase() } : user;
  });
  const server = { store, routes, ids };
  servers.push(server);
  return server;
}

/** Calls a route as a user of a server, the way Bun would: JSON or multipart body, `params` for `:name` parts. */
async function call(
  server: Server,
  as: Name | null,
  method: string,
  route: string,
  body?: unknown,
  params: Record<string, string> = {},
): Promise<Answer> {
  const headers: Record<string, string> = as ? { "x-user": server.ids[as] } : {};
  const init: RequestInit = { method, headers };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    headers["content-type"] = "application/json";
  }
  const req = Object.assign(new Request(`http://x${route}`, init), { params });
  try {
    const res = await (server.routes[route] as Record<string, Handler>)[method]!(req);
    return { status: res.status, json: (await res.json()) as Body }; // our own routes answer Body-shaped JSON
  } catch (e) {
    if (e instanceof AuthError) return { status: e.status, json: { error: e.message } };
    throw e;
  }
}

function need<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("the answer lacks a field the test reads");
  return value;
}

/** Every step happens one second after the last, so "who joined first" never depends on the real clock. */
let clock = Date.parse("2030-01-01T00:00:00Z");
const tick = () => setSystemTime(new Date((clock += 1000)));

async function makeTeam(server: Server, as: Name, name = "Crew"): Promise<Team> {
  tick();
  const r = await call(server, as, "POST", "/api/team", { name });
  expect(r.status).toBe(201);
  return need(r.json.team);
}
async function join(server: Server, as: Name, code: string): Promise<Answer> {
  tick();
  return call(server, as, "POST", "/api/team/join", { code });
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

const sent = (calls: Call[]) => calls.filter((c) => !/^(CREATE|ALTER)\b/.test(c.sql));
const events = (server: Server) => server.store.events().map((e) => e.event);
const mine = (team: string, table: string) => (fake.tables[table] ?? []).filter((r) => r.team_id === team);
const datasetTables = [TABLE.ledger, TABLE.tables, TABLE.documents, TABLE.datasets];

/** The usual setup: one fake ClickHouse and one server. */
let a: Server;
function reset(options: FakeOptions = {}) {
  fake = fakeCloud(options);
  a = startServer(fake);
}

beforeEach(() => reset());
afterEach(() => {
  setSystemTime();
  for (const s of servers.splice(0)) s.store.db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("login and ClickHouse", () => {
  const ROUTES = [
    ["/api/team", "GET"],
    ["/api/team", "POST"],
    ["/api/team/join", "POST"],
    ["/api/team/leave", "POST"],
    ["/api/team/datasets", "GET"],
    ["/api/team/datasets", "POST"],
    ["/api/team/datasets/:dataset_id", "DELETE"],
  ] as const;

  test("every team route needs a logged-in user", async () => {
    for (const [route, method] of ROUTES)
      expect((await call(a, null, method, route, {}, { dataset_id: "d-1" })).status).toBe(401);
  });

  test("without ClickHouse every route is 503, GET /api/team included", async () => {
    const bare = startServer(null);
    for (const [route, method] of ROUTES) {
      const body = route === "/api/team/datasets" && method === "POST" ? upload() : { name: "Crew", code: "ABCDEF" };
      expect(await call(bare, "ada", method, route, body, { dataset_id: "d-1" })).toEqual({
        status: 503,
        json: { error: MESSAGE_503 },
      });
    }
    // Logging in still comes first.
    expect((await call(bare, null, "GET", "/api/team")).status).toBe(401);
  });
});

describe("create, show, join", () => {
  test("GET gives someone in no team a personal team; POST makes a named one (201) and GET shows it", async () => {
    const personal = need((await call(a, "ada", "GET", "/api/team")).json.team);
    expect(personal).toMatchObject({ name: "Ada Tester's team", owner_email: email("ada") });
    expect((await call(a, "ada", "GET", "/api/team")).json.team).toEqual(personal);
    const r = await call(a, "ada", "POST", "/api/team", { name: "  Audit Crew " });
    expect(r.status).toBe(201);
    const team = need(r.json.team);
    expect(team).toMatchObject({ name: "Audit Crew", owner_email: email("ada") });
    expect(team.code).toMatch(/^[A-HJ-NP-Z]{6}$/);
    expect(team.members).toEqual([
      { email: email("ada"), name: "Ada Tester", joined_at: team.created_at, owner: true },
    ]);
    expect(Object.keys(team).sort()).toEqual(["code", "created_at", "members", "name", "owner_email", "team_id"]);
    expect(Object.keys(team.members[0]!).sort()).toEqual(["email", "joined_at", "name", "owner"]);
    expect((await call(a, "ada", "GET", "/api/team")).json).toEqual({ team });
  });

  test("a team name is 2 to 60 characters after trimming; in a team with others another is refused (409)", async () => {
    for (const name of ["", " a ", "x".repeat(61)])
      expect((await call(a, "ada", "POST", "/api/team", { name })).status).toBe(400);
    expect((await call(a, "ada", "POST", "/api/team", {})).status).toBe(400);
    expect((await call(a, "ada", "POST", "/api/team", "{not json")).status).toBe(400);
    const made = await call(a, "ada", "POST", "/api/team", { name: "ab" });
    expect(made.status).toBe(201);
    await join(a, "bob", need(made.json.team).code);
    expect((await call(a, "ada", "POST", "/api/team", { name: "x".repeat(60) })).status).toBe(409);
    const again = await call(a, "ada", "POST", "/api/team", { name: "Other" });
    expect(again.json.error).toMatch(/other members/);
  });

  test("joining by code: case, spaces and dashes do not matter; a second team is refused (409)", async () => {
    const team = await makeTeam(a, "ada");
    const typed = `${team.code.slice(0, 3)}-${team.code.slice(3)}`.toLowerCase();
    const joined = await join(a, "bob", typed);
    expect(joined.status).toBe(200);
    const members = need(joined.json.team).members;
    expect(members.map((m) => m.email)).toEqual([email("ada"), email("bob")]);
    expect(members.map((m) => m.owner)).toEqual([true, false]);
    // In a team already: 409, with the right code or a wrong one.
    expect((await join(a, "bob", team.code)).status).toBe(409);
    expect((await join(a, "bob", "ZZZZZZ")).status).toBe(409);
    const other = await makeTeam(a, "cy", "Other");
    expect((await join(a, "bob", other.code)).status).toBe(409);
    expect(need((await call(a, "cy", "GET", "/api/team")).json.team).members).toHaveLength(1);
  });

  test("an unknown code is 404 with a plain message", async () => {
    await makeTeam(a, "ada");
    expect(await join(a, "bob", "ZZZZZZ")).toEqual({ status: 404, json: { error: "No team has this code." } });
    expect((await call(a, "bob", "POST", "/api/team/join", {})).status).toBe(400);
  });

  test("people are told apart by email, in any case", async () => {
    const loud = startServer(fake, { shout: true });
    const team = await makeTeam(loud, "ada");
    expect(team.members[0]!.email).toBe(email("ada"));
    // Ada on the normal server is the same person: the team is hers.
    expect(need((await call(a, "ada", "GET", "/api/team")).json.team).team_id).toBe(team.team_id);
    await join(a, "bob", team.code);
    expect((await call(a, "ada", "POST", "/api/team", { name: "Again" })).status).toBe(409);
  });

  test("after 10 wrong codes in an hour: 429, even with the right code; other people are not affected", async () => {
    const team = await makeTeam(a, "ada");
    for (let i = 0; i < JOIN_LIMIT.limit; i++) expect((await join(a, "bob", `WRONG${i}`)).status).toBe(404);
    expect((await join(a, "bob", "ZZZZZZ")).status).toBe(429);
    expect((await join(a, "bob", team.code)).status).toBe(429);
    expect(need((await call(a, "bob", "GET", "/api/team")).json.team).team_id).not.toBe(team.team_id);
    expect((await join(a, "cy", "ZZZZZZ")).status).toBe(404);
    expect((await join(a, "cy", team.code)).status).toBe(200);
    expect(events(a)).toContain("team_join_limited");
    expect(JSON.stringify(a.store.events())).not.toContain(team.code);
  });

  test("right codes do not count against the limit", async () => {
    const team = await makeTeam(a, "ada");
    for (let i = 0; i < JOIN_LIMIT.limit - 1; i++) await join(a, "bob", `WRONG${i}`);
    expect((await join(a, "bob", team.code)).status).toBe(200);
  });

  test("team events go to the sign-in log", async () => {
    const team = await makeTeam(a, "ada");
    await join(a, "bob", team.code);
    await call(a, "ada", "POST", "/api/team/leave");
    await call(a, "bob", "POST", "/api/team/leave");
    for (const e of ["team_created", "team_joined", "team_left", "team_owner_changed", "team_dissolved"])
      expect(events(a)).toContain(e);
  });
});

describe("two servers, one ClickHouse", () => {
  test("a team made on server A is seen and joined on server B by email", async () => {
    const b = startServer(fake);
    const team = await makeTeam(a, "ada");
    // Ada has a different local account on B (other user id); only her email is the same.
    expect(b.ids.ada).not.toBe(a.ids.ada);
    expect(need((await call(b, "ada", "GET", "/api/team")).json.team).team_id).toBe(team.team_id);
    const joined = await join(b, "bob", team.code);
    expect((await call(b, "ada", "POST", "/api/team", { name: "Second" })).status).toBe(409);
    expect(joined.status).toBe(200);
    expect(need(joined.json.team).members.map((m) => m.email)).toEqual([email("ada"), email("bob")]);
    expect(need((await call(a, "bob", "GET", "/api/team")).json.team).members).toHaveLength(2);
    // Bob, on A, cannot also found a team: he is in the one he joined on B.
    expect((await call(a, "bob", "POST", "/api/team", { name: "Mine" })).status).toBe(409);
  });

  test("datasets uploaded on one server are listed, and deletable by the owner, on the other", async () => {
    const b = startServer(fake);
    const team = await makeTeam(a, "ada");
    await join(b, "bob", team.code);
    const up = await call(b, "bob", "POST", "/api/team/datasets", upload());
    expect(up.status).toBe(201);
    const listed = need((await call(a, "ada", "GET", "/api/team/datasets")).json.datasets);
    expect(listed.map((d) => [d.dataset_id, d.created_by])).toEqual([
      [need(up.json.dataset).dataset_id, { email: email("bob"), name: "Bob Tester" }],
    ]);
    const del = await call(a, "ada", "DELETE", "/api/team/datasets/:dataset_id", undefined, {
      dataset_id: need(up.json.dataset).dataset_id,
    });
    expect(del).toEqual({ status: 200, json: { ok: true } });
    expect(need((await call(b, "bob", "GET", "/api/team/datasets")).json.datasets)).toEqual([]);
  });

  test("the last member leaving on either server dissolves the team for both", async () => {
    const b = startServer(fake);
    const team = await makeTeam(a, "ada");
    await call(b, "ada", "POST", "/api/team/datasets", upload());
    expect((await call(b, "ada", "POST", "/api/team/leave")).status).toBe(200);
    expect(need((await call(a, "ada", "GET", "/api/team")).json.team)).toMatchObject({ name: "Ada Tester's team" });
    expect((await join(b, "cy", team.code)).status).toBe(404);
    for (const table of Object.values(TABLE)) expect(mine(team.team_id, table)).toEqual([]);
  });
});

describe("leave", () => {
  test("a member leaves; the owner leaving passes ownership on; the datasets stay in ClickHouse", async () => {
    const team = await makeTeam(a, "ada");
    await join(a, "cy", team.code);
    await join(a, "bob", team.code);
    await call(a, "cy", "POST", "/api/team/datasets", upload());
    fake.calls.length = 0;
    // Whoever leaves is back in a personal team.
    const bobs = await call(a, "bob", "POST", "/api/team/leave");
    expect([bobs.status, need(bobs.json.team).name]).toEqual([200, "Bob Tester's team"]);
    expect(need((await call(a, "ada", "POST", "/api/team/leave")).json.team).name).toBe("Ada Tester's team");
    const left = need((await call(a, "cy", "GET", "/api/team")).json.team);
    expect(left.owner_email).toBe(email("cy"));
    expect(left.members.map((m) => m.email)).toEqual([email("cy")]);
    expect(
      sent(fake.calls)
        .filter((c) => c.sql.startsWith("DELETE"))
        .map((c) => c.sql),
    ).toEqual([
      `DELETE FROM ${TABLE.members} WHERE team_id = {team_id:String} AND email = {email:String}`,
      `DELETE FROM ${TABLE.members} WHERE team_id = {team_id:String} AND email = {email:String}`,
    ]);
    expect(mine(team.team_id, TABLE.datasets)).toHaveLength(1);
  });

  test("the last member leaving dissolves the team and deletes its datasets from ClickHouse", async () => {
    const team = await makeTeam(a, "ada");
    await join(a, "bob", team.code);
    await call(a, "ada", "POST", "/api/team/datasets", upload());
    await call(a, "ada", "POST", "/api/team/leave");
    expect(mine(team.team_id, TABLE.datasets)).toHaveLength(1);
    fake.calls.length = 0;
    expect(need((await call(a, "bob", "POST", "/api/team/leave")).json.team).name).toBe("Bob Tester's team");
    expect(labels(sent(fake.calls).filter((c) => c.sql.startsWith("DELETE")))).toEqual([
      `DELETE ${TABLE.ledger}`,
      `DELETE ${TABLE.tables}`,
      `DELETE ${TABLE.documents}`,
      `DELETE ${TABLE.datasets}`,
      `DELETE ${TABLE.teams}`,
      `DELETE ${TABLE.members}`,
    ]);
    for (const table of Object.values(TABLE)) expect(mine(team.team_id, table)).toEqual([]);
    expect(need((await call(a, "bob", "GET", "/api/team")).json.team).team_id).not.toBe(team.team_id);
    // The code is dead.
    expect((await join(a, "cy", team.code)).status).toBe(404);
    expect(events(a)).toContain("team_dissolved");
    expect(events(a)).toContain("team_data_deleted");
  });

  test("if ClickHouse cannot delete the datasets, the last member stays and can try again", async () => {
    let broken = true;
    reset({ fail: (c) => (broken && c.sql.startsWith("DELETE") ? "Code: 1. down" : null) });
    const team = await makeTeam(a, "ada");
    const r = await call(a, "ada", "POST", "/api/team/leave");
    expect(r.status).toBe(502);
    expect(r.json.error).toContain("not deleted");
    expect(need((await call(a, "ada", "GET", "/api/team")).json.team).team_id).toBe(team.team_id);
    broken = false;
    expect((await call(a, "ada", "POST", "/api/team/leave")).status).toBe(200);
    expect(need((await call(a, "ada", "GET", "/api/team")).json.team).team_id).not.toBe(team.team_id);
  });
});

describe("datasets: someone in no team", () => {
  test("gets a personal team on first use: the list is empty, an upload goes there, an unknown dataset is 404", async () => {
    expect(await call(a, "ada", "GET", "/api/team/datasets")).toEqual({ status: 200, json: { datasets: [] } });
    const team = need((await call(a, "ada", "GET", "/api/team")).json.team);
    expect(team.name).toBe("Ada Tester's team");
    expect((await call(a, "ada", "POST", "/api/team/datasets", upload())).status).toBe(201);
    expect(mine(team.team_id, TABLE.datasets)).toHaveLength(1);
    expect(
      (await call(a, "ada", "DELETE", "/api/team/datasets/:dataset_id", undefined, { dataset_id: "d-1" })).status,
    ).toBe(404);
    expect(fake.tables[TABLE.teams]).toHaveLength(1);
  });
});

describe("datasets: list and upload", () => {
  test("POST stores a multipart upload (gzip ledger, tables, documents, datasets row last); GET lists it", async () => {
    const team = await makeTeam(a, "ada");
    await join(a, "bob", team.code);
    fake.calls.length = 0;
    const r = await call(a, "bob", "POST", "/api/team/datasets", upload());
    expect(r.status).toBe(201);
    const dataset = need(r.json.dataset);
    expect(dataset).toMatchObject({
      name: "Q1",
      created_by: { email: email("bob"), name: "Bob Tester" },
      rows: 3, // what the fake's count() answers
      tables: 1,
      documents: 1,
      sources: META.sources,
      checks: META.checks,
    });
    expect(dataset.bytes).toBeGreaterThan(LEDGER.byteLength);
    expect(Object.keys(dataset).sort()).toEqual([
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
    const writes = sent(fake.calls);
    expect(labels(writes.slice(writes.findIndex((c) => c.sql.startsWith("INSERT"))))).toEqual([
      `INSERT ${TABLE.ledger}`,
      "SELECT",
      `INSERT ${TABLE.tables}`,
      `INSERT ${TABLE.documents}`,
      `INSERT ${TABLE.datasets}`,
    ]);
    const ledger = fake.calls.find((c) => c.sql.startsWith(`INSERT INTO ${TABLE.ledger}`))!;
    expect(ledger.headers["Content-Encoding"]).toBe("gzip");
    expect(new Uint8Array(ledger.body as Uint8Array)).toEqual(LEDGER);
    expect(ledger.params).toEqual({ team_id: team.team_id, dataset_id: dataset.dataset_id });
    expect(events(a)).toContain("team_dataset_added");

    const listed = await call(a, "ada", "GET", "/api/team/datasets");
    expect(listed.json.datasets).toEqual([dataset]);
    // The row stores the uploader's email, the list shows it with the name.
    expect(mine(team.team_id, TABLE.datasets)[0]).toMatchObject({
      created_by: email("bob"),
      created_by_name: "Bob Tester",
    });
  });

  test("the team id is the caller's own, never taken from the request: another team sees nothing", async () => {
    await makeTeam(a, "ada");
    await call(a, "ada", "POST", "/api/team/datasets", upload());
    await makeTeam(a, "bob", "Elsewhere");
    expect(need((await call(a, "bob", "GET", "/api/team/datasets")).json.datasets)).toEqual([]);
    expect(need((await call(a, "ada", "GET", "/api/team/datasets")).json.datasets)).toHaveLength(1);
  });

  test("a dataset without ledger needs none", async () => {
    await makeTeam(a, "ada");
    const r = await call(a, "ada", "POST", "/api/team/datasets", upload({ ledger: null }));
    expect(r.status).toBe(201);
    expect(need(r.json.dataset).rows).toBe(0);
  });

  test("bad uploads are 400 and write nothing", async () => {
    await makeTeam(a, "ada");
    fake.calls.length = 0;
    const json = await call(a, "ada", "POST", "/api/team/datasets", { meta: "x" });
    expect(json.status).toBe(400);
    expect(json.json.error).toContain("multipart/form-data");
    const noMeta = new FormData();
    noMeta.set("tables", "[]");
    expect((await call(a, "ada", "POST", "/api/team/datasets", noMeta)).status).toBe(400);
    expect((await call(a, "ada", "POST", "/api/team/datasets", upload({ ledger: "plain text" }))).status).toBe(400);
    const badLedger = upload({ ledger: new Uint8Array([1, 2, 3]) });
    expect((await call(a, "ada", "POST", "/api/team/datasets", badLedger)).status).toBe(400);
    const badName = upload({ meta: { ...META, name: " " } });
    expect((await call(a, "ada", "POST", "/api/team/datasets", badName)).status).toBe(400);
    expect((await call(a, "ada", "POST", "/api/team/datasets", upload({ ledger: null, meta: META }))).status).toBe(400);
    expect(labels(sent(fake.calls)).every((l) => l === "SELECT")).toBe(true);
  });

  test("a ClickHouse failure is 502 with its reason; what was written is deleted", async () => {
    reset({ fail: (c) => (c.sql.startsWith(`INSERT INTO ${TABLE.documents}`) ? "Code: 241. memory limit" : null) });
    const team = await makeTeam(a, "ada");
    const r = await call(a, "ada", "POST", "/api/team/datasets", upload());
    expect(r.status).toBe(502);
    expect(r.json.error).toContain("Code: 241. memory limit");
    for (const table of datasetTables) expect(mine(team.team_id, table)).toEqual([]);
    expect(events(a)).toContain("team_dataset_failed");
  });
});

describe("datasets: delete rights", () => {
  /** Ada owns the team; Bob uploaded `d`; Cy is a plain member. */
  async function crew() {
    const team = await makeTeam(a, "ada");
    await join(a, "bob", team.code);
    await join(a, "cy", team.code);
    const up = await call(a, "bob", "POST", "/api/team/datasets", upload());
    return { team, id: need(up.json.dataset).dataset_id };
  }
  const del = (as: Name, dataset_id: string, server = a) =>
    call(server, as, "DELETE", "/api/team/datasets/:dataset_id", undefined, { dataset_id });

  test("the uploader can delete it: all four tables, scoped to team and dataset", async () => {
    const { team, id } = await crew();
    fake.calls.length = 0;
    expect(await del("bob", id)).toEqual({ status: 200, json: { ok: true } });
    const deletes = sent(fake.calls).filter((c) => c.sql.startsWith("DELETE"));
    expect(labels(deletes)).toEqual(datasetTables.map((t) => `DELETE ${t}`));
    for (const d of deletes) expect(d.params).toEqual({ team_id: team.team_id, dataset_id: id });
    expect(events(a)).toContain("team_dataset_deleted");
  });

  test("the team owner can delete it", async () => {
    const { id } = await crew();
    expect((await del("ada", id)).status).toBe(200);
  });

  test("another member cannot: 403, nothing deleted", async () => {
    const { team, id } = await crew();
    expect((await del("cy", id)).status).toBe(403);
    expect(mine(team.team_id, TABLE.datasets)).toHaveLength(1);
  });

  test("an unknown dataset, or one of another team, is 404; the same email on another server has its rights", async () => {
    const { id } = await crew();
    expect((await del("ada", "d-nope")).status).toBe(404);
    await makeTeam(a, "di", "Elsewhere");
    expect((await del("di", id)).status).toBe(404);
    // Server B has its own accounts: Cy is a plain member there too, Ada the owner.
    const b = startServer(fake);
    expect((await del("cy", id, b)).status).toBe(403);
    expect((await del("ada", id, b)).status).toBe(200);
  });

  test("ownership passes on by itself: the next-earliest member may delete other people's datasets", async () => {
    const { id } = await crew();
    await call(a, "ada", "POST", "/api/team/leave");
    // Bob joined before Cy, so he owns the team now; Cy is the plain member.
    expect((await del("cy", id)).status).toBe(403);
    const up = await call(a, "cy", "POST", "/api/team/datasets", upload());
    expect((await del("bob", need(up.json.dataset).dataset_id)).status).toBe(200);
  });
});
