/** Users, sessions, 2FA challenges and the sign-in log (bun:sqlite; analytics stay in chDB). */
import { Database } from "bun:sqlite";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AuthEvent, Role, User } from "@audit-clue/contracts";

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const CHALLENGE_TTL_MS = 10 * 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;
/** A step-up approval releases one accusation for this long after the second factor. */
export const STEP_UP_TTL_MS = 10 * 60 * 1000;
export const WEBAUTHN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const ROLES: readonly Role[] = ["admin", "auditor", "viewer"];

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
  expires_at TEXT NOT NULL);`;

/** Columns added after the first release; ALTERed into existing databases. */
const CHALLENGE_COLUMNS: Record<string, string> = {
  purpose: "TEXT NOT NULL DEFAULT 'login'",
  draft_id: "TEXT",
  status: "TEXT NOT NULL DEFAULT 'pending'",
  approved_at: "TEXT",
  channel: "TEXT",
  used: "INTEGER NOT NULL DEFAULT 0",
};

type UserRow = {
  user_id: string;
  email: string;
  name: string;
  role: Role;
  phone: string;
  pw_hash: string;
  active: number;
  created_at: string;
  created_by: string | null;
};
export type ChallengePurpose = "login" | "stepup";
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

const now = () => new Date().toISOString();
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
  };
}

export class AuthStore {
  readonly db: Database;

  /** One auth database for all datasets: people log in once, whatever dataset is configured. */
  constructor(stateRoot: string) {
    mkdirSync(stateRoot, { recursive: true });
    this.db = new Database(join(stateRoot, "auth.sqlite"), { create: true, strict: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    const have = new Set(
      this.db
        .query<{ name: string }, []>("PRAGMA table_info(challenges)")
        .all()
        .map((c) => c.name),
    );
    for (const [col, type] of Object.entries(CHALLENGE_COLUMNS))
      if (!have.has(col)) this.db.exec(`ALTER TABLE challenges ADD COLUMN ${col} ${type}`);
  }

  createUser(u: {
    email: string;
    name: string;
    role: Role;
    phone: string;
    password: string;
    createdBy: string | null;
  }): User {
    if (!ROLES.includes(u.role)) throw new Error(`role must be one of ${ROLES.join(", ")}`);
    if (u.password.length < 12) throw new Error("password must have at least 12 characters");
    if (!/^\+\d{7,15}$/.test(u.phone)) throw new Error("phone must be in E.164 format, e.g. +4915112345678");
    const userId = "u-" + randomBytes(6).toString("hex");
    const email = u.email.trim().toLowerCase();
    this.db
      .query(
        "INSERT INTO users (user_id,email,name,role,phone,pw_hash,active,created_at,created_by) VALUES ($id,$email,$name,$role,$phone,$pw,1,$at,$by)",
      )
      .run({
        id: userId,
        email,
        name: u.name.trim(),
        role: u.role,
        phone: u.phone,
        pw: hashPassword(u.password),
        at: now(),
        by: u.createdBy,
      });
    this.log(userId, email, "user_created", `role=${u.role} by=${u.createdBy}`);
    return publicUser(this.user(userId)!);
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
    this.db.query("UPDATE users SET active = $a WHERE user_id = $id").run({ a: active ? 1 : 0, id: userId });
    if (!active) this.db.query("DELETE FROM sessions WHERE user_id = $id").run({ id: userId });
    this.log(userId, null, active ? "user_enabled" : "user_disabled", `by=${by}`);
    return publicUser(this.user(userId)!);
  }

  createChallenge(
    userId: string,
    verifyId: string,
    opts: { purpose?: ChallengePurpose; draftId?: string | null } = {},
  ): string {
    const id = randomBytes(24).toString("base64url");
    this.db
      .query(
        "INSERT INTO challenges (challenge_id,user_id,verify_id,expires_at,purpose,draft_id) VALUES ($c,$u,$v,$x,$p,$d)",
      )
      .run({
        c: id,
        u: userId,
        v: verifyId,
        x: later(CHALLENGE_TTL_MS),
        p: opts.purpose ?? "login",
        d: opts.draftId ?? null,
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

  createSession(userId: string): string {
    const token = randomBytes(32).toString("base64url");
    this.db
      .query("INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES ($t,$u,$x,$at)")
      .run({ t: sha256(token), u: userId, x: later(SESSION_TTL_MS), at: now() });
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
