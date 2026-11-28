/** Self-signup: phone verification (mocked Vonage), pending until approved, limits, consent, no enumeration. */
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { COOKIE, createAuth } from "./routes.ts";
import { ORIGIN, SoftAuthenticator } from "./soft-authenticator.ts";
import { AuthStore, CONSENT_VERSION } from "./store.ts";

const ENV = {
  VONAGE_MODE: "mock",
  AUDIT_CLUE_ENV: "local",
  AUTH_ORIGIN: ORIGIN,
  AUTH_RP_ID: "localhost",
  AUTH_TRUST_PROXY: "on",
};
type Routes = ReturnType<typeof createAuth>["routes"];

let dir: string;
let store: AuthStore;
let routes: Routes;
let codes: string[];
let ipCounter = 0;

const req = (method: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  new Request("http://x/", {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie: `${COOKIE}=${cookie}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const withParams = (r: Request, params: Record<string, string>) => Object.assign(r, { params });

/** Like the server's error handler: AuthError → its status, zod → 400. */
async function call(fn: (req: never) => Response | Promise<Response>, r: Request) {
  try {
    return await fn(r as never);
  } catch (e) {
    if (e instanceof z.ZodError) return new Response(null, { status: 400 });
    return new Response(null, { status: (e as { status?: number }).status ?? 500 });
  }
}
const cookieOf = (r: Response) => r.headers.get("Set-Cookie")?.match(new RegExp(`${COOKIE}=([^;]+)`))?.[1];

const FORM = {
  name: "Sam Signup",
  email: "sam@example.org",
  organisation: "Team Audit",
  phone: "+4915100000010",
  method: "password",
  password: "a very long password",
  consent: true,
};

async function startSignup(form: Record<string, unknown> = {}, ip = `203.0.113.${++ipCounter}`) {
  return call(
    routes["/api/auth/signup"].POST,
    req("POST", { ...FORM, ...form }, undefined, { "x-forwarded-for": `198.51.100.7, ${ip}` }),
  );
}

async function signupStatus(signupId: string) {
  const r = await call(routes["/api/auth/signup/:signup_id"].GET, withParams(req("GET"), { signup_id: signupId }));
  return ((await r.json()) as { status: string }).status;
}

async function verifySignup(signupId: string, code = codes.at(-1)) {
  const r = await call(
    routes["/api/auth/signup/:signup_id/verify"].POST,
    withParams(req("POST", { code }), { signup_id: signupId }),
  );
  return { r, status: r.status === 200 ? ((await r.json()) as { status: string }).status : null };
}

/** Signup by password, phone verified by typed code → pending account. */
async function signUp(form: Record<string, unknown> = {}) {
  const r = await startSignup(form);
  expect(r.status).toBe(200);
  const { signup_id } = (await r.json()) as { signup_id: string };
  expect((await verifySignup(signup_id)).status).toBe("submitted");
  return signup_id;
}

async function passwordLogin(email: string, password: string) {
  return call(routes["/api/auth/login"].POST, req("POST", { email, password }));
}

async function adminSession() {
  const r = await passwordLogin("admin@example.org", "correct horse battery");
  const { challenge_id } = (await r.json()) as { challenge_id: string };
  const v = await call(routes["/api/auth/verify"].POST, req("POST", { challenge_id, code: codes.at(-1) }));
  return cookieOf(v)!;
}

async function decide(cookie: string, userId: string, action: "approve" | "reject", role = "auditor") {
  const route =
    action === "approve" ? routes["/api/admin/users/:user_id/approve"] : routes["/api/admin/users/:user_id/reject"];
  return call(route.POST, withParams(req("POST", { role }, cookie), { user_id: userId }));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "signup-"));
  store = new AuthStore(dir);
  store.createUser({
    email: "admin@example.org",
    name: "Ada Admin",
    role: "admin",
    phone: "+4915100000001",
    password: "correct horse battery",
    createdBy: "test",
  });
  routes = createAuth(store, ENV).routes;
  codes = [];
  spyOn(console, "log").mockImplementation((msg: string) => {
    const m = String(msg).match(/\[mock 2FA\] code for .*: (\d{6})/);
    if (m) codes.push(m[1]!);
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("signup", () => {
  test("verified phone → pending account with organisation and consent; no session", async () => {
    const signupId = await signUp();
    const user = store.userByEmail("sam@example.org")!;
    expect(user.status).toBe("pending");
    expect(user.active).toBe(0);
    expect(user.organisation).toBe("Team Audit");
    expect(user.consent_version).toBe(CONSENT_VERSION);
    expect(user.consent_at).not.toBeNull();
    expect(await signupStatus(signupId)).toBe("submitted");
    expect(store.events().some((e) => e.event === "signup_pending")).toBe(true);
  });

  test("nothing is stored as a user before the phone is verified", async () => {
    const r = await startSignup();
    const { signup_id } = (await r.json()) as { signup_id: string };
    expect(store.userByEmail("sam@example.org")).toBeNull();
    expect((await verifySignup(signup_id, "000000")).r.status).toBe(401);
    expect(store.userByEmail("sam@example.org")).toBeNull();
  });

  test("a WhatsApp tap (mock) verifies the phone too", async () => {
    const r = await startSignup();
    const { signup_id } = (await r.json()) as { signup_id: string };
    await call(routes["/api/auth/mock/tap"].POST, req("POST", { challenge_id: signup_id, decision: "approve" }));
    expect(await signupStatus(signup_id)).toBe("submitted");
    expect(store.userByEmail("sam@example.org")!.status).toBe("pending");
  });

  test("consent is required server-side", async () => {
    expect((await startSignup({ consent: false })).status).toBe(400);
    expect((await startSignup({ consent: undefined })).status).toBe(400);
    expect((await startSignup({ method: "password", password: undefined })).status).toBe(400);
  });

  test("a taken email gets the same answers and creates nothing", async () => {
    const r = await startSignup({ email: "admin@example.org", name: "Mallory" });
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["channels", "mock", "phone_hint", "signup_id"]);
    const { status } = await verifySignup(body.signup_id as string);
    expect(status).toBe("submitted");
    const admin = store.userByEmail("admin@example.org")!;
    expect(admin.name).toBe("Ada Admin");
    expect(admin.status).toBe("active");
    expect(store.users()).toHaveLength(1);
  });

  test("signups are limited per phone and per IP", async () => {
    for (let i = 0; i < 3; i++) expect((await startSignup({ email: `p${i}@example.org` })).status).toBe(200);
    expect((await startSignup({ email: "p3@example.org" })).status).toBe(429);
    for (let i = 0; i < 5; i++)
      expect((await startSignup({ email: `i${i}@example.org`, phone: `+49151000002${i}` }, "192.0.2.9")).status).toBe(
        200,
      );
    expect((await startSignup({ email: "i5@example.org", phone: "+4915100000030" }, "192.0.2.9")).status).toBe(429);
  });
});

describe("pending accounts", () => {
  test("pending and rejected users get a clear message and never a session", async () => {
    await signUp();
    const pending = await passwordLogin("sam@example.org", "a very long password");
    expect(pending.status).toBe(403);
    expect(cookieOf(pending)).toBeUndefined();
    const admin = await adminSession();
    const userId = store.userByEmail("sam@example.org")!.user_id;
    expect((await decide(admin, userId, "reject")).status).toBe(200);
    expect((await passwordLogin("sam@example.org", "a very long password")).status).toBe(403);
    // A decided signup cannot be decided again.
    expect((await decide(admin, userId, "approve")).status).toBe(409);
    expect(store.events().some((e) => e.event === "signup_rejected")).toBe(true);
  });

  test("approve with a role: the user can log in with that role", async () => {
    await signUp();
    const admin = await adminSession();
    const userId = store.userByEmail("sam@example.org")!.user_id;
    const r = await decide(admin, userId, "approve", "auditor");
    expect(r.status).toBe(200);
    const { user } = (await r.json()) as { user: { status: string; role: string; approved_by: string } };
    expect(user).toMatchObject({ status: "active", role: "auditor", approved_by: "admin@example.org" });
    const login = await passwordLogin("sam@example.org", "a very long password");
    expect(login.status).toBe(200);
  });

  test("only admins decide; pending users cannot be toggled active", async () => {
    await signUp();
    const userId = store.userByEmail("sam@example.org")!.user_id;
    expect((await decide("not-a-session", userId, "approve")).status).toBe(401);
    const admin = await adminSession();
    const patch = await call(
      routes["/api/admin/users/:user_id"].PATCH,
      withParams(req("PATCH", { active: true }, admin), { user_id: userId }),
    );
    expect(patch.status).toBe(409);
    expect(store.sessionUser("anything")).toBeNull();
  });

  test("passkey signup: phone first, then the passkey; login waits for approval", async () => {
    const r = await startSignup({ method: "passkey", password: undefined });
    const { signup_id } = (await r.json()) as { signup_id: string };
    const optionsBefore = await call(
      routes["/api/auth/signup/:signup_id/passkey/options"].POST,
      withParams(req("POST", {}), { signup_id }),
    );
    expect(optionsBefore.status).toBe(409);
    expect((await verifySignup(signup_id)).status).toBe("phone_verified");
    const o = await call(
      routes["/api/auth/signup/:signup_id/passkey/options"].POST,
      withParams(req("POST", {}), { signup_id }),
    );
    const { ticket, options } = (await o.json()) as { ticket: string; options: { challenge: string } };
    const auth = new SoftAuthenticator();
    const done = await call(
      routes["/api/auth/signup/:signup_id/passkey"].POST,
      withParams(req("POST", { ticket, response: auth.register(options) }), { signup_id }),
    );
    expect(done.status).toBe(200);
    const user = store.userByEmail("sam@example.org")!;
    expect(user.status).toBe("pending");
    expect(store.passkeys(user.user_id)).toHaveLength(1);

    const lo = await call(routes["/api/auth/passkey/login/options"].POST, req("POST", {}));
    const l = (await lo.json()) as { ticket: string; options: { challenge: string } };
    const login = await call(
      routes["/api/auth/passkey/login"].POST,
      req("POST", { ticket: l.ticket, response: auth.login(l.options) }),
    );
    expect(login.status).toBe(403);
    expect(cookieOf(login)).toBeUndefined();
  });
});

test("existing users are migrated as active (disabled stays disabled)", () => {
  const old = mkdtempSync(join(tmpdir(), "auth-old-"));
  const db = new Database(join(old, "auth.sqlite"), { create: true });
  db.exec(`CREATE TABLE users (
    user_id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','auditor','viewer')), phone TEXT NOT NULL, pw_hash TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, created_by TEXT);
    INSERT INTO users VALUES ('u-1','a@example.org','A','admin','+4915100000001','x',1,'2026-11-01','seed');
    INSERT INTO users VALUES ('u-2','b@example.org','B','viewer','+4915100000002','x',0,'2026-11-01','seed');`);
  db.close();
  const migrated = new AuthStore(old);
  expect(migrated.user("u-1")!.status).toBe("active");
  expect(migrated.user("u-2")!.status).toBe("disabled");
  rmSync(old, { recursive: true, force: true });
});
