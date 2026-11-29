/**
 * Teams in ClickHouse Cloud, shared by every local server (each has its own accounts, so a member is an email, lower
 * case, never a local user id). A team is one `teams` row plus one `team_members` row per member. There is no stored
 * owner: the owner is the member who joined first (ties: the smallest email), so ownership passes on by itself when
 * the owner leaves. SQL text is constant; every value is a bound query parameter or row data.
 *
 * Everyone is in a team: someone in none gets a personal one ("Ann Lee's team", `ensureTeam`) the first time their
 * team is asked for, so there is always somewhere to share a dataset to. Alone in a team, you can still create or
 * join another: what your team shared moves with you and the old team goes away (`leaveSolo`). In a team with others,
 * you leave first.
 *
 * Races are not guarded: "one team per email" and "a code is used once" are checked before the insert, so two people
 * creating or joining in the same instant could slip through. That is accepted for a small trusted team.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Cloud } from "../cloud.ts";
import { deleteTeamData } from "./datasets.ts";
import { chTime, ensureSchema, TABLE, viaCloud } from "./schema.ts";

/** Join codes: A-Z without I and O (24 letters, nothing to misread), 6 of them. */
export const TEAM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const TEAM_CODE_LENGTH = 6;
const CODE_FORMAT = new RegExp(`^[${TEAM_CODE_ALPHABET}]{${TEAM_CODE_LENGTH}}$`);

/** A fresh join code from crypto.getRandomValues. Bytes past the last whole multiple of 24 are skipped (no bias). */
export function newTeamCode(): string {
  const limit = 256 - (256 % TEAM_CODE_ALPHABET.length);
  const bytes = new Uint8Array(16);
  let code = "";
  while (code.length < TEAM_CODE_LENGTH) {
    crypto.getRandomValues(bytes);
    for (const b of bytes)
      if (b < limit && code.length < TEAM_CODE_LENGTH) code += TEAM_CODE_ALPHABET[b % TEAM_CODE_ALPHABET.length];
  }
  return code;
}

/** What a person types: any case, with spaces or dashes ("abc-def") ignored. */
export const normaliseTeamCode = (typed: string) => typed.toUpperCase().replace(/[\s\-\u2010-\u2015]+/g, "");

export type TeamMember = { email: string; name: string; joined_at: string; owner: boolean };
export type Team = {
  team_id: string;
  name: string;
  code: string;
  created_at: string;
  /** The member who joined first. */
  owner_email: string;
  /** Ordered by joined_at (then email), so the first one is the owner. */
  members: TeamMember[];
};
/** A person as the teams know them: the account's email (lower case) and display name. */
export type Who = { email: string; name: string };
/** Why a team could not be created or joined; the routes turn it into 409 / 404. */
export type TeamOutcome = { team: Team } | { refused: "in_team" | "unknown_code" };
export type LeaveResult = {
  team_id: string;
  /** The last member left: the team and its datasets are gone. */
  dissolved: boolean;
  /** The member who owns the team now; null when it was dissolved. */
  owner_email: string | null;
  /** The leaver was the owner and the team goes on, so ownership passed to `owner_email`. */
  owner_changed: boolean;
};

/** Every statement the team code sends; the fake ClickHouse of the tests answers exactly these. */
export const SQL = {
  teamOfEmail: `SELECT team_id FROM ${TABLE.members} WHERE email = {email:String} ORDER BY joined_at, team_id LIMIT 1`,
  team: `SELECT team_id, name, code, toUnixTimestamp64Milli(created_at) AS created_ms
         FROM ${TABLE.teams} WHERE team_id = {team_id:String} LIMIT 1`,
  teamOfCode: `SELECT team_id FROM ${TABLE.teams} WHERE code = {code:String} LIMIT 1`,
  members: `SELECT email, name, toUnixTimestamp64Milli(joined_at) AS joined_ms
            FROM ${TABLE.members} WHERE team_id = {team_id:String} ORDER BY joined_at, email`,
  deleteMember: `DELETE FROM ${TABLE.members} WHERE team_id = {team_id:String} AND email = {email:String}`,
  deleteTeam: `DELETE FROM ${TABLE.teams} WHERE team_id = {team_id:String}`,
} as const;

/**
 * What a solo team shared, copied to another team (`team_id` is the first column of every dataset table). The
 * `datasets` rows go last, so a dataset is listed in the new team only once all of it is there.
 */
