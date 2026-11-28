import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COOKIE, createAuth } from "./routes.ts";
import { AuthStore } from "./store.ts";
import { verifierFromEnv } from "./verify.ts";

const ENV = { VONAGE_MODE: "mock", AUDIT_CLUE_ENV: "local" };
type Routes = ReturnType<typeof createAuth>["routes"];

let dir: string;
let store: AuthStore;
let routes: Routes;
let codes: string[];

const json = (body: unknown, cookie?: string) =>
  new Request("http://x/", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie: `${COOKIE}=${cookie}` } : {}) },
    body: JSON.stringify(body),
  });
const get = (cookie?: string) => new Request("http://x/", { headers: cookie ? { cookie: `${COOKIE}=${cookie}` } : {} });

async function call(fn: (req: never) => Response | Promise<Response>, req: Request) {
  try {
    return await fn(req as never);
  } catch (e) {
    return new Response(null, { status: (e as { status?: number }).status ?? 500 });
  }
}

async function login(email = "admin@example.org", password = "correct horse battery") {
  const r = await call(routes["/api/auth/login"].POST, json({ email, password }));
  expect(r.status).toBe(200);
  const { challenge_id } = (await r.json()) as { challenge_id: string };
  const v = await call(routes["/api/auth/verify"].POST, json({ challenge_id, code: codes.at(-1) }));
  expect(v.status).toBe(200);
  return v.headers.get("Set-Cookie")!.match(new RegExp(`${COOKIE}=([^;]+)`))![1]!;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "auth-"));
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

describe("login", () => {
  test("a password alone gives no session", async () => {
    const r = await call(
      routes["/api/auth/login"].POST,
      json({ email: "admin@example.org", password: "correct horse battery" }),
    );
    expect(r.status).toBe(200);
    expect(r.headers.get("Set-Cookie")).toBeNull();
    expect((await call(routes["/api/me"].GET, get())).status).toBe(401);
  });

  test("wrong password and wrong code are refused", async () => {
    expect(
      (await call(routes["/api/auth/login"].POST, json({ email: "admin@example.org", password: "nope" }))).status,
    ).toBe(401);
    const r = await call(
      routes["/api/auth/login"].POST,
      json({ email: "admin@example.org", password: "correct horse battery" }),
    );
    const { challenge_id } = (await r.json()) as { challenge_id: string };
    expect((await call(routes["/api/auth/verify"].POST, json({ challenge_id, code: "000000" }))).status).toBe(401);
  });

  test("code attempts are limited", async () => {
    const r = await call(
      routes["/api/auth/login"].POST,
      json({ email: "admin@example.org", password: "correct horse battery" }),
    );
    const { challenge_id } = (await r.json()) as { challenge_id: string };
    const good = codes.at(-1);
    for (let i = 0; i < 5; i++) await call(routes["/api/auth/verify"].POST, json({ challenge_id, code: "000000" }));
    expect((await call(routes["/api/auth/verify"].POST, json({ challenge_id, code: good }))).status).toBe(401);
  });
});

describe("admin", () => {
  test("admin creates an auditor who cannot administrate", async () => {
    const admin = await login();
    const r = await call(
      routes["/api/admin/users"].POST,
      json(
        {
          email: "aud@example.org",
          name: "Ali Auditor",
          role: "auditor",
          phone: "+4915100000002",
          password: "another long password",
        },
        admin,
      ),
    );
    expect(r.status).toBe(201);
    const { user } = (await r.json()) as { user: Record<string, unknown> };
    expect(user.phone_hint).toBe("•••002");
    expect(user).not.toHaveProperty("pw_hash");
    expect(user).not.toHaveProperty("phone");
    const auditor = await login("aud@example.org", "another long password");
    expect((await call(routes["/api/admin/users"].GET, get(auditor))).status).toBe(403);
  });

  test("the last admin cannot be disabled", async () => {
    const admin = await login();
    const me = store.userByEmail("admin@example.org")!;
    const req = Object.assign(json({ active: false }, admin), { params: { user_id: me.user_id } });
    expect((await call(routes["/api/admin/users/:user_id"].PATCH, req)).status).toBe(409);
  });
});

test("mock 2FA is refused outside local", () => {
  expect(() => verifierFromEnv({ VONAGE_MODE: "mock", AUDIT_CLUE_ENV: "production" })).toThrow();
});
