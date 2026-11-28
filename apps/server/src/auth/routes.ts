/**
 * Login (password or passkey, then Vonage Verify), sessions, accusation step-up and user admin.
 * Every other /api route requires a session.
 *
 * Second factor: one Verify request per challenge runs the configured fallback chain (e.g. WhatsApp tap → SMS →
 * voice). A tap arrives as a signed Vonage callback; a typed SMS/voice code goes through /api/auth/verify. The
 * browser polls our own /api/auth/challenge/:id, never Vonage.
 */
import { z } from "zod";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { type LoginResponse, type Role, Role as RoleSchema, type StepUpStatus } from "@audit-clue/contracts";
import { type CallbackOutcome, outcome, VerifyCallback, verifySignedCallback } from "./callback.ts";
import { ACCOUNT_LIMIT, IP_LIMIT, SlidingWindow, VERIFY_START_LIMIT } from "./limits.ts";
import { Passkeys, relyingPartyFromEnv } from "./passkey.ts";
import { AuthStore, type ChallengeRow, checkPassword, publicUser, SESSION_TTL_MS, STEP_UP_TTL_MS } from "./store.ts";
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
};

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

  /** Starts a Verify request (the whole fallback chain) and stores the challenge. */
  async function startChallenge(
    user: { user_id: string; email: string; phone: string },
    purpose: "login" | "stepup",
    draftId: string | null = null,
  ): Promise<LoginResponse> {
    const v = getVerifier();
    // Every Verify request costs money and reaches a phone: capped per user, checked before Vonage is called.
    if (!verifyStarts.hit(user.user_id)) {
      store.log(user.user_id, user.email, "2fa_limited", purpose);
      throw new AuthError(429, "too many confirmations requested, try again later");
    }
    let verifyId: string;
    try {
      verifyId = await v.start(user.phone);
    } catch (e) {
      store.log(user.user_id, user.email, "2fa_unavailable", (e as Error).message);
      throw new AuthError(503, "second factor unavailable");
    }
    store.log(user.user_id, user.email, purpose === "login" ? "2fa_sent" : "stepup_sent", draftId);
    return {
      challenge_id: store.createChallenge(user.user_id, verifyId, { purpose, draftId }),
      phone_hint: "•••" + user.phone.slice(-3),
      channels: [...v.workflow],
      mock: v.mock,
    };
  }

  /** A Vonage callback (or the local mock tap) decided a challenge. */
  function settle(ch: ChallengeRow, result: CallbackOutcome, channel: string | null) {
    if (!result || !store.settleChallenge(ch.challenge_id, result, channel)) return;
    const event = `${ch.purpose === "stepup" ? "stepup" : "2fa"}_${result}`;
    store.log(ch.user_id, null, event, [channel, ch.draft_id].filter(Boolean).join(" ") || null);
  }

  /** Login challenge → session cookie (once). */
  function sessionFor(ch: ChallengeRow, how: string) {
    if (!store.finishChallenge(ch.challenge_id)) throw new AuthError(410, "this login was already used, log in again");
    const token = store.createSession(ch.user_id);
    store.log(ch.user_id, null, "login_ok", how);
    return { user: publicUser(store.user(ch.user_id)!), cookie: setCookie(token, SESSION_TTL_MS / 1000) };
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

  /** A step-up challenge belongs to the logged-in user who started it. */
  function ownChallenge(req: Req, ch: ChallengeRow | null) {
    if (!ch) throw new AuthError(404, "unknown challenge");
    if (ch.purpose === "stepup" && requireUser(req).user_id !== ch.user_id)
      throw new AuthError(404, "unknown challenge");
    return ch;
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
        if (!user || !user.active || !checkPassword(body.password, user.pw_hash)) {
          store.log(user?.user_id ?? null, body.email, "login_failed", "password");
          failedLogins.hit(email);
          if (failedLogins.blocked(email)) store.log(user?.user_id ?? null, email, "login_locked", "15 min");
          throw new AuthError(401, "email or password is wrong");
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
          store.log(ch.user_id, null, ch.purpose === "stepup" ? "stepup_failed" : "login_failed", "2fa code");
          throw new AuthError(401, "code is wrong");
        }
        settle(ch, "approved", "code");
        if (ch.purpose === "stepup") return Response.json(stepUpStatus(ch.user_id, ch.draft_id!));
        const s = sessionFor(ch, "code");
        return Response.json({ user: s.user }, { headers: { "Set-Cookie": s.cookie } });
      },
    },

    /** Polled by the browser while the phone shows the WhatsApp prompt. */
    "/api/auth/challenge/:challenge_id": {
      GET: (req: Params<"challenge_id">) => {
        const ch = ownChallenge(req, store.challenge(req.params.challenge_id));
        if (ch.status === "approved" && ch.purpose === "login") {
          const s = sessionFor(ch, ch.channel ?? "callback");
          return Response.json(
            { status: "approved", channel: ch.channel, user: s.user },
            { headers: { "Set-Cookie": s.cookie } },
          );
        }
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
          const ch = store.challengeByVerifyId(parsed.data.request_id);
          if (ch) settle(ch, outcome(parsed.data), parsed.data.channel ?? null);
        }
        return new Response(null, { status: 204 });
      },
    },

    /** Local mock only: stands in for the WhatsApp tap ("yes"/"no") that Vonage would report by callback. */
    "/api/auth/mock/tap": {
      POST: async (req: Req) => {
        if (!getVerifier().mock) throw new AuthError(404, "no such endpoint");
        const body = MockBody.parse(await req.json());
        const ch = ownChallenge(req, store.challenge(body.challenge_id));
        settle(ch, body.decision === "approve" ? "approved" : "rejected", "mock_tap");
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
        return Response.json(await startChallenge(user, "stepup", draft_id));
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
        if (!user?.active) throw new AuthError(401, "passkey not accepted");
        if (passkeyLogin2fa) return Response.json({ user: null, challenge: await startChallenge(user, "login") });
        const token = store.createSession(user.user_id);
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

    "/api/auth/logout": {
      POST: (req: Req) => {
        const token = cookie(req);
        if (token) store.deleteSession(token);
        return Response.json({ ok: true }, { headers: { "Set-Cookie": setCookie("", 0) } });
      },
    },

    "/api/me": (req: Req) => Response.json({ user: publicUser(requireUser(req)) }),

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
