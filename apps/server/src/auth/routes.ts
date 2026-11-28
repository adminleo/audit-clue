/** Login (password + Vonage Verify code), sessions and user admin. Every other /api route requires a session. */
import { z } from "zod";
import { type Role, Role as RoleSchema } from "@audit-clue/contracts";
import { AuthStore, checkPassword, publicUser, SESSION_TTL_MS } from "./store.ts";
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
const NewUser = z.object({
  email: z.email(),
  name: z.string().trim().min(2).max(120),
  role: RoleSchema,
  phone: z.string().regex(/^\+\d{7,15}$/),
  password: z.string().min(12).max(256),
});
const ActiveBody = z.object({ active: z.boolean() });

type Req = Request & { cookies?: Map<string, string> | { get(name: string): string | null | undefined } };

function cookie(req: Req): string | null {
  const fromMap = req.cookies?.get(COOKIE);
  if (fromMap) return fromMap;
  const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return m?.[1] ?? null;
}

export function createAuth(store: AuthStore, env: Record<string, string | undefined> = Bun.env) {
  const secure = (env.AUDIT_CLUE_ENV ?? "local") !== "local";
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

  const routes = {
    "/api/auth/login": {
      POST: async (req: Req) => {
        const body = LoginBody.parse(await req.json());
        const user = store.userByEmail(body.email);
        // Same answer for unknown user, wrong password and disabled account.
        if (!user || !user.active || !checkPassword(body.password, user.pw_hash)) {
          store.log(user?.user_id ?? null, body.email, "login_failed", "password");
          throw new AuthError(401, "email or password is wrong");
        }
        let verifyId: string;
        try {
          verifyId = await getVerifier().start(user.phone);
        } catch (e) {
          store.log(user.user_id, body.email, "2fa_unavailable", (e as Error).message);
          throw new AuthError(503, "second factor unavailable");
        }
        store.log(user.user_id, body.email, "2fa_sent");
        return Response.json({
          challenge_id: store.createChallenge(user.user_id, verifyId),
          phone_hint: "•••" + user.phone.slice(-3),
        });
      },
    },

    "/api/auth/verify": {
      POST: async (req: Req) => {
        const body = VerifyBody.parse(await req.json());
        const ch = store.useChallenge(body.challenge_id);
        if (!ch) throw new AuthError(401, "code expired or too many attempts, log in again");
        if (!(await getVerifier().check(ch.verify_id, body.code))) {
          store.log(ch.user_id, null, "login_failed", "2fa code");
          throw new AuthError(401, "code is wrong");
        }
        store.finishChallenge(body.challenge_id);
        const token = store.createSession(ch.user_id);
        store.log(ch.user_id, null, "login_ok");
        return Response.json(
          { user: publicUser(store.user(ch.user_id)!) },
          { headers: { "Set-Cookie": setCookie(token, SESSION_TTL_MS / 1000) } },
        );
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
      PATCH: async (req: Req & { params: { user_id: string } }) => {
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

  return { routes, requireUser };
}
