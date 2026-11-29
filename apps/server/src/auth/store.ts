/** Users, sessions, 2FA challenges and the sign-in log (bun:sqlite; analytics stay in chDB). */
import { Database } from "bun:sqlite";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { AccountSession, AuthEvent, Role, User } from "@audit-clue/contracts";

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const CHALLENGE_TTL_MS = 10 * 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;
/** A step-up approval releases one accusation for this long after the second factor. */
export const STEP_UP_TTL_MS = 10 * 60 * 1000;
export const WEBAUTHN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const ROLES: readonly Role[] = ["admin", "auditor", "viewer"];
export type UserStatus = "pending" | "active" | "rejected" | "disabled";
/** Version of the terms + privacy text a self-signup consents to (apps/web/src/pages/Legal.tsx). */
export const CONSENT_VERSION = "2026-11-28";
export const SIGNUP_TTL_MS = 30 * 60 * 1000;
/** Signups started per client IP / per phone number within SIGNUP_WINDOW_MS. */
export const SIGNUP_LIMIT_IP = 5;
export const SIGNUP_LIMIT_PHONE = 3;
export const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
export const SIGNUP_RETENTION_MS = 24 * 60 * 60 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','auditor','viewer')), phone TEXT NOT NULL, pw_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, created_by TEXT);
CREATE TABLE IF NOT EXISTS challenges (
  challenge_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(user_id), verify_id TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(user_id), expires_at TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS auth_events (ts TEXT NOT NULL, user_id TEXT, email TEXT, event TEXT NOT NULL, detail TEXT);
CREATE TABLE IF NOT EXISTS passkeys (
  credential_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(user_id), public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0, transports TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, last_used_at TEXT);
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('register','login')), user_id TEXT, challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS signups (
  signup_id TEXT PRIMARY KEY, planned_user_id TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL,
  organisation TEXT NOT NULL, phone TEXT NOT NULL, pw_hash TEXT, method TEXT NOT NULL CHECK (method IN ('password','passkey')),
  consent_at TEXT NOT NULL, consent_version TEXT NOT NULL, ip TEXT NOT NULL, duplicate INTEGER NOT NULL DEFAULT 0,
  verify_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', channel TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS signups_ip ON signups (ip, created_at);
CREATE INDEX IF NOT EXISTS signups_phone ON signups (phone, created_at);
CREATE TABLE IF NOT EXISTS teams (
  team_id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT UNIQUE NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(user_id), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS team_members (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id), team_id TEXT NOT NULL REFERENCES teams(team_id),
  joined_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS team_members_team ON team_members (team_id, joined_at);`;

/** User columns added for self-signup; `active` stays and always equals status = 'active'. */
const USER_COLUMNS: Record<string, string> = {
  status: "TEXT NOT NULL DEFAULT 'active'",
  organisation: "TEXT",
  consent_at: "TEXT",
  consent_version: "TEXT",
  approved_by: "TEXT",
  approved_at: "TEXT",
  /** Profile picture: its MIME type (the file is state/avatars/{user_id}) and when it changed (cache key). */
  avatar_type: "TEXT",
  avatar_at: "TEXT",
};

/** Columns added after the first release; ALTERed into existing databases. */
const CHALLENGE_COLUMNS: Record<string, string> = {
  purpose: "TEXT NOT NULL DEFAULT 'login'",
  draft_id: "TEXT",
  status: "TEXT NOT NULL DEFAULT 'pending'",
  approved_at: "TEXT",
  channel: "TEXT",
  used: "INTEGER NOT NULL DEFAULT 0",
  /** Purpose "phone": the number being confirmed; it replaces the user's phone once the challenge is approved. */
  new_phone: "TEXT",
};

/** Where a session was opened, shown on the account page. */
const SESSION_COLUMNS: Record<string, string> = { user_agent: "TEXT", ip: "TEXT" };

export type UserRow = {
  user_id: string;
  email: string;
  name: string;
  role: Role;
  phone: string;
  pw_hash: string;
  active: number;
  created_at: string;
  created_by: string | null;
  status: UserStatus;
  organisation: string | null;
  consent_at: string | null;
  consent_version: string | null;
  approved_by: string | null;
  approved_at: string | null;
  avatar_type: string | null;
  avatar_at: string | null;
};
export type SignupRow = {
  signup_id: string;
  planned_user_id: string;
  email: string;
  name: string;
  organisation: string;
  phone: string;
  pw_hash: string | null;
  method: "password" | "passkey";
  consent_at: string;
  consent_version: string;
  ip: string;
  duplicate: number;
  verify_id: string;
  status: ChallengeStatus;
  channel: string | null;
  attempts: number;
  done: number;
  created_at: string;
  expires_at: string;
};
export type ChallengePurpose = "login" | "stepup" | "phone";
export type ChallengeStatus = "pending" | "approved" | "rejected" | "failed" | "expired";
export type ChallengeRow = {
  challenge_id: string;
  user_id: string;
  verify_id: string;
  attempts: number;
  expires_at: string;
  done: number;
  purpose: ChallengePurpose;
  draft_id: string | null;
  status: ChallengeStatus;
  approved_at: string | null;
  channel: string | null;
  used: number;
  new_phone: string | null;
};
export type PasskeyRow = {
  credential_id: string;
  user_id: string;
  public_key: Uint8Array;
  counter: number;
  transports: string;
  created_at: string;
  last_used_at: string | null;
};

/** Join codes: A-Z without I and O (24 letters, nothing to misread), 6 of them. */
export const TEAM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const TEAM_CODE_LENGTH = 6;

export type TeamMember = { user_id: string; name: string; email: string; joined_at: string; owner: boolean };
export type Team = {
  team_id: string;
  name: string;
  code: string;
  owner_id: string;
  created_at: string;
  /** Earliest joined first. */
  members: TeamMember[];
};
type TeamRow = Omit<Team, "members">;
/** Why a team could not be created or joined; the routes turn it into 409 / 404. */
export type TeamOutcome = { team: Team } | { refused: "in_team" | "unknown_code" };

/** A fresh join code from crypto.getRandomValues. Bytes past the last whole multiple of 24 are skipped: no letter is likelier. */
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

const now = () => new Date().toISOString();
const newUserId = () => "u-" + randomBytes(6).toString("hex");
const later = (ms: number) => new Date(Date.now() + ms).toISOString();
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${scryptSync(password, salt, 32).toString("hex")}`;
}

export function checkPassword(password: string, stored: string): boolean {
  const [, salt, digest] = stored.split("$");
  if (!salt || !digest) return false;
  const test = scryptSync(password, Buffer.from(salt, "hex"), 32);
  return timingSafeEqual(test, Buffer.from(digest, "hex"));
}

export function publicUser(u: UserRow): User {
  return {
    user_id: u.user_id,
    email: u.email,
    name: u.name,
    role: u.role,
    phone_hint: "•••" + u.phone.slice(-3),
    active: Boolean(u.active),
    created_at: u.created_at,
    created_by: u.created_by,
    status: u.status,
    organisation: u.organisation,
    consent_at: u.consent_at,
    approved_by: u.approved_by,
    approved_at: u.approved_at,
    avatar_url: u.avatar_type ? `/api/users/${u.user_id}/avatar?v=${encodeURIComponent(u.avatar_at ?? "")}` : null,
  };
}

/** Session handle shown to the user: a prefix of the token hash, never the token. */
const sessionId = (tokenHash: string) => tokenHash.slice(0, 16);

/** Where a session was opened (browser user agent, client IP), shown on the account page. */
export type SessionMeta = { userAgent?: string | null; ip?: string | null };

export class AuthStore {
  readonly db: Database;
  readonly avatarDir: string;
  /** Where join codes come from; tests swap it to force collisions. */
  teamCode: () => string = newTeamCode;

  /** One auth database for all datasets: people log in once, whatever dataset is configured. */
  constructor(stateRoot: string) {
    mkdirSync(stateRoot, { recursive: true });
    this.avatarDir = join(stateRoot, "avatars");
    this.db = new Database(join(stateRoot, "auth.sqlite"), { create: true, strict: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    const userCols = new Set(
      this.db
        .query<{ name: string }, []>("PRAGMA table_info(users)")
        .all()
        .map((c) => c.name),
    );
    for (const [col, type] of Object.entries(USER_COLUMNS))
      if (!userCols.has(col)) {
        this.db.exec(`ALTER TABLE users ADD COLUMN ${col} ${type}`);
        // Existing accounts were created by an admin: active, or disabled if switched off.
        if (col === "status") this.db.exec("UPDATE users SET status = 'disabled' WHERE active = 0");
      }
    const have = new Set(
      this.db
        .query<{ name: string }, []>("PRAGMA table_info(challenges)")
        .all()
        .map((c) => c.name),
    );
    for (const [col, type] of Object.entries(CHALLENGE_COLUMNS))
      if (!have.has(col)) this.db.exec(`ALTER TABLE challenges ADD COLUMN ${col} ${type}`);
    const sessionCols = new Set(
      this.db
        .query<{ name: string }, []>("PRAGMA table_info(sessions)")
        .all()
        .map((c) => c.name),
    );
    for (const [col, type] of Object.entries(SESSION_COLUMNS))
      if (!sessionCols.has(col)) this.db.exec(`ALTER TABLE sessions ADD COLUMN ${col} ${type}`);
  }

  createUser(u: {
    email: string;
    name: string;
    role: Role;
    phone: string;
    password: string;
    createdBy: string | null;
  }): User {
    if (u.password.length < 12) throw new Error("password must have at least 12 characters");
    const userId = this.insertUser({ ...u, pwHash: hashPassword(u.password), status: "active" });
    this.log(userId, u.email.trim().toLowerCase(), "user_created", `role=${u.role} by=${u.createdBy}`);
    return publicUser(this.user(userId)!);
  }

  /** Low-level insert; `pwHash` "" means no password (passkey only), `active` follows `status`. */
  insertUser(u: {
    userId?: string;
    email: string;
    name: string;
    role: Role;
    phone: string;
    pwHash: string;
    status: UserStatus;
    createdBy: string | null;
    organisation?: string | null;
    consentAt?: string | null;
    consentVersion?: string | null;
  }): string {
    if (!ROLES.includes(u.role)) throw new Error(`role must be one of ${ROLES.join(", ")}`);
    if (!/^\+\d{7,15}$/.test(u.phone)) throw new Error("phone must be in E.164 format, e.g. +4915112345678");
    const userId = u.userId ?? newUserId();
    this.db
      .query(
        `INSERT INTO users (user_id,email,name,role,phone,pw_hash,active,created_at,created_by,status,organisation,consent_at,consent_version)
         VALUES ($id,$email,$name,$role,$phone,$pw,$active,$at,$by,$status,$org,$cat,$cv)`,
      )
      .run({
        id: userId,
        email: u.email.trim().toLowerCase(),
        name: u.name.trim(),
        role: u.role,
        phone: u.phone,
        pw: u.pwHash,
        active: u.status === "active" ? 1 : 0,
        at: now(),
        by: u.createdBy,
        status: u.status,
        org: u.organisation ?? null,
        cat: u.consentAt ?? null,
        cv: u.consentVersion ?? null,
      });
    return userId;
  }

  user(userId: string): UserRow | null {
    return this.db.query<UserRow, { id: string }>("SELECT * FROM users WHERE user_id = $id").get({ id: userId });
  }

  userByEmail(email: string): UserRow | null {
    return this.db
      .query<UserRow, { e: string }>("SELECT * FROM users WHERE email = $e")
      .get({ e: email.trim().toLowerCase() });
  }

  users(): User[] {
    return this.db.query<UserRow, []>("SELECT * FROM users ORDER BY created_at").all().map(publicUser);
  }

  activeAdmins(): number {
    return this.db
      .query<{ n: number }, []>("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1")
      .get()!.n;
  }

  setActive(userId: string, active: boolean, by: string): User {
    this.db
      .query("UPDATE users SET active = $a, status = $s WHERE user_id = $id")
      .run({ a: active ? 1 : 0, s: active ? "active" : "disabled", id: userId });
    if (!active) this.db.query("DELETE FROM sessions WHERE user_id = $id").run({ id: userId });
    this.log(userId, null, active ? "user_enabled" : "user_disabled", `by=${by}`);
    return publicUser(this.user(userId)!);
  }

  pendingUsers(): User[] {
    return this.db
      .query<UserRow, []>("SELECT * FROM users WHERE status = 'pending' ORDER BY created_at")
      .all()
      .map(publicUser);
  }

  /** Pending → active with a role, or → rejected. Returns null if the user is not pending (anymore). */
  decide(userId: string, decision: { approve: true; role: Role } | { approve: false }, by: string): User | null {
    const changed = decision.approve
      ? this.db
          .query(
            "UPDATE users SET status = 'active', active = 1, role = $r, approved_by = $by, approved_at = $at WHERE user_id = $id AND status = 'pending'",
          )
          .run({ r: decision.role, by, at: now(), id: userId }).changes
      : this.db
          .query(
            "UPDATE users SET status = 'rejected', active = 0, approved_by = $by, approved_at = $at WHERE user_id = $id AND status = 'pending'",
          )
          .run({ by, at: now(), id: userId }).changes;
    if (!changed) return null;
    this.log(
      userId,
      null,
      decision.approve ? "signup_approved" : "signup_rejected",
      decision.approve ? `role=${decision.role} by=${by}` : `by=${by}`,
    );
    return publicUser(this.user(userId)!);
  }

  /** Signups started from this IP and for this phone within the window (both count every attempt). */
  recentSignups(ip: string, phone: string): { ip: number; phone: number } {
    const since = new Date(Date.now() - SIGNUP_WINDOW_MS).toISOString();
    const n = (col: "ip" | "phone", v: string) =>
      this.db
        .query<{ n: number }, { v: string; s: string }>(
          `SELECT count(*) AS n FROM signups WHERE ${col} = $v AND created_at >= $s`,
        )
        .get({ v, s: since })!.n;
    return { ip: n("ip", ip), phone: n("phone", phone) };
  }

  createSignup(s: {
    email: string;
    name: string;
    organisation: string;
    phone: string;
    pwHash: string | null;
    method: "password" | "passkey";
    ip: string;
    duplicate: boolean;
    verifyId: string;
  }): string {
    const id = randomBytes(24).toString("base64url");
    // Signup records only serve verification and the rate limit: drop them after a day.
    this.db
      .query("DELETE FROM signups WHERE created_at < $c")
      .run({ c: new Date(Date.now() - SIGNUP_RETENTION_MS).toISOString() });
    this.db
      .query(
        `INSERT INTO signups (signup_id,planned_user_id,email,name,organisation,phone,pw_hash,method,consent_at,consent_version,ip,duplicate,verify_id,created_at,expires_at)
         VALUES ($id,$uid,$email,$name,$org,$phone,$pw,$m,$at,$cv,$ip,$dup,$v,$at,$x)`,
      )
      .run({
        id,
        uid: newUserId(),
        email: s.email.trim().toLowerCase(),
        name: s.name.trim(),
        org: s.organisation.trim(),
        phone: s.phone,
        pw: s.pwHash,
        m: s.method,
        at: now(),
        cv: CONSENT_VERSION,
        ip: s.ip,
        dup: s.duplicate ? 1 : 0,
        v: s.verifyId,
        x: later(SIGNUP_TTL_MS),
      });
    return id;
  }

  /** The signup; a pending one past its expiry reads as expired. */
  signup(signupId: string): SignupRow | null {
    const r = this.db
      .query<SignupRow, { id: string }>("SELECT * FROM signups WHERE signup_id = $id")
      .get({ id: signupId });
    if (r && r.status === "pending" && r.expires_at < now()) return { ...r, status: "expired" };
    return r;
  }

  signupByVerifyId(verifyId: string): SignupRow | null {
    const r = this.db
      .query<{ signup_id: string }, { v: string }>("SELECT signup_id FROM signups WHERE verify_id = $v")
      .get({ v: verifyId });
    return r ? this.signup(r.signup_id) : null;
  }

  /** The signup if a code may still be typed for it, and counts this attempt. */
  useSignup(signupId: string): SignupRow | null {
    const r = this.signup(signupId);
    if (!r || r.status !== "pending" || r.attempts >= MAX_CODE_ATTEMPTS) return null;
    this.db.query("UPDATE signups SET attempts = attempts + 1 WHERE signup_id = $id").run({ id: signupId });
    return r;
  }

  settleSignup(signupId: string, status: Exclude<ChallengeStatus, "pending">, channel: string | null = null) {
    const r = this.signup(signupId);
    if (!r || r.status !== "pending") return false;
    this.db
      .query("UPDATE signups SET status = $s, channel = $ch WHERE signup_id = $id AND status = 'pending'")
      .run({ s: status, ch: channel, id: signupId });
    return true;
  }

  /** Marks a verified signup as turned into an account (once). */
  finishSignup(signupId: string) {
    return (
      this.db
        .query("UPDATE signups SET done = 1, pw_hash = NULL WHERE signup_id = $id AND done = 0")
        .run({ id: signupId }).changes === 1
    );
  }

  createChallenge(
    userId: string,
    verifyId: string,
    opts: { purpose?: ChallengePurpose; draftId?: string | null; newPhone?: string | null } = {},
  ): string {
    const id = randomBytes(24).toString("base64url");
    this.db
      .query(
        "INSERT INTO challenges (challenge_id,user_id,verify_id,expires_at,purpose,draft_id,new_phone) VALUES ($c,$u,$v,$x,$p,$d,$n)",
      )
      .run({
        c: id,
        u: userId,
        v: verifyId,
        x: later(CHALLENGE_TTL_MS),
        p: opts.purpose ?? "login",
        d: opts.draftId ?? null,
        n: opts.newPhone ?? null,
      });
    return id;
  }

  /** The challenge with its status; a pending one past its expiry reads as expired. */
  challenge(challengeId: string): ChallengeRow | null {
    const c = this.db
      .query<ChallengeRow, { c: string }>("SELECT * FROM challenges WHERE challenge_id = $c")
      .get({ c: challengeId });
    if (c && c.status === "pending" && c.expires_at < now()) return { ...c, status: "expired" };
    return c;
  }

  challengeByVerifyId(verifyId: string): ChallengeRow | null {
    const c = this.db
      .query<{ challenge_id: string }, { v: string }>("SELECT challenge_id FROM challenges WHERE verify_id = $v")
      .get({ v: verifyId });
    return c ? this.challenge(c.challenge_id) : null;
  }

  /** The challenge if a code may still be typed for it, and counts this attempt. */
  useChallenge(challengeId: string): ChallengeRow | null {
    const c = this.challenge(challengeId);
    if (!c || c.done || c.status !== "pending" || c.attempts >= MAX_CODE_ATTEMPTS) return null;
    this.db.query("UPDATE challenges SET attempts = attempts + 1 WHERE challenge_id = $c").run({ c: challengeId });
    return c;
  }

  /** Pending → approved/rejected/failed; a decided or expired challenge never changes again. */
  settleChallenge(challengeId: string, status: Exclude<ChallengeStatus, "pending">, channel: string | null = null) {
    const c = this.challenge(challengeId);
    if (!c || c.status !== "pending") return false;
    this.db
      .query(
        "UPDATE challenges SET status = $s, channel = $ch, approved_at = $at WHERE challenge_id = $c AND status = 'pending'",
      )
      .run({ s: status, ch: channel, at: status === "approved" ? now() : null, c: challengeId });
    return true;
  }

  /** Marks a login challenge as turned into a session (once). */
  finishChallenge(challengeId: string) {
    return (
      this.db.query("UPDATE challenges SET done = 1 WHERE challenge_id = $c AND done = 0").run({ c: challengeId })
        .changes === 1
    );
  }

  /** The newest step-up approval of this user for this draft, if it is at most STEP_UP_TTL_MS old and unused. */
  freshStepUp(userId: string, draftId: string): ChallengeRow | null {
    return this.db
      .query<ChallengeRow, { u: string; d: string; since: string }>(
        `SELECT * FROM challenges WHERE purpose = 'stepup' AND user_id = $u AND draft_id = $d AND status = 'approved'
         AND used = 0 AND approved_at >= $since ORDER BY approved_at DESC LIMIT 1`,
      )
      .get({ u: userId, d: draftId, since: new Date(Date.now() - STEP_UP_TTL_MS).toISOString() });
  }

  /** For the sender: uses up the fresh step-up for this draft, so one approval releases one accusation. */
  consumeStepUp(userId: string, draftId: string): ChallengeRow | null {
    const c = this.freshStepUp(userId, draftId);
    if (!c) return null;
    const ok =
      this.db.query("UPDATE challenges SET used = 1 WHERE challenge_id = $c AND used = 0").run({ c: c.challenge_id })
        .changes === 1;
    return ok ? c : null;
  }

  addPasskey(p: {
    userId: string;
    credentialId: string;
    publicKey: Uint8Array;
    counter: number;
    transports: string[];
  }) {
    this.db
      .query(
        "INSERT INTO passkeys (credential_id,user_id,public_key,counter,transports,created_at) VALUES ($id,$u,$pk,$n,$t,$at)",
      )
      .run({
        id: p.credentialId,
        u: p.userId,
        pk: p.publicKey,
        n: p.counter,
        t: JSON.stringify(p.transports),
        at: now(),
      });
  }

  passkey(credentialId: string): PasskeyRow | null {
    return this.db
      .query<PasskeyRow, { id: string }>("SELECT * FROM passkeys WHERE credential_id = $id")
      .get({ id: credentialId });
  }

  passkeys(userId: string): PasskeyRow[] {
    return this.db
      .query<PasskeyRow, { u: string }>("SELECT * FROM passkeys WHERE user_id = $u ORDER BY created_at")
      .all({ u: userId });
  }

  touchPasskey(credentialId: string, counter: number) {
    this.db
      .query("UPDATE passkeys SET counter = $n, last_used_at = $at WHERE credential_id = $id")
      .run({ n: counter, at: now(), id: credentialId });
  }

  deletePasskey(userId: string, credentialId: string) {
    return this.db
      .query("DELETE FROM passkeys WHERE credential_id = $id AND user_id = $u")
      .run({ id: credentialId, u: userId }).changes;
  }

  deletePasskeys(userId: string) {
    return this.db.query("DELETE FROM passkeys WHERE user_id = $u").run({ u: userId }).changes;
  }

  saveWebauthnChallenge(kind: "register" | "login", challenge: string, userId: string | null): string {
    const id = randomBytes(18).toString("base64url");
    this.db.query("DELETE FROM webauthn_challenges WHERE expires_at < $n").run({ n: now() });
    this.db
      .query("INSERT INTO webauthn_challenges (id,kind,user_id,challenge,expires_at) VALUES ($id,$k,$u,$c,$x)")
      .run({ id, k: kind, u: userId, c: challenge, x: later(WEBAUTHN_CHALLENGE_TTL_MS) });
    return id;
  }

  /** The stored WebAuthn challenge, deleted on read: every challenge is single use. */
  takeWebauthnChallenge(id: string, kind: "register" | "login"): { user_id: string | null; challenge: string } | null {
    const row = this.db
      .query<{ user_id: string | null; challenge: string; expires_at: string }, { id: string; k: string }>(
        "DELETE FROM webauthn_challenges WHERE id = $id AND kind = $k RETURNING user_id, challenge, expires_at",
      )
      .get({ id, k: kind });
    return row && row.expires_at >= now() ? row : null;
  }

  createSession(userId: string, meta: SessionMeta = {}): string {
    const token = randomBytes(32).toString("base64url");
    this.db
      .query(
        "INSERT INTO sessions (token_hash,user_id,expires_at,created_at,user_agent,ip) VALUES ($t,$u,$x,$at,$ua,$ip)",
      )
      .run({
        t: sha256(token),
        u: userId,
        x: later(SESSION_TTL_MS),
        at: now(),
        ua: meta.userAgent?.slice(0, 300) ?? null,
        ip: meta.ip ?? null,
      });
    return token;
  }

  sessionUser(token: string | null | undefined): UserRow | null {
    if (!token) return null;
    return this.db
      .query<UserRow, { t: string; n: string }>(
        "SELECT u.* FROM sessions s JOIN users u USING (user_id) WHERE s.token_hash = $t AND s.expires_at > $n AND u.active = 1",
      )
      .get({ t: sha256(token), n: now() });
  }

  deleteSession(token: string) {
    this.db.query("DELETE FROM sessions WHERE token_hash = $t").run({ t: sha256(token) });
  }

  /** The user's live sessions, newest first; `current` marks the one holding `token`. */
  sessions(userId: string, token: string | null): AccountSession[] {
    const mine = token ? sha256(token) : "";
    return this.db
      .query<
        { token_hash: string; created_at: string; expires_at: string; user_agent: string | null; ip: string | null },
        { u: string; n: string }
      >(
        "SELECT token_hash, created_at, expires_at, user_agent, ip FROM sessions WHERE user_id = $u AND expires_at > $n ORDER BY created_at DESC",
      )
      .all({ u: userId, n: now() })
      .map((s) => ({
        session_id: sessionId(s.token_hash),
        created_at: s.created_at,
        expires_at: s.expires_at,
        user_agent: s.user_agent,
        ip: s.ip,
        current: s.token_hash === mine,
      }));
  }

  /** Ends the user's sessions except the one holding `keep`; one by id when `only` is given. Returns how many ended. */
  endSessions(userId: string, keep: string | null, only?: string): number {
    const keepHash = keep ? sha256(keep) : "";
    const rows = this.db
      .query<{ token_hash: string }, { u: string }>("SELECT token_hash FROM sessions WHERE user_id = $u")
      .all({ u: userId })
      .filter((s) => s.token_hash !== keepHash && (only === undefined || sessionId(s.token_hash) === only));
    for (const s of rows) this.db.query("DELETE FROM sessions WHERE token_hash = $t").run({ t: s.token_hash });
    return rows.length;
  }

  updateProfile(userId: string, p: { name: string; organisation: string | null }) {
    this.db
      .query("UPDATE users SET name = $n, organisation = $o WHERE user_id = $u")
      .run({ u: userId, n: p.name.trim(), o: p.organisation?.trim() || null });
  }

  setPassword(userId: string, password: string) {
    this.db.query("UPDATE users SET pw_hash = $p WHERE user_id = $u").run({ u: userId, p: hashPassword(password) });
  }

  setPhone(userId: string, phone: string) {
    if (!/^\+\d{7,15}$/.test(phone)) throw new Error("phone must be in E.164 format");
    this.db.query("UPDATE users SET phone = $p WHERE user_id = $u").run({ u: userId, p: phone });
  }

  avatarPath(userId: string): string {
    // User ids are generated ("u-" + hex); the check keeps a crafted id out of the path anyway.
    if (!/^[\w-]+$/.test(userId)) throw new Error("bad user id");
    return join(this.avatarDir, userId);
  }

  /** Stores (or with `null` removes) the user's picture; the file is written before the row points at it. */
  async setAvatar(userId: string, image: { type: string; bytes: Uint8Array } | null) {
    const path = this.avatarPath(userId);
    if (image) {
      mkdirSync(this.avatarDir, { recursive: true });
      await Bun.write(path, image.bytes);
    } else rmSync(path, { force: true });
    this.db
      .query("UPDATE users SET avatar_type = $t, avatar_at = $at WHERE user_id = $u")
      .run({ u: userId, t: image?.type ?? null, at: image ? now() : null });
  }

  /** The team `userId` belongs to, with its members. */
  teamOf(userId: string): Team | null {
    const row = this.db
      .query<TeamRow, { u: string }>("SELECT t.* FROM teams t JOIN team_members m USING (team_id) WHERE m.user_id = $u")
      .get({ u: userId });
    return row ? this.withMembers(row) : null;
  }

  team(teamId: string): Team | null {
    const row = this.db.query<TeamRow, { t: string }>("SELECT * FROM teams WHERE team_id = $t").get({ t: teamId });
    return row ? this.withMembers(row) : null;
  }

  private withMembers(row: TeamRow): Team {
    const members = this.db
      .query<Omit<TeamMember, "owner">, { t: string }>(
        `SELECT m.user_id, u.name, u.email, m.joined_at FROM team_members m JOIN users u USING (user_id)
         WHERE m.team_id = $t ORDER BY m.joined_at, m.rowid`,
      )
      .all({ t: row.team_id });
    return { ...row, members: members.map((m) => ({ ...m, owner: m.user_id === row.owner_id })) };
  }

  private inTeam(userId: string): boolean {
    return Boolean(this.db.query("SELECT 1 FROM team_members WHERE user_id = $u").get({ u: userId }));
  }

  private freshTeamCode(): string {
    for (let i = 0; i < 100; i++) {
      const code = this.teamCode();
      if (!this.db.query("SELECT 1 FROM teams WHERE code = $c").get({ c: code })) return code;
    }
    throw new Error("no free team code");
  }

  /** Creates a team owned by `userId` (who becomes its first member); refused when they are in a team already. */
  createTeam(userId: string, name: string): TeamOutcome {
    const user = this.user(userId);
    if (!user) throw new Error("unknown user");
    return this.db.transaction((): TeamOutcome => {
      if (this.inTeam(userId)) return { refused: "in_team" };
      const teamId = "t-" + randomBytes(6).toString("hex");
      const at = now();
      this.db
        .query("INSERT INTO teams (team_id,name,code,owner_id,created_at) VALUES ($id,$n,$c,$o,$at)")
        .run({ id: teamId, n: name.trim(), c: this.freshTeamCode(), o: userId, at });
      this.db
        .query("INSERT INTO team_members (user_id,team_id,joined_at) VALUES ($u,$t,$at)")
        .run({ u: userId, t: teamId, at });
      this.log(userId, user.email, "team_created", `team=${teamId}`);
      return { team: this.team(teamId)! };
    })();
  }

  /** Joins the team with this code (any case, spaces and dashes ignored). A member is refused before the code is checked. */
  joinTeam(userId: string, code: string): TeamOutcome {
    const user = this.user(userId);
    if (!user) throw new Error("unknown user");
    return this.db.transaction((): TeamOutcome => {
      if (this.inTeam(userId)) return { refused: "in_team" };
      const row = this.db
        .query<TeamRow, { c: string }>("SELECT * FROM teams WHERE code = $c")
        .get({ c: normaliseTeamCode(code) });
      if (!row) return { refused: "unknown_code" };
      this.db
        .query("INSERT INTO team_members (user_id,team_id,joined_at) VALUES ($u,$t,$at)")
        .run({ u: userId, t: row.team_id, at: now() });
      this.log(userId, user.email, "team_joined", `team=${row.team_id}`);
      return { team: this.withMembers(row) };
    })();
  }

  /**
   * Leaves the user's team. The owner leaving hands ownership to the earliest-joined remaining member; the last member
   * leaving deletes the team (`dissolved`: the caller removes its datasets). Null when the user has no team.
   */
  leaveTeam(userId: string): { team_id: string; dissolved: boolean; owner_id: string | null } | null {
    const user = this.user(userId);
    if (!user) throw new Error("unknown user");
    return this.db.transaction(() => {
      const row = this.db
        .query<TeamRow, { u: string }>(
          "SELECT t.* FROM teams t JOIN team_members m USING (team_id) WHERE m.user_id = $u",
        )
        .get({ u: userId });
      if (!row) return null;
      const next = this.db
        .query<{ user_id: string; email: string }, { t: string; u: string }>(
          `SELECT m.user_id, u.email FROM team_members m JOIN users u USING (user_id)
           WHERE m.team_id = $t AND m.user_id != $u ORDER BY m.joined_at, m.rowid LIMIT 1`,
        )
        .get({ t: row.team_id, u: userId });
      if (!next) {
        this.db.query("DELETE FROM team_members WHERE team_id = $t").run({ t: row.team_id });
        this.db.query("DELETE FROM teams WHERE team_id = $t").run({ t: row.team_id });
        this.log(userId, user.email, "team_dissolved", `team=${row.team_id}`);
        return { team_id: row.team_id, dissolved: true, owner_id: null };
      }
      let owner = row.owner_id;
      if (owner === userId) {
        owner = next.user_id;
        this.db.query("UPDATE teams SET owner_id = $o WHERE team_id = $t").run({ o: owner, t: row.team_id });
        this.log(next.user_id, next.email, "team_owner_changed", `team=${row.team_id} from=${userId}`);
      }
      this.db.query("DELETE FROM team_members WHERE user_id = $u").run({ u: userId });
      this.log(userId, user.email, "team_left", `team=${row.team_id}`);
      return { team_id: row.team_id, dissolved: false, owner_id: owner };
    })();
  }

  /** The user's own sign-in log, newest first. */
  userEvents(userId: string, limit = 20): AuthEvent[] {
    return this.db
      .query<AuthEvent, { u: string; l: number }>(
        "SELECT * FROM auth_events WHERE user_id = $u ORDER BY ts DESC LIMIT $l",
      )
      .all({ u: userId, l: limit });
  }

  log(userId: string | null, email: string | null, event: string, detail: string | null = null) {
    this.db
      .query("INSERT INTO auth_events (ts,user_id,email,event,detail) VALUES ($ts,$u,$e,$ev,$d)")
      .run({ ts: now(), u: userId, e: email, ev: event, d: detail });
  }

  events(limit = 200): AuthEvent[] {
    return this.db
      .query<AuthEvent, { l: number }>("SELECT * FROM auth_events ORDER BY ts DESC LIMIT $l")
      .all({ l: limit });
  }
}