const DATASET_TABLES = [TABLE.ledger, TABLE.tables, TABLE.documents, TABLE.datasets];
export const MOVE_SQL = DATASET_TABLES.map(
  (table) => `INSERT INTO ${table} SELECT {to:String}, * EXCEPT (team_id) FROM ${table} WHERE team_id = {from:String}`,
);

const IdRow = z.object({ team_id: z.string() });
const HeadRow = z.object({ team_id: z.string(), name: z.string(), code: z.string(), created_ms: z.coerce.number() });
const MemberRow = z.object({ email: z.string(), name: z.string(), joined_ms: z.coerce.number() });
type Head = z.infer<typeof HeadRow>;
type Member = z.infer<typeof MemberRow>;

/** Reads follow writes (a join, then the team; a leave, then the next check), so every read waits for them. */
const READ_SETTINGS = { select_sequential_consistency: 1 };
const read = <S extends z.ZodType>(cloud: Cloud, row: S, sql: string, params: Record<string, string>) =>
  cloud.query(row, sql, params, READ_SETTINGS);

const iso = (ms: number) => new Date(ms).toISOString();

function assemble(head: Head, members: Member[]): Team | null {
  const owner = members[0];
  if (!owner) return null;
  return {
    team_id: head.team_id,
    name: head.name,
    code: head.code,
    created_at: iso(head.created_ms),
    owner_email: owner.email,
    members: members.map((m, i) => ({ email: m.email, name: m.name, joined_at: iso(m.joined_ms), owner: i === 0 })),
  };
}

async function loadTeam(cloud: Cloud, teamId: string): Promise<Team | null> {
  const [head] = await read(cloud, HeadRow, SQL.team, { team_id: teamId });
  if (!head) return null;
  return assemble(head, await read(cloud, MemberRow, SQL.members, { team_id: teamId }));
}

/**
 * The team this email belongs to. A membership whose team row is gone (a dissolve that stopped before the last step)
 * is removed here, so nobody stays stuck in a team that no longer exists.
 */
async function myTeam(cloud: Cloud, email: string): Promise<Head | null> {
  const [mine] = await read(cloud, IdRow, SQL.teamOfEmail, { email });
  if (!mine) return null;
  const [head] = await read(cloud, HeadRow, SQL.team, { team_id: mine.team_id });
  if (!head) await cloud.exec(SQL.deleteMember, { team_id: mine.team_id, email });
  return head ?? null;
}

/** The team of this email with its members, or null. */
export function teamOf(cloud: Cloud, email: string): Promise<Team | null> {
  return viaCloud("Your team could not be read", async () => {
    await ensureSchema(cloud);
    const head = await myTeam(cloud, email);
    return head ? assemble(head, await read(cloud, MemberRow, SQL.members, { team_id: head.team_id })) : null;
  });
}

async function freshCode(cloud: Cloud, newCode: () => string): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const code = newCode();
    if (!(await read(cloud, IdRow, SQL.teamOfCode, { code })).length) return code;
  }
  throw new Error("no free team code");
}

/** Your team when you are its only member; null in no team; "shared" when others are in it too. */
async function soloTeam(cloud: Cloud, email: string): Promise<Head | null | "shared"> {
  const head = await myTeam(cloud, email);
  if (!head) return null;
  const members = await read(cloud, MemberRow, SQL.members, { team_id: head.team_id });
  return members.some((m) => m.email !== email) ? "shared" : head;
}

/**
 * Leaves a team you were alone in for `to`: what it shared is copied first, then deleted with the team and the old
 * membership. A failure part way leaves copies, never a loss; the old membership (joined earlier) stays your team
 * until the last step, so the move can be repeated.
 */
async function leaveSolo(cloud: Cloud, email: string, from: string, to: string): Promise<void> {
  for (const sql of MOVE_SQL) await cloud.exec(sql, { from, to });
  await deleteTeamData(cloud, from);
  await cloud.exec(SQL.deleteTeam, { team_id: from });
  await cloud.exec(SQL.deleteMember, { team_id: from, email });
}

/**
 * Creates a team with `who` as its first member (so its owner). Refused in a team with others; from a team you are
 * alone in, what it shared moves to the new one and the old one goes away.
 */
