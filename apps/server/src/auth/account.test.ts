import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COOKIE, createAuth } from "./routes.ts";
import { AuthStore } from "./store.ts";

const ENV = { VONAGE_MODE: "mock", AUDIT_CLUE_ENV: "local" };
const EMAIL = "ada@example.org";
const PASSWORD = "correct horse battery";

let dir: string;
let store: AuthStore;
let routes: ReturnType<typeof createAuth>["routes"];
let codes: { to: string; code: string }[];

const req = (method: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  new Request("http://x/", {
    method,
    headers: {
      ...(body !== undefined && !(body instanceof Uint8Array) ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { cookie: `${COOKIE}=${cookie}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
  });

async function call(fn: (req: never) => Response | Promise<Response>, r: Request, params: Record<string, string> = {}) {
  try {
    return await fn(Object.assign(r, { params }) as never);
  } catch (e) {
    return new Response(null, { status: (e as { status?: number }).status ?? 500 });
  }
}

async function login(userAgent = "test-browser") {
  const r = await call(routes["/api/auth/login"].POST, req("POST", { email: EMAIL, password: PASSWORD }));
  const { challenge_id } = (await r.json()) as { challenge_id: string };
  const v = await call(
    routes["/api/auth/verify"].POST,
    req("POST", { challenge_id, code: codes.at(-1)!.code }, undefined, { "user-agent": userAgent }),
  );
  expect(v.status).toBe(200);
  return v.headers.get("Set-Cookie")!.match(new RegExp(`${COOKIE}=([^;]+)`))![1]!;
}

const me = async (cookie: string) => call(routes["/api/me"].GET, req("GET", undefined, cookie));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "account-"));
  store = new AuthStore(dir);
  store.createUser({
    email: EMAIL,
    name: "Ada Admin",
    role: "admin",
    phone: "+4915100000001",
    password: PASSWORD,
    createdBy: "test",
  });
  routes = createAuth(store, ENV).routes;
  codes = [];
  spyOn(console, "log").mockImplementation((msg: string) => {
    const m = String(msg).match(/\[mock 2FA\] code for (.*): (\d{6})/);
    if (m) codes.push({ to: m[1]!, code: m[2]! });
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("profile", () => {
  test("name and organisation change; email and role do not", async () => {
    const c = await login();
    const r = await call(
      routes["/api/me"].PATCH,
      req("PATCH", { name: "Ada Lovelace", organisation: "Audit team", email: "x@y.z", role: "viewer" }, c),
    );
    expect(r.status).toBe(200);
    const { user } = (await r.json()) as { user: { name: string; organisation: string; email: string; role: string } };
    expect(user).toMatchObject({ name: "Ada Lovelace", organisation: "Audit team", email: EMAIL, role: "admin" });
  });
});

describe("password", () => {
  test("needs the current password, then ends every other session", async () => {
    const here = await login("laptop");
    const elsewhere = await login("phone");
    const wrong = await call(
      routes["/api/me/password"].POST,
      req("POST", { current: "nope", next: "a".repeat(12) }, here),
    );
    expect(wrong.status).toBe(401);
    const ok = await call(
      routes["/api/me/password"].POST,
      req("POST", { current: PASSWORD, next: "a much better passphrase" }, here),
    );
    expect(ok.status).toBe(200);
    expect((await me(here)).status).toBe(200);
    expect((await me(elsewhere)).status).toBe(401);
    const old = await call(routes["/api/auth/login"].POST, req("POST", { email: EMAIL, password: PASSWORD }));
    expect(old.status).toBe(401);
  });
});

describe("2FA phone", () => {
  test("the new number takes over only after its own code, and only once", async () => {
    const c = await login();
    const start = await call(routes["/api/me/phone"].POST, req("POST", { phone: "+4915100000999" }, c));
    expect(start.status).toBe(200);
    const { challenge_id, phone_hint } = (await start.json()) as { challenge_id: string; phone_hint: string };
    expect(phone_hint).toBe("•••999");
    expect(codes.at(-1)!.to).toContain("999");
    expect(((await (await me(c)).json()) as { user: { phone_hint: string } }).user.phone_hint).toBe("•••001");

    // Someone else's session cannot confirm it.
    const stranger = await call(
      routes["/api/auth/verify"].POST,
      req("POST", { challenge_id, code: codes.at(-1)!.code }),
    );
    expect(stranger.status).toBe(401);

    const v = await call(routes["/api/auth/verify"].POST, req("POST", { challenge_id, code: codes.at(-1)!.code }, c));
    expect(v.status).toBe(200);
    expect(((await v.json()) as { user: { phone_hint: string } }).user.phone_hint).toBe("•••999");
    const again = await call(
      routes["/api/auth/verify"].POST,
      req("POST", { challenge_id, code: codes.at(-1)!.code }, c),
    );
    expect(again.status).not.toBe(200);
  });
});

describe("sessions", () => {
  test("lists where you are signed in and signs out everywhere else", async () => {
    await login("Firefox on Linux");
    const here = await login("Safari on Mac");
    const list = await call(routes["/api/me/sessions"].GET, req("GET", undefined, here));
    const { sessions } = (await list.json()) as { sessions: { current: boolean; user_agent: string }[] };
    expect(sessions).toHaveLength(2);
    expect(sessions.find((s) => s.current)?.user_agent).toBe("Safari on Mac");
    const end = await call(routes["/api/me/sessions"].DELETE, req("DELETE", undefined, here));
    expect(((await end.json()) as { ended: number }).ended).toBe(1);
    const after = await call(routes["/api/me/sessions"].GET, req("GET", undefined, here));
    expect(((await after.json()) as { sessions: unknown[] }).sessions).toHaveLength(1);
  });
});

describe("profile picture", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  test("a real PNG is stored and served; other files are refused", async () => {
    const c = await login();
    const put = await call(routes["/api/me/avatar"].PUT, req("PUT", png, c, { "Content-Type": "image/png" }));
    expect(put.status).toBe(200);
    const { user } = (await put.json()) as { user: { user_id: string; avatar_url: string } };
    expect(user.avatar_url).toStartWith(`/api/users/${user.user_id}/avatar?v=`);
    const got = await call(routes["/api/users/:user_id/avatar"].GET, req("GET", undefined, c), {
      user_id: user.user_id,
    });
    expect(got.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(png);

    const lying = await call(
      routes["/api/me/avatar"].PUT,
      req("PUT", new TextEncoder().encode("<svg/>"), c, { "Content-Type": "image/png" }),
    );
    expect(lying.status).toBe(415);
    const svg = await call(
      routes["/api/me/avatar"].PUT,
      req("PUT", new TextEncoder().encode("<svg/>"), c, { "Content-Type": "image/svg+xml" }),
    );
    expect(svg.status).toBe(415);
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(png);
    expect((await call(routes["/api/me/avatar"].PUT, req("PUT", big, c, { "Content-Type": "image/png" }))).status).toBe(
      413,
    );

    const del = await call(routes["/api/me/avatar"].DELETE, req("DELETE", undefined, c));
    expect(((await del.json()) as { user: { avatar_url: string | null } }).user.avatar_url).toBeNull();
  });
});
