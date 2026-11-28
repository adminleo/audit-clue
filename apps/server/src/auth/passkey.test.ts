/** Passkey registration and login against a software authenticator (P-256, "none" attestation), no browser. */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COOKIE, createAuth } from "./routes.ts";
import { ORIGIN, SoftAuthenticator } from "./soft-authenticator.ts";
import { AuthStore } from "./store.ts";

const ENV = { VONAGE_MODE: "mock", AUDIT_CLUE_ENV: "local", AUTH_ORIGIN: ORIGIN, AUTH_RP_ID: "localhost" };
type Routes = ReturnType<typeof createAuth>["routes"];

let dir: string;
let store: AuthStore;
let routes: Routes;
let codes: string[];

const post = (body: unknown, cookie?: string) =>
  new Request("http://x/", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie: `${COOKIE}=${cookie}` } : {}) },
    body: JSON.stringify(body),
  });
async function call(fn: (req: never) => Response | Promise<Response>, r: Request) {
  try {
    return await fn(r as never);
  } catch (e) {
    return new Response(null, { status: (e as { status?: number }).status ?? 500 });
  }
}
const cookieOf = (r: Response) => r.headers.get("Set-Cookie")?.match(new RegExp(`${COOKIE}=([^;]+)`))?.[1];

async function passwordSession() {
  const r = await call(
    routes["/api/auth/login"].POST,
    post({ email: "op@example.org", password: "correct horse battery" }),
  );
  expect(r.status).toBe(200);
  const { challenge_id } = (await r.json()) as { challenge_id: string };
  const v = await call(routes["/api/auth/verify"].POST, post({ challenge_id, code: codes.at(-1) }));
  return cookieOf(v)!;
}

async function registerPasskey(cookie: string, auth: SoftAuthenticator, origin = ORIGIN) {
  const o = await call(routes["/api/auth/passkey/register/options"].POST, post({}, cookie));
  const { ticket, options } = (await o.json()) as { ticket: string; options: { challenge: string } };
  return call(
    routes["/api/auth/passkey/register"].POST,
    post({ ticket, response: auth.register(options, origin) }, cookie),
  );
}

async function loginOptions() {
  const o = await call(routes["/api/auth/passkey/login/options"].POST, post({}));
  return (await o.json()) as { ticket: string; options: { challenge: string } };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "passkey-"));
  store = new AuthStore(dir);
  store.createUser({
    email: "op@example.org",
    name: "Olu Operator",
    role: "auditor",
    phone: "+4915100000004",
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

describe("passkeys", () => {
  test("register, then log in without password or code", async () => {
    const auth = new SoftAuthenticator();
    const cookie = await passwordSession();
    const reg = await registerPasskey(cookie, auth);
    expect(reg.status).toBe(201);
    const stored = store.passkeys(store.userByEmail("op@example.org")!.user_id);
    expect(stored).toHaveLength(1);
    expect(JSON.parse(stored[0]!.transports)).toEqual(["internal"]);

    const { ticket, options } = await loginOptions();
    const r = await call(routes["/api/auth/passkey/login"].POST, post({ ticket, response: auth.login(options) }));
    expect(r.status).toBe(200);
    expect(cookieOf(r)).toBeTruthy();
    expect(store.passkey(auth.credentialId.toString("base64url"))!.counter).toBe(1);
  });

  test("a registered passkey replaces the password", async () => {
    const cookie = await passwordSession();
    await registerPasskey(cookie, new SoftAuthenticator());
    const r = await call(
      routes["/api/auth/login"].POST,
      post({ email: "op@example.org", password: "correct horse battery" }),
    );
    expect(r.status).toBe(409);
  });

  test("challenges are stored once: a replayed assertion is refused", async () => {
    const auth = new SoftAuthenticator();
    await registerPasskey(await passwordSession(), auth);
    const { ticket, options } = await loginOptions();
    const response = auth.login(options);
    expect((await call(routes["/api/auth/passkey/login"].POST, post({ ticket, response }))).status).toBe(200);
    expect((await call(routes["/api/auth/passkey/login"].POST, post({ ticket, response }))).status).toBe(401);
  });

  test("a counter that goes backwards is refused (cloned authenticator)", async () => {
    const auth = new SoftAuthenticator();
    await registerPasskey(await passwordSession(), auth);
    let o = await loginOptions();
    auth.counter = 5;
    expect(
      (await call(routes["/api/auth/passkey/login"].POST, post({ ticket: o.ticket, response: auth.login(o.options) })))
        .status,
    ).toBe(200);
    o = await loginOptions();
    auth.counter = 2;
    expect(
      (await call(routes["/api/auth/passkey/login"].POST, post({ ticket: o.ticket, response: auth.login(o.options) })))
        .status,
    ).toBe(401);
  });

  test("wrong origin and unknown credentials are refused", async () => {
    const auth = new SoftAuthenticator();
    const cookie = await passwordSession();
    expect((await registerPasskey(cookie, auth, "https://evil.example")).status).toBe(400);
    await registerPasskey(cookie, auth);
    const o = await loginOptions();
    expect(
      (
        await call(
          routes["/api/auth/passkey/login"].POST,
          post({ ticket: o.ticket, response: auth.login(o.options, "https://evil.example") }),
        )
      ).status,
    ).toBe(401);
    const stranger = new SoftAuthenticator();
    const o2 = await loginOptions();
    expect(
      (
        await call(
          routes["/api/auth/passkey/login"].POST,
          post({ ticket: o2.ticket, response: stranger.login(o2.options) }),
        )
      ).status,
    ).toBe(401);
  });

  test("with AUTH_PASSKEY_2FA=on a passkey login still needs the second factor", async () => {
    const auth = new SoftAuthenticator();
    await registerPasskey(await passwordSession(), auth);
    routes = createAuth(store, { ...ENV, AUTH_PASSKEY_2FA: "on" }).routes;
    const { ticket, options } = await loginOptions();
    const r = await call(routes["/api/auth/passkey/login"].POST, post({ ticket, response: auth.login(options) }));
    expect(r.status).toBe(200);
    expect(cookieOf(r)).toBeUndefined();
    const body = (await r.json()) as { user: unknown; challenge: { challenge_id: string } };
    expect(body.user).toBeNull();
    const v = await call(
      routes["/api/auth/verify"].POST,
      post({ challenge_id: body.challenge.challenge_id, code: codes.at(-1) }),
    );
    expect(cookieOf(v)).toBeTruthy();
  });

  test("registration needs a session", async () => {
    expect((await call(routes["/api/auth/passkey/register/options"].POST, post({}))).status).toBe(401);
  });
});