export function createTeam(
  cloud: Cloud,
  who: Who,
  name: string,
  newCode: () => string = newTeamCode,
): Promise<TeamOutcome> {
  return viaCloud("The team was not created", async () => {
    await ensureSchema(cloud);
    const current = await soloTeam(cloud, who.email);
    if (current === "shared") return { refused: "in_team" };
    const head = {
      team_id: "t-" + randomBytes(6).toString("hex"),
      name: name.trim(),
      code: await freshCode(cloud, newCode),
    };
    const at = new Date();
    await cloud.insert(TABLE.teams, [{ ...head, created_at: chTime(at) }]);
    try {
      await cloud.insert(TABLE.members, [
        { team_id: head.team_id, email: who.email, name: who.name, joined_at: chTime(at) },
      ]);
    } catch (err) {
      // A team nobody belongs to must not stay behind with a code that works.
      await cloud.exec(SQL.deleteTeam, { team_id: head.team_id }).catch(() => undefined);
      throw err;
    }
    if (current) await leaveSolo(cloud, who.email, current.team_id, head.team_id);
    const founder = { email: who.email, name: who.name, joined_at: at.toISOString(), owner: true };
    return { team: { ...head, created_at: at.toISOString(), owner_email: who.email, members: [founder] } };
  });
}

/**
 * Joins the team with this code (any case, spaces and dashes ignored). Refused in a team with others (before the code
 * is read); from a team you are alone in, what it shared moves along and the old one goes away.
 */
export function joinTeam(cloud: Cloud, who: Who, code: string): Promise<TeamOutcome> {
  return viaCloud("The team was not joined", async () => {
    await ensureSchema(cloud);
    const current = await soloTeam(cloud, who.email);
    if (current === "shared") return { refused: "in_team" };
    const typed = normaliseTeamCode(code);
    if (!CODE_FORMAT.test(typed)) return { refused: "unknown_code" };
    const [found] = await read(cloud, IdRow, SQL.teamOfCode, { code: typed });
    if (!found) return { refused: "unknown_code" };
    if (current?.team_id !== found.team_id) {
      await cloud.insert(TABLE.members, [
        { team_id: found.team_id, email: who.email, name: who.name, joined_at: chTime(new Date()) },
      ]);
      if (current) await leaveSolo(cloud, who.email, current.team_id, found.team_id);
    }
    const team = await loadTeam(cloud, found.team_id);
    return team ? { team } : { refused: "unknown_code" };
  });
}

/** The name of the team someone in none gets: "Ann Lee's team" (at most 60 characters, like any team name). */
export const personalTeamName = (name: string) => (name.trim() ? `${name.trim().slice(0, 53)}'s team` : "My team");

/** The team of `who`, made for them (a personal team) when they are in none. */
export async function ensureTeam(cloud: Cloud, who: Who): Promise<{ team: Team; created: boolean }> {
  const team = await teamOf(cloud, who.email);
  if (team) return { team, created: false };
  const made = await createTeam(cloud, who, personalTeamName(who.name));
  if ("team" in made) return { team: made.team, created: true };
  // Someone else's request made it in the meantime.
  const again = await teamOf(cloud, who.email);
  if (!again) throw new Error("no team could be made");
  return { team: again, created: false };
}

/**
 * Leaves the team of `email` (null when there is none). The last member leaving dissolves it: its datasets (all four
 * tables) and the team row go first, the membership last, so a failure part way leaves the person a member and the
 * leave can simply be repeated.
 */
export function leaveTeam(cloud: Cloud, email: string): Promise<LeaveResult | null> {
  return viaCloud("The team was not left", async () => {
    await ensureSchema(cloud);
    const [mine] = await read(cloud, IdRow, SQL.teamOfEmail, { email });
    if (!mine) return null;
    const members = await read(cloud, MemberRow, SQL.members, { team_id: mine.team_id });
    const others = members.filter((m) => m.email !== email);
    const dissolved = others.length === 0;
    if (dissolved) {
      await deleteTeamData(cloud, mine.team_id);
      await cloud.exec(SQL.deleteTeam, { team_id: mine.team_id });
    }
    await cloud.exec(SQL.deleteMember, { team_id: mine.team_id, email });
    return {
      team_id: mine.team_id,
      dissolved,
      owner_email: others[0]?.email ?? null,
      owner_changed: !dissolved && members[0]?.email === email,
    };
  });
}
