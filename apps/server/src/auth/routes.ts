/**
 * Login (password or passkey, then Vonage Verify), sessions, accusation step-up and user admin.
 * Every other /api route requires a session.
 *
 * Second factor: one Verify request per challenge runs the configured fallback chain (e.g. WhatsApp tap → SMS →
 * voice). A tap arrives as a signed Vonage callback; a typed SMS/voice code goes through /api/auth/verify. The
 * browser polls our own /api/auth/challenge/:id, never Vonage.
 *
 * Self-signup: the phone is verified with the same chain before anything is stored as a user; the account then
 * waits as `pending` until an admin approves it with a role (or rejects it). Only `active` users get sessions.
 */
import { z } from "zod";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import {
  type AccountSecurity,
  ApproveBody,
  type LoginResponse,
  PasswordChange,
  PhoneChange,
  ProfileUpdate,
  type Role,
  Role as RoleSchema,
  SignupRequest,
  type SignupResponse,
  type StepUpStatus,
} from "@audit-clue/contracts";
import { type CallbackOutcome, outcome, VerifyCallback, verifySignedCallback } from "./callback.ts";
import { ACCOUNT_LIMIT, IP_LIMIT, SlidingWindow, VERIFY_START_LIMIT } from "./limits.ts";
import { Passkeys, relyingPartyFromEnv } from "./passkey.ts";
import {
  AuthStore,
  type ChallengeRow,
  checkPassword,
  hashPassword,
  publicUser,
  SESSION_TTL_MS,
  SIGNUP_LIMIT_IP,
  SIGNUP_LIMIT_PHONE,
  type SessionMeta,
  type SignupRow,
  STEP_UP_TTL_MS,
  type UserRow,
} from "./store.ts";
import { type Verifier, verifierFromEnv } from "./verify.ts";

export const COOKIE = "ac_session";

export class AuthError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const LoginBody = z.object({ email: z.email(), password: z.string().min(1).max(256) });
const VerifyBody = z.object({ challenge_id: z.string().min(1), code: z.string().regex(/^\d{6}$/) });
const StepUpBody = z.object({ draft_id: z.string().min(1).max(200) });
const MockBody = z.object({ challenge_id: z.string().min(1), decision: z.enum(["approve", "reject"]) });
const WebauthnBody = z.object({ ticket: z.string().min(1), response: z.record(z.string(), z.unknown()) });
const NewUser = z.object({
  email: z.email(),
  name: z.string().trim().min(2).max(120),
  role: RoleSchema,
  phone: z.string().regex(/^\+\d{7,15}$/),
  password: z.string().min(12).max(256),
});
const ActiveBody = z.object({ active: z.boolean() });
const SignupCode = z.object({ code: z.string().regex(/^\d{6}$/) });
/** Profile pictures: small, and one of the formats every browser shows; the bytes are checked, not the header. */
const AVATAR_MAX_BYTES = 1024 * 1024;
const AVATAR_TYPES: Record<string, (b: Uint8Array) => boolean> = {
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) =>
    String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP",
};

/** Roles that may release an accusation (with step-up). */
const APPROVER_ROLES: readonly Role[] = ["admin", "auditor"];

type Req = Request & { cookies?: Map<string, string> | { get(name: string): string | null | undefined } };
/** Bun passes the server as second argument to route handlers; tests may leave it out. */
type Srv = { requestIP(req: Request): { address: string } | null } | undefined;
type Params<K extends string> = Req & { params: Record<K, string> };

function cookie(req: Req): string | null {
  const fromMap = req.cookies?.get(COOKIE);
  if (fromMap) return fromMap;
  const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return m?.[1] ?? null;
}

export type AuthHooks = {
  /** Whether `draftId` names an accusation draft in the request's dataset (step-up only binds to real drafts). */
  draftExists?: (req: Request, draftId: string) => Promise<boolean>;
  /** Freigeben starts only when the draft's last proof check said "proven" (a wrong accusation costs points). */
  draftProven?: (req: Request, draftId: string) => Promise<boolean>;
};

