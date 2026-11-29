import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthStore, newTeamCode, normaliseTeamCode, TEAM_CODE_ALPHABET, TEAM_CODE_LENGTH } from "../auth/store.ts";

let dir: string;
let store: AuthStore;
let ids: Record<"ada" | "bob" | "cy" | "di", string>;

const CODE = /^[A-HJ-NP-Z]{6}$/;

function teamOf(userId: string) {
  const team = store.teamOf(userId);
  if (!team) throw new Error("expected a team");
  return team;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teams-"));
  store = new AuthStore(dir);
  const user = (name: string, n: number) =>
    store.createUser({
      email: `${name}@example.org`,
      name: `${name[0]!.toUpperCase()}${name.slice(1)} Tester`,
      role: "viewer",
      phone: `+49151000000${n}0`,
      password: "correct horse battery",
      createdBy: "test",
    }).user_id;
  ids = { ada: user("ada", 1), bob: user("bob", 2), cy: user("cy", 3), di: user("di", 4) };
});
afterEach(() => {
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
});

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

  test("a created team gets a code from that alphabet; codes of many teams are all different", () => {
    const codes = new Set<string>();
    const users = Array.from({ length: 40 }, (_, i) =>
      store.createUser({
        email: `u${i}@example.org`,
        name: `User ${i}`,
        role: "viewer",
        phone: "+4915100000099",
        password: "correct horse battery",
        createdBy: "test",
      }),
    );
    for (const u of users) {
      const made = store.createTeam(u.user_id, "Team");
      if (!("team" in made)) throw new Error("create refused");
      expect(made.team.code).toMatch(CODE);
      codes.add(made.team.code);
    }
    expect(codes.size).toBe(40);
  });

  test("a code that is already taken is never handed out again", () => {
    const queue = ["AAAAAA", "AAAAAA", "AAAAAA", "BBBBBB"];
    store.teamCode = () => queue.shift() ?? "CCCCCC";
    const first = store.createTeam(ids.ada, "One");
    const second = store.createTeam(ids.bob, "Two");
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
  test("the creator owns the team and is its first member", () => {
    const made = store.createTeam(ids.ada, "  Audit Crew  ");
    if (!("team" in made)) throw new Error("create refused");
    const { team } = made;
    expect(team.name).toBe("Audit Crew");
    expect(team.owner_id).toBe(ids.ada);
    expect(team.team_id).toMatch(/^t-[0-9a-f]{12}$/);
    expect(team.members).toHaveLength(1);
    expect(team.members[0]).toMatchObject({
      user_id: ids.ada,
      name: "Ada Tester",
      email: "ada@example.org",
      owner: true,
    });
    expect(new Date(team.created_at).toISOString()).toBe(team.created_at);
    expect(new Date(team.members[0]!.joined_at).toISOString()).toBe(team.members[0]!.joined_at);
    expect(store.teamOf(ids.ada)).toEqual(team);
    expect(store.team(team.team_id)).toEqual(team);
    expect(store.teamOf(ids.bob)).toBeNull();
  });

  test("one team per user: no second team, no joining another while in one", () => {
    const ada = store.createTeam(ids.ada, "Ada's");
    const bob = store.createTeam(ids.bob, "Bob's");
    if (!("team" in ada) || !("team" in bob)) throw new Error("create refused");
    expect(store.createTeam(ids.ada, "Again")).toEqual({ refused: "in_team" });
    expect(store.joinTeam(ids.ada, bob.team.code)).toEqual({ refused: "in_team" });
    // A member is refused before the code is looked at, wrong code or not.
    expect(store.joinTeam(ids.ada, "WRONGS")).toEqual({ refused: "in_team" });
    expect(teamOf(ids.ada).team_id).toBe(ada.team.team_id);
    expect(teamOf(ids.bob).members).toHaveLength(1);
  });

  test("joining by code (any case, with dashes or spaces) adds the member after the earlier ones", () => {
    const made = store.createTeam(ids.ada, "Crew");
    if (!("team" in made)) throw new Error("create refused");
    const code = made.team.code;
    const bob = store.joinTeam(ids.bob, code.toLowerCase());
    const cy = store.joinTeam(ids.cy, `${code.slice(0, 3)}-${code.slice(3)}`.toLowerCase());
    const di = store.joinTeam(ids.di, ` ${code.slice(0, 2)} ${code.slice(2, 4)} ${code.slice(4)} `);
    for (const r of [bob, cy, di]) expect("team" in r).toBe(true);
    const team = teamOf(ids.ada);
    expect(team.members.map((m) => m.user_id)).toEqual([ids.ada, ids.bob, ids.cy, ids.di]);
    expect(team.members.map((m) => m.owner)).toEqual([true, false, false, false]);
    expect(teamOf(ids.di).team_id).toBe(team.team_id);
  });

  test("an unknown code is refused and nothing changes", () => {
    store.createTeam(ids.ada, "Crew");
    expect(store.joinTeam(ids.bob, "ZZZZZZ")).toEqual({ refused: "unknown_code" });
    expect(store.joinTeam(ids.bob, "")).toEqual({ refused: "unknown_code" });
    expect(store.teamOf(ids.bob)).toBeNull();
  });

  test("the database itself holds one team per user", () => {
    const made = store.createTeam(ids.ada, "Crew");
    if (!("team" in made)) throw new Error("create refused");
    expect(() =>
      store.db
        .query("INSERT INTO team_members (user_id,team_id,joined_at) VALUES ($u,$t,$at)")
        .run({ u: ids.ada, t: made.team.team_id, at: new Date().toISOString() }),
    ).toThrow();
  });
});

