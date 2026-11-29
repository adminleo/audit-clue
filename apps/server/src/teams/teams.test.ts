import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { gzipSync } from "node:zlib";
import { AuthError } from "../auth/routes.ts";
import type { Cloud } from "../cloud.ts";
import { parseUpload, storeDataset } from "./datasets.ts";
import { type Call, fakeCloud, type FakeCloud, labels } from "./fake-cloud.ts";
import { TABLE } from "./schema.ts";
import {
  createTeam,
  ensureTeam,
  personalTeamName,
  joinTeam,
  leaveTeam,
  newTeamCode,
  normaliseTeamCode,
  TEAM_CODE_ALPHABET,
  TEAM_CODE_LENGTH,
  type Team,
  teamOf,
  type Who,
} from "./teams.ts";

const person = (name: string): Who => ({
  email: `${name}@example.org`,
  name: `${name[0]!.toUpperCase()}${name.slice(1)} Tester`,
});
const ada = person("ada");
const bob = person("bob");
const cy = person("cy");
const di = person("di");

const CODE = /^[A-HJ-NP-Z]{6}$/;
const SAME_DAY = /^2030-01-01 \d\d:\d\d:\d\d\.000$/;

afterEach(() => setSystemTime());

/** Every step happens one second after the last, so "who joined first" never depends on the real clock. */
let clock = Date.parse("2030-01-01T00:00:00Z");
const tick = () => setSystemTime(new Date((clock += 1000)));

async function created(cloud: Cloud, who: Who, name = "Crew"): Promise<Team> {
  tick();
  const made = await createTeam(cloud, who, name);
  if (!("team" in made)) throw new Error("create refused");
  return made.team;
}
async function joined(cloud: Cloud, who: Who, code: string): Promise<Team> {
  tick();
  const made = await joinTeam(cloud, who, code);
  if (!("team" in made)) throw new Error(`join refused: ${made.refused}`);
  return made.team;
}
const dataset = () =>
  parseUpload({
    meta: JSON.stringify({
      name: "D",
      sources: [],
      ledger: { sourceColumns: ["a"], columns: ["a"], stats: {}, checks: [] },
      checks: [],
      skipped: [],
    }),
    tables: JSON.stringify([{ path: "t.csv", meta: [], columns: ["a"], rows: [["1"]] }]),
    documents: JSON.stringify([{ path: "d.pdf", format: "pdf", method: "docling", markdown: "# D" }]),
    ledger: new Uint8Array(gzipSync("a\n1\n")),
  });
const mine = (tables: FakeCloud["tables"], table: string, team: string) =>
  (tables[table] ?? []).filter((r) => r.team_id === team);
const everyTable = Object.values(TABLE);
const datasetTables = [TABLE.ledger, TABLE.tables, TABLE.documents, TABLE.datasets];

describe("join codes", () => {
  test("six letters from A-Z without I and O", () => {
    expect(TEAM_CODE_ALPHABET).toHaveLength(24);
    expect(TEAM_CODE_ALPHABET).not.toMatch(/[IO]/);
    expect(TEAM_CODE_LENGTH).toBe(6);
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const code = newTeamCode();
      expect(code).toMatch(CODE);
      for (const letter of code) seen.add(letter);
    }
    // Every letter of the alphabet turns up (no letter is out of reach), and only those.
    expect([...seen].sort().join("")).toBe(TEAM_CODE_ALPHABET);
  });

  test("codes of many teams are all different and come from that alphabet", async () => {
    const { cloud } = fakeCloud();
    const codes = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const team = await created(cloud, person(`user${i}`), "Team");
      expect(team.code).toMatch(CODE);
      codes.add(team.code);
    }
    expect(codes.size).toBe(40);
  });

  test("a code that is already taken is never handed out again", async () => {
    const { cloud } = fakeCloud();
    const queue = ["AAAAAA", "AAAAAA", "AAAAAA", "BBBBBB"];
    const next = () => queue.shift() ?? "CCCCCC";
    const first = await createTeam(cloud, ada, "One", next);
    const second = await createTeam(cloud, bob, "Two", next);
    if (!("team" in first) || !("team" in second)) throw new Error("create refused");
    expect(first.team.code).toBe("AAAAAA");
    expect(second.team.code).toBe("BBBBBB");
  });

  test("typed codes: any case, spaces and dashes ignored", () => {
    expect(normaliseTeamCode(" abc-def ")).toBe("ABCDEF");
    expect(normaliseTeamCode("a b\tc - d–e f")).toBe("ABCDEF");
  });
});