/** Pending and rejected accounts get a clear message and never a session; disabled ones the generic refusal. */
function refuseInactive(user: UserRow) {
  if (user.status === "pending") throw new AuthError(403, "your account is waiting for an admin to approve it");
  if (user.status === "rejected") throw new AuthError(403, "your signup was not approved");
}

export function createAuth(store: AuthStore, env: Record<string, string | undefined> = Bun.env, hooks: AuthHooks = {}) {
  const secure = (env.AUDIT_CLUE_ENV ?? "local") !== "local";
  const passkeyLogin2fa = env.AUTH_PASSKEY_2FA === "on";
  const trustProxy = env.AUTH_TRUST_PROXY === "on";
  const perIp = new SlidingWindow(IP_LIMIT.limit, IP_LIMIT.windowMs);
  const failedLogins = new SlidingWindow(ACCOUNT_LIMIT.limit, ACCOUNT_LIMIT.windowMs);
  const verifyStarts = new SlidingWindow(VERIFY_START_LIMIT.limit, VERIFY_START_LIMIT.windowMs);
  const passkeys = new Passkeys(store, relyingPartyFromEnv(env));
  let verifier: Verifier | null = null;
  const getVerifier = () => (verifier ??= verifierFromEnv(env));
  const setCookie = (token: string, maxAge: number) =>
    `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;

  /** The logged-in user, or a 401/403. */
  function requireUser(req: Req, role?: Role) {
    const user = store.sessionUser(cookie(req));
    if (!user) throw new AuthError(401, "login required");
    if (role && user.role !== role) throw new AuthError(403, `${role} only`);
    return user;
  }

  /** Client IP: the socket, or behind our Caddy (AUTH_TRUST_PROXY=on) the last X-Forwarded-For hop it appended. */
  function clientIp(req: Req, server: Srv): string {
    if (trustProxy) {
      const hops = (req.headers.get("x-forwarded-for") ?? "")
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean);
      if (hops.length) return hops.at(-1)!;
    }
    return server?.requestIP(req)?.address ?? "unknown";
  }

  /** Per-IP limit on the unauthenticated auth endpoints. */
  function limitIp(req: Req, server: Srv, route: string) {
    const ip = clientIp(req, server);
    if (perIp.hit(ip)) return ip;
    store.log(null, null, "rate_limited", `${route} ip=${ip}`);
    throw new AuthError(429, "too many requests, wait a minute");
  }

  /** What the browser and network say about a new session, for the account page's session list. */
  const metaOf = (req: Req, server: Srv): SessionMeta => ({
    userAgent: req.headers.get("user-agent"),
    ip: clientIp(req, server),
  });

  /** Starts a Verify request (the whole fallback chain) and stores the challenge. */
  async function startChallenge(
    user: { user_id: string; email: string; phone: string },
    purpose: "login" | "stepup" | "phone",
    opts: { draftId?: string | null; newPhone?: string } = {},
  ): Promise<LoginResponse> {
    const v = getVerifier();
    // Every Verify request costs money and reaches a phone: capped per user, checked before Vonage is called.
    if (!verifyStarts.hit(user.user_id)) {
      store.log(user.user_id, user.email, "2fa_limited", purpose);
      throw new AuthError(429, "too many confirmations requested, try again later");
    }
    // A phone change is confirmed on the new number: whoever holds it proves it before it becomes the 2FA phone.
    const to = opts.newPhone ?? user.phone;
    let verifyId: string;
    try {
      verifyId = await v.start(to);
    } catch (e) {
      store.log(user.user_id, user.email, "2fa_unavailable", (e as Error).message);
      throw new AuthError(503, "second factor unavailable");
    }
    const sent = { login: "2fa_sent", stepup: "stepup_sent", phone: "phone_sent" }[purpose];
    store.log(user.user_id, user.email, sent, opts.draftId ?? (opts.newPhone ? "•••" + to.slice(-3) : null));
    return {
      challenge_id: store.createChallenge(user.user_id, verifyId, {
        purpose,
        draftId: opts.draftId ?? null,
        newPhone: opts.newPhone ?? null,
      }),
      phone_hint: "•••" + to.slice(-3),
      channels: [...v.workflow],
      mock: v.mock,
    };
  }

  /** A Vonage callback (or the local mock tap) decided a challenge. */
  function settle(ch: ChallengeRow, result: CallbackOutcome, channel: string | null) {
    if (!result || !store.settleChallenge(ch.challenge_id, result, channel)) return;
    const event = `${ch.purpose === "login" ? "2fa" : ch.purpose}_${result}`;
    store.log(ch.user_id, null, event, [channel, ch.draft_id].filter(Boolean).join(" ") || null);
  }

  /** Login challenge → session cookie (once). */
  function sessionFor(ch: ChallengeRow, how: string, meta: SessionMeta) {
    if (!store.finishChallenge(ch.challenge_id)) throw new AuthError(410, "this login was already used, log in again");
    const token = store.createSession(ch.user_id, meta);
    store.log(ch.user_id, null, "login_ok", how);
    return { user: publicUser(store.user(ch.user_id)!), cookie: setCookie(token, SESSION_TTL_MS / 1000) };
  }

  /** Approved phone challenge → the confirmed number becomes the 2FA phone (once). */
  function applyPhone(ch: ChallengeRow) {
    if (!store.finishChallenge(ch.challenge_id) || !ch.new_phone)
      throw new AuthError(410, "this confirmation was already used, start again");
    store.setPhone(ch.user_id, ch.new_phone);
    store.log(ch.user_id, null, "phone_changed", "•••" + ch.new_phone.slice(-3));
    return publicUser(store.user(ch.user_id)!);
  }

  function stepUpStatus(userId: string, draftId: string): StepUpStatus {
    const fresh = store.freshStepUp(userId, draftId);
    return {
      draft_id: draftId,
      approved: Boolean(fresh),
      approved_at: fresh?.approved_at ?? null,
      expires_at: fresh?.approved_at
        ? new Date(new Date(fresh.approved_at).getTime() + STEP_UP_TTL_MS).toISOString()
        : null,
    };
  }

  /** A step-up or phone challenge belongs to the logged-in user who started it. */
  function ownChallenge(req: Req, ch: ChallengeRow | null) {
    if (!ch) throw new AuthError(404, "unknown challenge");
    if (ch.purpose !== "login" && requireUser(req).user_id !== ch.user_id)
      throw new AuthError(404, "unknown challenge");
    return ch;
  }

  function ownSignup(signupId: string): SignupRow {
    const su = store.signup(signupId);
    if (!su) throw new AuthError(404, "unknown signup");
    return su;
  }

  /** Where a signup stands; a verified password signup is turned into a pending account on first look. */
  function signupStatus(su: SignupRow) {
    if (su.status !== "approved") return su.status;
    if (su.done) return "submitted";
    if (su.method === "passkey") return "phone_verified";
    completeSignup(su);
    return "submitted";
  }

  function passkeySignup(signupId: string): SignupRow {
    const su = ownSignup(signupId);
    if (su.method !== "passkey" || su.status !== "approved" || su.done)
      throw new AuthError(409, "verify your phone first");
    return su;
  }

  /**
   * Verified phone → pending account (once). A taken email ends here without a trace in the users table, so the
   * person signing up sees the same "waiting for approval" either way; the sign-in log notes it for admins.
   */
  function completeSignup(
    su: SignupRow,
    credential?: { credentialId: string; publicKey: Uint8Array; counter: number; transports: string[] },
  ) {
    if (!store.finishSignup(su.signup_id)) return;
    if (su.duplicate || store.userByEmail(su.email)) {
      store.log(null, su.email, "signup_duplicate", "email exists, nothing created");
      return;
    }
    store.insertUser({
      userId: su.planned_user_id,
      email: su.email,
      name: su.name,
      role: "viewer",
      phone: su.phone,
      pwHash: su.pw_hash ?? "",
      status: "pending",
      createdBy: "signup",
      organisation: su.organisation,
      consentAt: su.consent_at,
      consentVersion: su.consent_version,
    });
    if (credential) store.addPasskey({ userId: su.planned_user_id, ...credential });
    store.log(su.planned_user_id, su.email, "signup_pending", `${su.organisation}; waiting for an admin`);
  }

  const routes = {
    "/api/auth/login": {
      POST: async (req: Req, server?: Srv) => {
        limitIp(req, server, "login");
        const body = LoginBody.parse(await req.json());
        const email = body.email.trim().toLowerCase();
        // Locked after ACCOUNT_LIMIT failures: same answer as a wrong password, even for the right one.
        if (failedLogins.blocked(email)) {
          store.log(null, email, "login_failed", "locked");
          throw new AuthError(401, "email or password is wrong");
        }
        const user = store.userByEmail(body.email);
        // Same answer for unknown user, wrong password and disabled account.
        if (!user || user.status === "disabled" || !checkPassword(body.password, user.pw_hash)) {
          store.log(user?.user_id ?? null, body.email, "login_failed", "password");
          failedLogins.hit(email);
          if (failedLogins.blocked(email)) store.log(user?.user_id ?? null, email, "login_locked", "15 min");
          throw new AuthError(401, "email or password is wrong");
        }
        if (!user.active) {
          store.log(user.user_id, body.email, "login_failed", user.status);
          refuseInactive(user);
        }
        // A registered passkey replaces the password as first factor.
        if (store.passkeys(user.user_id).length) {
          store.log(user.user_id, body.email, "login_failed", "password, passkey registered");
          throw new AuthError(409, "this account uses a passkey; choose “Use passkey”");
        }
        return Response.json(await startChallenge(user, "login"));
      },
    },

    /** Typed code from the SMS/voice step (or WhatsApp code channel). */
    "/api/auth/verify": {
      POST: async (req: Req, server?: Srv) => {
        limitIp(req, server, "verify");
        const body = VerifyBody.parse(await req.json());
        const ch = store.useChallenge(body.challenge_id);
        if (!ch) throw new AuthError(401, "code expired or too many attempts, start again");
        ownChallenge(req, ch);
        if (!(await getVerifier().check(ch.verify_id, body.code))) {
          const failed = { login: "login_failed", stepup: "stepup_failed", phone: "phone_failed" }[ch.purpose];
          store.log(ch.user_id, null, failed, "2fa code");
          throw new AuthError(401, "code is wrong");
        }
        settle(ch, "approved", "code");
        if (ch.purpose === "stepup") return Response.json(stepUpStatus(ch.user_id, ch.draft_id!));
        if (ch.purpose === "phone") return Response.json({ user: applyPhone(ch) });
        const s = sessionFor(ch, "code", metaOf(req, server));
        return Response.json({ user: s.user }, { headers: { "Set-Cookie": s.cookie } });
      },
    },

    /** Polled by the browser while the phone shows the WhatsApp prompt. */
    "/api/auth/challenge/:challenge_id": {
      GET: (req: Params<"challenge_id">, server?: Srv) => {
        const ch = ownChallenge(req, store.challenge(req.params.challenge_id));
        if (ch.status === "approved" && ch.purpose === "login") {
          const s = sessionFor(ch, ch.channel ?? "callback", metaOf(req, server));
          return Response.json(
            { status: "approved", channel: ch.channel, user: s.user },
            { headers: { "Set-Cookie": s.cookie } },
          );
        }
        if (ch.status === "approved" && ch.purpose === "phone" && !ch.done)
          return Response.json({ status: "approved", channel: ch.channel, user: applyPhone(ch) });
        return Response.json({ status: ch.status, channel: ch.channel, user: null });
      },
    },

    /**
     * Vonage Verify status callback (public; needs a public URL: the deployed server, or a tunnel locally).
     * Answers 204 for anything correctly signed so Vonage does not retry, 401 for anything else.
     */
    "/api/auth/vonage/callback": {
      POST: async (req: Req) => {
        const secret = env.VONAGE_SIGNATURE_SECRET;
        if (!secret) throw new AuthError(503, "callbacks are not configured");
        const raw = await req.text();
        try {
          verifySignedCallback(req.headers.get("authorization"), raw, secret);
        } catch (e) {
          store.log(null, null, "callback_rejected", (e as Error).message);
          throw new AuthError(401, "invalid signature");
        }
        const parsed = VerifyCallback.safeParse(JSON.parse(raw));
        if (parsed.success) {
          const result = outcome(parsed.data);
          const ch = store.challengeByVerifyId(parsed.data.request_id);
          if (ch) settle(ch, result, parsed.data.channel ?? null);
          const su = ch ? null : store.signupByVerifyId(parsed.data.request_id);
          if (su && result) store.settleSignup(su.signup_id, result, parsed.data.channel ?? null);
        }
        return new Response(null, { status: 204 });
      },
    },

    /** Local mock only: stands in for the WhatsApp tap ("yes"/"no") that Vonage would report by callback. */
    "/api/auth/mock/tap": {
      POST: async (req: Req) => {
        if (!getVerifier().mock) throw new AuthError(404, "no such endpoint");
        const body = MockBody.parse(await req.json());
        const decision = body.decision === "approve" ? "approved" : "rejected";
        const su = store.signup(body.challenge_id);
        if (su) store.settleSignup(su.signup_id, decision, "mock_tap");
        else settle(ownChallenge(req, store.challenge(body.challenge_id)), decision, "mock_tap");
        return Response.json({ ok: true });
      },
    },

    /** Starts the second factor bound to exactly one accusation draft. */
    "/api/auth/stepup": {
      POST: async (req: Req) => {
        const user = requireUser(req);
        if (!APPROVER_ROLES.includes(user.role))
          throw new AuthError(403, "only admins and auditors release accusations");
        const { draft_id } = StepUpBody.parse(await req.json());
        if (hooks.draftExists && !(await hooks.draftExists(req, draft_id)))
          throw new AuthError(404, `no draft ${draft_id}`);
        if (hooks.draftProven && !(await hooks.draftProven(req, draft_id)))
          throw new AuthError(409, "Freigeben needs the proof check to say proven for this draft");
        return Response.json(await startChallenge(user, "stepup", { draftId: draft_id }));
      },
    },

    /** Whether the logged-in user holds a fresh (≤ 10 min) step-up approval for this draft. */
    "/api/auth/stepup/:draft_id": {
      GET: (req: Params<"draft_id">) => Response.json(stepUpStatus(requireUser(req).user_id, req.params.draft_id)),
    },

    "/api/auth/passkey/register/options": {
      POST: async (req: Req) => Response.json(await passkeys.registrationOptions(requireUser(req))),
    },

    "/api/auth/passkey/register": {
      POST: async (req: Req) => {
        const user = requireUser(req);
        const body = WebauthnBody.parse(await req.json());
        try {
          await passkeys.register(user.user_id, body.ticket, body.response as unknown as RegistrationResponseJSON);
        } catch (e) {
          store.log(user.user_id, user.email, "passkey_failed", (e as Error).message);
          throw new AuthError(400, (e as Error).message);
        }
        store.log(user.user_id, user.email, "passkey_added");
        return Response.json({ passkeys: myPasskeys(user.user_id) }, { status: 201 });
      },
    },

    "/api/auth/passkey/login/options": {
      POST: async (req: Req, server?: Srv) => {
        limitIp(req, server, "passkey options");
        return Response.json(await passkeys.loginOptions());
      },
    },

    "/api/auth/passkey/login": {
      POST: async (req: Req, server?: Srv) => {
        limitIp(req, server, "passkey login");
        const body = WebauthnBody.parse(await req.json());
        let userId: string;
        try {
          userId = await passkeys.login(body.ticket, body.response as unknown as AuthenticationResponseJSON);
        } catch (e) {
          store.log(null, null, "login_failed", `passkey: ${(e as Error).message}`);
          throw new AuthError(401, "passkey not accepted");
        }
        const user = store.user(userId);
        if (!user || user.status === "disabled") throw new AuthError(401, "passkey not accepted");
        if (!user.active) {
          store.log(user.user_id, user.email, "login_failed", `passkey, ${user.status}`);
          refuseInactive(user);
        }
        if (passkeyLogin2fa) return Response.json({ user: null, challenge: await startChallenge(user, "login") });
        const token = store.createSession(user.user_id, metaOf(req, server));
        store.log(user.user_id, user.email, "login_ok", "passkey");
        return Response.json(
          { user: publicUser(user), challenge: null },
          { headers: { "Set-Cookie": setCookie(token, SESSION_TTL_MS / 1000) } },
        );
      },
    },

    "/api/auth/passkeys": {
      GET: (req: Req) => Response.json({ passkeys: myPasskeys(requireUser(req).user_id) }),
    },

    "/api/auth/passkeys/:credential_id": {
      DELETE: (req: Params<"credential_id">) => {
        const user = requireUser(req);
        if (!store.deletePasskey(user.user_id, req.params.credential_id)) throw new AuthError(404, "unknown passkey");
        store.log(user.user_id, user.email, "passkey_removed");
        return Response.json({ passkeys: myPasskeys(user.user_id) });
      },
    },

    /** Public signup: validates, rate-limits, then sends the phone verification. Same answer for a taken email. */
    "/api/auth/signup": {
      POST: async (req: Req, server?: Srv) => {
        const ip = limitIp(req, server, "signup");
        const body = SignupRequest.parse(await req.json());
        if (body.method === "password" && !body.password)
          throw new AuthError(400, "a password (min. 12 characters) is required");
        const recent = store.recentSignups(ip, body.phone);
        if (recent.ip >= SIGNUP_LIMIT_IP || recent.phone >= SIGNUP_LIMIT_PHONE) {
          store.log(null, body.email, "signup_limited", recent.ip >= SIGNUP_LIMIT_IP ? "ip" : "phone");
          throw new AuthError(429, "too many signups, try again in an hour");
        }
        const duplicate = Boolean(store.userByEmail(body.email));
        const v = getVerifier();
        let verifyId: string;
        try {
          verifyId = await v.start(body.phone);
        } catch (e) {
          store.log(null, body.email, "2fa_unavailable", (e as Error).message);
          throw new AuthError(503, "phone verification unavailable");
        }
        const signupId = store.createSignup({
          email: body.email,
          name: body.name,
          organisation: body.organisation,
          phone: body.phone,
          pwHash: body.method === "password" ? hashPassword(body.password!) : null,
          method: body.method,
          ip,
          duplicate,
          verifyId,
        });
        store.log(null, body.email, "signup_started", duplicate ? "email exists" : body.method);
        const res: SignupResponse = {
          signup_id: signupId,
          phone_hint: "•••" + body.phone.slice(-3),
          channels: [...v.workflow],
          mock: v.mock,
        };
        return Response.json(res);
      },
    },

    /** Polled during the phone verification; a verified password signup becomes a pending account here. */
    "/api/auth/signup/:signup_id": {
      GET: (req: Params<"signup_id">) => Response.json({ status: signupStatus(ownSignup(req.params.signup_id)) }),
    },

    "/api/auth/signup/:signup_id/verify": {
      POST: async (req: Params<"signup_id">, server?: Srv) => {
        limitIp(req, server, "signup verify");
        const { code } = SignupCode.parse(await req.json());
        const su = store.useSignup(req.params.signup_id);
        if (!su) throw new AuthError(401, "code expired or too many attempts, start again");
        if (!(await getVerifier().check(su.verify_id, code))) throw new AuthError(401, "code is wrong");
        store.settleSignup(su.signup_id, "approved", "code");
        return Response.json({ status: signupStatus(ownSignup(su.signup_id)) });
      },
    },

    "/api/auth/signup/:signup_id/passkey/options": {
      POST: async (req: Params<"signup_id">) => {
        const su = passkeySignup(req.params.signup_id);
        return Response.json(
          await passkeys.registrationOptions({ user_id: su.planned_user_id, email: su.email, name: su.name }),
        );
      },
    },

    "/api/auth/signup/:signup_id/passkey": {
      POST: async (req: Params<"signup_id">) => {
        const su = passkeySignup(req.params.signup_id);
        const body = WebauthnBody.parse(await req.json());
        let credential: Awaited<ReturnType<typeof passkeys.verifyRegistration>>;
        try {
          credential = await passkeys.verifyRegistration(
            su.planned_user_id,
            body.ticket,
            body.response as unknown as RegistrationResponseJSON,
          );
        } catch (e) {
          throw new AuthError(400, (e as Error).message);
        }
        completeSignup(su, credential);
        return Response.json({ status: "submitted" });
      },
    },

    "/api/admin/users/:user_id/approve": {
      POST: async (req: Params<"user_id">) => {
        const admin = requireUser(req, "admin");
        const { role } = ApproveBody.parse(await req.json());
        const user = store.decide(req.params.user_id, { approve: true, role }, admin.email);
        if (!user) throw new AuthError(409, "this user is not waiting for approval");
        return Response.json({ user });
      },
    },

    "/api/admin/users/:user_id/reject": {
      POST: (req: Params<"user_id">) => {
        const admin = requireUser(req, "admin");
        const user = store.decide(req.params.user_id, { approve: false }, admin.email);
        if (!user) throw new AuthError(409, "this user is not waiting for approval");
        return Response.json({ user });
      },
    },

    "/api/auth/logout": {
      POST: (req: Req) => {
        const token = cookie(req);
        if (token) store.deleteSession(token);
        return Response.json({ ok: true }, { headers: { "Set-Cookie": setCookie("", 0) } });
      },
    },

    "/api/me": {
      GET: (req: Req) => Response.json({ user: publicUser(requireUser(req)) }),
      PATCH: async (req: Req) => {
        const user = requireUser(req);
        store.updateProfile(user.user_id, ProfileUpdate.parse(await req.json()));
        store.log(user.user_id, user.email, "profile_changed");
        return Response.json({ user: publicUser(store.user(user.user_id)!) });
      },
    },

    /** How this account signs in, for the account page's security sections. */
    "/api/me/security": {
      GET: (req: Req) => {
        const user = requireUser(req);
        const keys = store.passkeys(user.user_id).length;
        let channels: string[] = [];
        try {
          channels = [...getVerifier().workflow];
        } catch {
          // No Vonage configuration: the page says so instead of failing.
        }
        const security: AccountSecurity = {
          has_password: Boolean(user.pw_hash),
          password_signs_in: Boolean(user.pw_hash) && keys === 0,
          passkeys: keys,
          phone_hint: "•••" + user.phone.slice(-3),
          channels,
          passkey_login_2fa: passkeyLogin2fa,
        };
        return Response.json(security);
      },
    },

    /** Profile picture: raw PNG, JPEG or WebP bytes (≤ 1 MB) with that Content-Type. */
    "/api/me/avatar": {
      PUT: async (req: Req) => {
        const user = requireUser(req);
        const type = (req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        const bytes = new Uint8Array(await req.arrayBuffer());
        if (!AVATAR_TYPES[type]) throw new AuthError(415, "use a PNG, JPEG or WebP picture");
        if (bytes.length > AVATAR_MAX_BYTES) throw new AuthError(413, "the picture must be 1 MB or smaller");
        if (!AVATAR_TYPES[type](bytes)) throw new AuthError(415, "that file is not the picture it says it is");
        await store.setAvatar(user.user_id, { type, bytes });
        store.log(user.user_id, user.email, "avatar_changed");
        return Response.json({ user: publicUser(store.user(user.user_id)!) });
      },
      DELETE: async (req: Req) => {
        const user = requireUser(req);
        await store.setAvatar(user.user_id, null);
        store.log(user.user_id, user.email, "avatar_removed");
        return Response.json({ user: publicUser(store.user(user.user_id)!) });
      },
    },

    /** Anyone logged in may see a colleague's picture; the URL's ?v= changes with the picture, so it caches long. */
    "/api/users/:user_id/avatar": {
      GET: (req: Params<"user_id">) => {
        requireUser(req);
        const owner = store.user(req.params.user_id);
        if (!owner?.avatar_type) throw new AuthError(404, "no picture");
        return new Response(Bun.file(store.avatarPath(owner.user_id)), {
          headers: {
            "Content-Type": owner.avatar_type,
            "Cache-Control": "private, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
          },
        });
      },
    },

    /** Change the password (needs the current one); every other session of this user ends. */
    "/api/me/password": {
      POST: async (req: Req) => {
        const user = requireUser(req);
        const body = PasswordChange.parse(await req.json());
        if (!user.pw_hash) throw new AuthError(409, "this account signs in with a passkey and has no password");
        if (failedLogins.blocked(user.email) || !checkPassword(body.current, user.pw_hash)) {
          failedLogins.hit(user.email);
          store.log(user.user_id, user.email, "password_change_failed");
          throw new AuthError(401, "the current password is wrong");
        }
        store.setPassword(user.user_id, body.next);
        const ended = store.endSessions(user.user_id, cookie(req));
        store.log(user.user_id, user.email, "password_changed", `${ended} other sessions ended`);
        return Response.json({ ended });
      },
    },

    /** New 2FA phone: starts the Verify chain on that number; /api/auth/verify or a tap applies it. */
    "/api/me/phone": {
      POST: async (req: Req) => {
        const user = requireUser(req);
        const { phone } = PhoneChange.parse(await req.json());
        if (phone === user.phone) throw new AuthError(409, "that is already your number");
        return Response.json(await startChallenge(user, "phone", { newPhone: phone }));
      },
    },

    "/api/me/sessions": {
      GET: (req: Req) => Response.json({ sessions: store.sessions(requireUser(req).user_id, cookie(req)) }),
      /** Sign out everywhere else. */
      DELETE: (req: Req) => {
        const user = requireUser(req);
        const ended = store.endSessions(user.user_id, cookie(req));
        store.log(user.user_id, user.email, "sessions_ended", `${ended} other sessions`);
        return Response.json({ ended });
      },
    },

    "/api/me/sessions/:session_id": {
      DELETE: (req: Params<"session_id">) => {
        const user = requireUser(req);
        if (!store.endSessions(user.user_id, cookie(req), req.params.session_id))
          throw new AuthError(404, "no such session (use Log out for this one)");
        store.log(user.user_id, user.email, "sessions_ended", "1 session");
        return Response.json({ ended: 1 });
      },
    },

    "/api/me/events": {
      GET: (req: Req) => Response.json({ events: store.userEvents(requireUser(req).user_id) }),
    },

    "/api/admin/users": {
      GET: (req: Req) => {
        requireUser(req, "admin");
        return Response.json({ users: store.users() });
      },
      POST: async (req: Req) => {
        const admin = requireUser(req, "admin");
        const body = NewUser.parse(await req.json());
        if (store.userByEmail(body.email)) throw new AuthError(409, "a user with this email exists");
        const user = store.createUser({ ...body, createdBy: admin.email });
        return Response.json({ user }, { status: 201 });
      },
    },

    "/api/admin/users/:user_id": {
      PATCH: async (req: Params<"user_id">) => {
        const admin = requireUser(req, "admin");
        const { active } = ActiveBody.parse(await req.json());
        const target = store.user(req.params.user_id);
        if (!target) throw new AuthError(404, "unknown user");
        if (target.status === "pending" || target.status === "rejected")
          throw new AuthError(409, "approve or reject this signup instead");
        if (!active && target.user_id === admin.user_id) throw new AuthError(409, "you cannot disable yourself");
        if (!active && target.role === "admin" && store.activeAdmins() <= 1)
          throw new AuthError(409, "the last active admin cannot be disabled");
        return Response.json({ user: store.setActive(target.user_id, active, admin.email) });
      },
    },

    "/api/admin/events": (req: Req) => {
      requireUser(req, "admin");
      return Response.json({ events: store.events() });
    },
  };

  function myPasskeys(userId: string) {
    return store.passkeys(userId).map((p) => ({
      credential_id: p.credential_id,
      transports: JSON.parse(p.transports) as string[],
      created_at: p.created_at,
      last_used_at: p.last_used_at,
    }));
  }

  return { routes, requireUser, freshStepUp: stepUpStatus };
}