describe("leave", () => {
  test("a member leaving keeps the team and its owner", () => {
    const made = store.createTeam(ids.ada, "Crew");
    if (!("team" in made)) throw new Error("create refused");
    store.joinTeam(ids.bob, made.team.code);
    expect(store.leaveTeam(ids.bob)).toEqual({ team_id: made.team.team_id, dissolved: false, owner_id: ids.ada });
    expect(store.teamOf(ids.bob)).toBeNull();
    expect(teamOf(ids.ada).members.map((m) => m.user_id)).toEqual([ids.ada]);
    expect(teamOf(ids.ada).owner_id).toBe(ids.ada);
  });

  test("the owner leaving hands the team to the earliest-joined remaining member", () => {
    const made = store.createTeam(ids.ada, "Crew");
    if (!("team" in made)) throw new Error("create refused");
    store.joinTeam(ids.bob, made.team.code);
    store.joinTeam(ids.cy, made.team.code);
    store.joinTeam(ids.di, made.team.code);
    expect(store.leaveTeam(ids.ada)).toEqual({ team_id: made.team.team_id, dissolved: false, owner_id: ids.bob });
    const team = teamOf(ids.bob);
    expect(team.owner_id).toBe(ids.bob);
    expect(team.members.map((m) => [m.user_id, m.owner])).toEqual([
      [ids.bob, true],
      [ids.cy, false],
      [ids.di, false],
    ]);
    // The next owner leaving passes it on again.
    expect(store.leaveTeam(ids.bob)?.owner_id).toBe(ids.cy);
    expect(teamOf(ids.di).owner_id).toBe(ids.cy);
  });

  test("the last member leaving dissolves the team; its code stops working", () => {
    const made = store.createTeam(ids.ada, "Crew");
    if (!("team" in made)) throw new Error("create refused");
    store.joinTeam(ids.bob, made.team.code);
    expect(store.leaveTeam(ids.ada)?.dissolved).toBe(false);
    expect(store.leaveTeam(ids.bob)).toEqual({ team_id: made.team.team_id, dissolved: true, owner_id: null });
    expect(store.team(made.team.team_id)).toBeNull();
    expect(store.teamOf(ids.bob)).toBeNull();
    expect(store.joinTeam(ids.cy, made.team.code)).toEqual({ refused: "unknown_code" });
    expect(store.db.query("SELECT count(*) AS n FROM team_members").get()).toEqual({ n: 0 });
  });

  test("someone without a team leaves nothing; after leaving a user can create or join again", () => {
    expect(store.leaveTeam(ids.ada)).toBeNull();
    const first = store.createTeam(ids.ada, "First");
    const other = store.createTeam(ids.bob, "Other");
    if (!("team" in first) || !("team" in other)) throw new Error("create refused");
    store.leaveTeam(ids.ada);
    const joined = store.joinTeam(ids.ada, other.team.code);
    expect("team" in joined && joined.team.members.map((m) => m.user_id)).toEqual([ids.bob, ids.ada]);
  });
});

describe("event log", () => {
  test("team events are logged without the join code", () => {
    const made = store.createTeam(ids.ada, "Crew");
    if (!("team" in made)) throw new Error("create refused");
    store.joinTeam(ids.bob, made.team.code);
    store.leaveTeam(ids.ada);
    store.leaveTeam(ids.bob);
    const events = store.events().map((e) => e.event);
    for (const e of ["team_created", "team_joined", "team_owner_changed", "team_left", "team_dissolved"])
      expect(events).toContain(e);
    expect(JSON.stringify(store.events())).not.toContain(made.team.code);
  });
});