describe("create and join", () => {
  test("the creator is the first member and the owner; ClickHouse stores no owner", async () => {
    const { cloud, tables } = fakeCloud();
    const team = await created(cloud, ada, "  Audit Crew  ");
    expect(team).toMatchObject({ name: "Audit Crew", owner_email: ada.email });
    expect(team.team_id).toMatch(/^t-[0-9a-f]{12}$/);
    expect(team.code).toMatch(CODE);
    expect(team.members).toEqual([{ email: ada.email, name: ada.name, joined_at: team.created_at, owner: true }]);
    expect(new Date(team.created_at).toISOString()).toBe(team.created_at);
    expect(await teamOf(cloud, ada.email)).toEqual(team);
    expect(await teamOf(cloud, bob.email)).toBeNull();
    // Exactly the contract's columns, no owner column anywhere.
    expect(tables[TABLE.teams]).toEqual([
      { team_id: team.team_id, name: "Audit Crew", code: team.code, created_at: expect.stringMatching(SAME_DAY) },
    ]);
    expect(tables[TABLE.members]).toEqual([
      { team_id: team.team_id, email: ada.email, name: ada.name, joined_at: expect.stringMatching(SAME_DAY) },
    ]);
  });

  test("in a team with others: no second team, no joining another", async () => {
    const { cloud, tables } = fakeCloud();
    const first = await created(cloud, ada, "Ada's");
    await joined(cloud, bob, first.code);
    const other = await created(cloud, cy, "Cy's");
    expect(await createTeam(cloud, ada, "Again")).toEqual({ refused: "in_team" });
    expect(await joinTeam(cloud, ada, other.code)).toEqual({ refused: "in_team" });
    // A member is refused before the code is looked at, wrong code or not.
    expect(await joinTeam(cloud, ada, "WRONGS")).toEqual({ refused: "in_team" });
    expect((await teamOf(cloud, ada.email))?.team_id).toBe(first.team_id);
    expect((await teamOf(cloud, cy.email))?.members).toHaveLength(1);
    expect(tables[TABLE.teams]).toHaveLength(2);
    expect(tables[TABLE.members]).toHaveLength(3);
  });

  test("alone in a team, joining another takes what it shared along and the old team goes away", async () => {
    const { cloud, tables } = fakeCloud();
    const solo = await created(cloud, ada, "Ada's");
    const stored = await storeDataset(cloud, { teamId: solo.team_id, user: ada, upload: dataset() });
    const crew = await created(cloud, bob, "Crew");
    const team = await joined(cloud, ada, crew.code);
    expect(team.members.map((m) => m.email)).toEqual([bob.email, ada.email]);
    expect((await teamOf(cloud, ada.email))?.team_id).toBe(crew.team_id);
    for (const table of datasetTables) {
      expect(mine(tables, table, solo.team_id)).toEqual([]);
      expect(mine(tables, table, crew.team_id).map((r) => r.dataset_id)).toEqual([stored.dataset_id]);
    }
    expect(tables[TABLE.teams]!.map((t) => t.team_id)).toEqual([crew.team_id]);
    // Alone in a team, typing its own code changes nothing.
    const cys = await created(cloud, cy, "Cy's");
    expect(await joinTeam(cloud, cy, cys.code)).toMatchObject({ team: { team_id: cys.team_id } });
    expect(tables[TABLE.teams]).toHaveLength(2);
  });

  test("alone in a team, creating another moves what it shared to the new one", async () => {
    const { cloud, tables } = fakeCloud();
    const solo = await created(cloud, ada, "Ada's");
    const stored = await storeDataset(cloud, { teamId: solo.team_id, user: ada, upload: dataset() });
    const renamed = await created(cloud, ada, "Audit Crew");
    expect((await teamOf(cloud, ada.email))?.name).toBe("Audit Crew");
    expect(mine(tables, TABLE.datasets, renamed.team_id).map((r) => r.dataset_id)).toEqual([stored.dataset_id]);
    expect(tables[TABLE.teams]!.map((t) => t.team_id)).toEqual([renamed.team_id]);
  });

  test("someone in no team gets a personal team named after them, once; a member keeps their team", async () => {
    const { cloud, tables } = fakeCloud();
    tick();
    const first = await ensureTeam(cloud, ada);
    expect(first).toMatchObject({ created: true, team: { name: "Ada Tester's team", owner_email: ada.email } });
    expect(await ensureTeam(cloud, ada)).toEqual({ team: first.team, created: false });
    await joined(cloud, bob, first.team.code);
    expect((await ensureTeam(cloud, bob)).team.team_id).toBe(first.team.team_id);
    expect(tables[TABLE.teams]).toHaveLength(1);
    expect(personalTeamName("  ")).toBe("My team");
    expect(personalTeamName("x".repeat(80))).toHaveLength(60);
  });

  test("joining by code (any case, dashes, spaces) adds members after the earlier ones", async () => {
    const { cloud } = fakeCloud();
    const { code } = await created(cloud, ada);
    await joined(cloud, bob, code.toLowerCase());
    await joined(cloud, cy, `${code.slice(0, 3)}-${code.slice(3)}`.toLowerCase());
    const team = await joined(cloud, di, ` ${code.slice(0, 2)} ${code.slice(2, 4)} ${code.slice(4)} `);
    expect(team.members.map((m) => m.email)).toEqual([ada.email, bob.email, cy.email, di.email]);
    expect(team.members.map((m) => m.owner)).toEqual([true, false, false, false]);
    expect(team.members.map((m) => m.name)).toEqual([ada.name, bob.name, cy.name, di.name]);
    expect(team.owner_email).toBe(ada.email);
    expect((await teamOf(cloud, di.email))?.team_id).toBe(team.team_id);
  });

  test("an unknown or malformed code is refused and nothing changes", async () => {
    const { cloud, tables, calls } = fakeCloud();
    await created(cloud, ada);
    calls.length = 0;
    expect(await joinTeam(cloud, bob, "ZZZZZZ")).toEqual({ refused: "unknown_code" });
    for (const malformed of ["", "ABC", "AIOIOI", "ABCDEFG"])
      expect(await joinTeam(cloud, bob, malformed)).toEqual({ refused: "unknown_code" });
    expect(await teamOf(cloud, bob.email)).toBeNull();
    expect(tables[TABLE.members]).toHaveLength(1);
    // Only the well-formed code was looked up.
    expect(calls.flatMap((c) => (c.params.code === undefined ? [] : [c.params.code]))).toEqual(["ZZZZZZ"]);
  });

  test("a team that cannot get its first member is not left behind", async () => {
    const { cloud, tables } = fakeCloud({
      fail: (c) => (c.sql.startsWith(`INSERT INTO ${TABLE.members}`) ? "Code: 241. memory" : null),
    });
    const err = await createTeam(cloud, ada, "Crew").catch((e) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(err.status).toBe(502);
    expect(tables[TABLE.teams]).toEqual([]);
    expect(await teamOf(cloud, ada.email)).toBeNull();
  });
});

describe("owner: the earliest joined", () => {
  test("ownership passes to the earliest-joined member left, again and again", async () => {
    const { cloud } = fakeCloud();
    const { code } = await created(cloud, ada);
    await joined(cloud, di, code);
    await joined(cloud, bob, code);
    await joined(cloud, cy, code);
    // Di joined before Bob and Cy, so Di is next, whatever the alphabet says.
    expect(await leaveTeam(cloud, ada.email)).toMatchObject({
      dissolved: false,
      owner_email: di.email,
      owner_changed: true,
    });
    const team = (await teamOf(cloud, bob.email))!;
    expect(team.owner_email).toBe(di.email);
    expect(team.members.map((m) => [m.email, m.owner])).toEqual([
      [di.email, true],
      [bob.email, false],
      [cy.email, false],
    ]);
    // A member leaving who is not the owner changes nothing about ownership.
    expect(await leaveTeam(cloud, bob.email)).toMatchObject({ owner_email: di.email, owner_changed: false });
    expect(await leaveTeam(cloud, di.email)).toMatchObject({ owner_email: cy.email, owner_changed: true });
    expect((await teamOf(cloud, cy.email))?.owner_email).toBe(cy.email);
  });

  test("members that joined in the same millisecond: the smallest email owns", async () => {
    const { cloud, tables } = fakeCloud();
    const team = await created(cloud, ada);
    const joined_at = "2031-05-05 10:00:00.000";
    for (const email of ["zed@example.org", "amy@example.org", "max@example.org"])
      tables[TABLE.members]!.push({ team_id: team.team_id, email, name: email, joined_at });
    await leaveTeam(cloud, ada.email);
    const left = (await teamOf(cloud, "zed@example.org"))!;
    expect(left.members.map((m) => m.email)).toEqual(["amy@example.org", "max@example.org", "zed@example.org"]);
    expect(left.owner_email).toBe("amy@example.org");
  });
});

describe("leave", () => {
  test("a member leaving touches only their membership", async () => {
    const { cloud, calls } = fakeCloud();
    const team = await created(cloud, ada);
    await joined(cloud, bob, team.code);
    calls.length = 0;
    expect(await leaveTeam(cloud, bob.email)).toEqual({
      team_id: team.team_id,
      dissolved: false,
      owner_email: ada.email,
      owner_changed: false,
    });
    expect(labels(calls.filter((c) => !c.sql.startsWith("SELECT")))).toEqual([`DELETE ${TABLE.members}`]);
    expect(calls.find((c) => c.sql.startsWith("DELETE"))!.params).toEqual({ team_id: team.team_id, email: bob.email });
    expect(await teamOf(cloud, bob.email)).toBeNull();
    expect((await teamOf(cloud, ada.email))?.members).toHaveLength(1);
  });

  test("without a team there is nothing to leave; afterwards one can create or join again", async () => {
    const { cloud } = fakeCloud();
    expect(await leaveTeam(cloud, ada.email)).toBeNull();
    const first = await created(cloud, ada, "First");
    const other = await created(cloud, bob, "Other");
    await leaveTeam(cloud, ada.email);
    expect((await joined(cloud, ada, other.code)).members.map((m) => m.email)).toEqual([bob.email, ada.email]);
    expect(first.team_id).not.toBe(other.team_id);
  });

  test("the last member leaving deletes the datasets, the team row, then the membership", async () => {
    const { cloud, calls, tables } = fakeCloud();
    const team = await created(cloud, ada);
    const kept = await created(cloud, bob, "Kept");
    await storeDataset(cloud, { teamId: team.team_id, user: ada, upload: dataset() });
    await storeDataset(cloud, { teamId: team.team_id, user: ada, upload: dataset() });
    await storeDataset(cloud, { teamId: kept.team_id, user: bob, upload: dataset() });
    for (const table of datasetTables) expect(mine(tables, table, team.team_id).length).toBeGreaterThan(0);
    calls.length = 0;

    expect(await leaveTeam(cloud, ada.email)).toEqual({
      team_id: team.team_id,
      dissolved: true,
      owner_email: null,
      owner_changed: false,
    });
    const deletes = calls.filter((c) => c.sql.startsWith("DELETE"));
    expect(labels(deletes)).toEqual([
      `DELETE ${TABLE.ledger}`,
      `DELETE ${TABLE.tables}`,
      `DELETE ${TABLE.documents}`,
      `DELETE ${TABLE.datasets}`,
      `DELETE ${TABLE.teams}`,
      `DELETE ${TABLE.members}`,
    ]);
    for (const d of deletes.slice(0, 5)) expect(d.params).toEqual({ team_id: team.team_id });
    expect(deletes[5]!.params).toEqual({ team_id: team.team_id, email: ada.email });
    // The team is gone everywhere; the other team is untouched.
    for (const table of everyTable) expect(mine(tables, table, team.team_id)).toEqual([]);
    expect(await teamOf(cloud, ada.email)).toBeNull();
    expect(await joinTeam(cloud, cy, team.code)).toEqual({ refused: "unknown_code" });
    for (const table of datasetTables) expect(mine(tables, table, kept.team_id).length).toBeGreaterThan(0);
    expect((await teamOf(cloud, bob.email))?.team_id).toBe(kept.team_id);
  });

  test("if deleting the datasets fails the person stays a member and the leave can be repeated", async () => {
    let broken = true;
    const { cloud, tables } = fakeCloud({
      fail: (c) => (broken && c.sql.startsWith(`DELETE FROM ${TABLE.documents}`) ? "Code: 1. down" : null),
    });
    const team = await created(cloud, ada);
    await storeDataset(cloud, { teamId: team.team_id, user: ada, upload: dataset() });
    const err = await leaveTeam(cloud, ada.email).catch((e) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(err.status).toBe(502);
    expect(err.message).toContain("not deleted");
    expect(mine(tables, TABLE.members, team.team_id)).toHaveLength(1);
    expect(mine(tables, TABLE.teams, team.team_id)).toHaveLength(1);
    expect((await teamOf(cloud, ada.email))?.team_id).toBe(team.team_id);

    broken = false;
    expect((await leaveTeam(cloud, ada.email))?.dissolved).toBe(true);
    for (const table of everyTable) expect(mine(tables, table, team.team_id)).toEqual([]);
  });

  test("a dissolve that stopped before its last step leaves nobody stuck in a team that is gone", async () => {
    let broken = true;
    const { cloud, tables } = fakeCloud({
      fail: (c) => (broken && c.sql.startsWith(`DELETE FROM ${TABLE.members}`) ? "Code: 1. down" : null),
    });
    const team = await created(cloud, ada);
    expect((await leaveTeam(cloud, ada.email).catch((e) => e)).status).toBe(502);
    expect(mine(tables, TABLE.teams, team.team_id)).toEqual([]);
    expect(mine(tables, TABLE.members, team.team_id)).toHaveLength(1);

    broken = false;
    // The membership of a team that no longer exists is dropped when it is next read, and a new team can be made.
    expect(await teamOf(cloud, ada.email)).toBeNull();
    expect(mine(tables, TABLE.members, team.team_id)).toEqual([]);
    expect(await createTeam(cloud, ada, "Fresh")).toMatchObject({ team: { name: "Fresh" } });
  });
});

describe("shared by two servers", () => {
  test("a team made through one client is seen, joined and left through another, by email", async () => {
    const a = fakeCloud();
    const serverB = a.connect();
    const team = await created(a.cloud, ada);
    // Ada has a different local account on server B; only her email is the same.
    expect((await teamOf(serverB, ada.email))?.team_id).toBe(team.team_id);
    const withBob = await joined(serverB, bob, team.code);
    expect(await createTeam(serverB, ada, "Second")).toEqual({ refused: "in_team" });
    expect(withBob.members.map((m) => m.email)).toEqual([ada.email, bob.email]);
    expect((await teamOf(a.cloud, bob.email))?.members).toHaveLength(2);
    expect(await leaveTeam(serverB, ada.email)).toMatchObject({ owner_email: bob.email, owner_changed: true });
    expect((await teamOf(a.cloud, bob.email))?.owner_email).toBe(bob.email);
  });
});

describe("SQL discipline", () => {
  const evil = "x'); DROP TABLE audit_clue_teams.teams; --";
  const hostile: Who = { email: `${evil}@example.org`, name: evil };

  test("no person's text is ever part of the SQL; every value is bound or row data", async () => {
    const { cloud, calls } = fakeCloud();
    const made = await createTeam(cloud, hostile, evil, () => "QQQQQQ");
    if (!("team" in made)) throw new Error("create refused");
    await joinTeam(cloud, { email: "other@example.org", name: evil }, "qqq-qqq");
    await joinTeam(cloud, { email: evil, name: evil }, evil);
    await teamOf(cloud, hostile.email);
    await leaveTeam(cloud, "other@example.org");
    await leaveTeam(cloud, hostile.email);
    for (const call of calls) {
      expect(call.sql).not.toContain("DROP TABLE");
      expect(call.sql).not.toContain("example.org");
      expect(call.sql).not.toContain("QQQQQQ");
    }
    expect(calls.some((c) => c.params.email === hostile.email)).toBe(true);
    const inserted = calls.filter((c) => c.sql === `INSERT INTO ${TABLE.teams} FORMAT JSONEachRow`);
    expect(JSON.parse(inserted[0]!.body as string)).toMatchObject({ name: evil, code: "QQQQQQ" });
  });

  test("every read waits for the writes before it (select_sequential_consistency)", async () => {
    const { cloud, calls } = fakeCloud();
    const team = await created(cloud, ada);
    await joined(cloud, bob, team.code);
    await leaveTeam(cloud, ada.email);
    const reads: Call[] = calls.filter((c) => c.sql.startsWith("SELECT"));
    expect(reads.length).toBeGreaterThan(5);
    for (const read of reads) expect(read.url.searchParams.get("select_sequential_consistency")).toBe("1");
  });
});
