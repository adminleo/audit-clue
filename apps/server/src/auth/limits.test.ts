/** Brute-force and cost limits: account lockout, per-IP limit, Verify start cap (Vonage mocked, no network). */
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IP_LIMIT } from "./limits.ts";
import { COOKIE, createAuth } from "./routes.ts";
import { AuthStore } from "./store.ts";

const ENV = { VONAGE_MODE: "mock", AUDIT_CLUE_ENV: "local", AUTH_TRUST_PROXY: "on" };
type Routes = ReturnType<typeof createAuth>["routes"];
const PASSWORD = "correct horse battery";

let dir: string;
let store: AuthStore;
let routes: Routes;
let codes: string[];
let ipCounter = 0;

const post = (body: unknown, ip = `203.0.113.${++ipCounter % 250}`, cookie?: string) =>
  new Request("http://x/", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": ip,
      ...(cookie ? { cookie: `${COOKIE}=${cookie}` } : {}),
    },
    body: JSON.stringify(body),
  });

async function call(fn: (req: never) => Response | Promise<Response>, r: Request) {
  try {
    return await fn(r as never);
  } catch (e) {
    return new Response(null, { status: (e as { status?: number }).status ?? 500 });
  }
}
const login = (password: string, ip?: string, email = "op@example.org") =>
  call(routes["/api/auth/login"].POST, post({ email, password }, ip));
const events = (name: string) => store.events().filter((e) => e.event === name);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "limits-"));
  store = new AuthStore(dir);
  store.createUser({
    email: "op@example.org",
    name: "Olu Operator",
    role: "admin",
    phone: "+4915100000004",
    password: PASSWORD,
    createdBy: "test",
  });
  routes = createAuth(store, ENV, { draftExists: async () => true }).routes;
  codes = [];
  spyOn(console, "log").mockImplementation((msg: string) => {
    const m = String(msg).match(/\[mock 2FA\] code for .*: (\d{6})/);
    if (m) codes.push(m[1]!);
  });
});
afterEach(() => {
  setSystemTime();
  rmSync(dir, { recursive: true, force: true });
});

describe("account lockout", () => {
  test("5 failures lock the email for 15 minutes, even for the right password, with the same error", async () => {
    for (let i = 0; i < 5; i++) expect((await login("wrong password")).status).toBe(401);
    expect(events("login_locked")).toHaveLength(1);
    const locked = await login(PASSWORD);
    expect(locked.status).toBe(401);
    expect(codes).toHaveLength(0); // no Verify request while locked
    setSystemTime(new Date(Date.now() + 16 * 60 * 1000));
    expect((await login(PASSWORD)).status).toBe(200);
    expect(codes).toHaveLength(1);
  });

  test("unknown emails lock the same way (no enumeration)", async () => {
    for (let i = 0; i < 5; i++) expect((await login("x", undefined, "ghost@example.org")).status).toBe(401);
    expect((await login("x", undefined, "ghost@example.org")).status).toBe(401);
    expect(events("login_locked")).toHaveLength(1);
  });
});

describe("per-IP limit", () => {
  test(`more than ${IP_LIMIT.limit} auth requests a minute from one IP are refused, then allowed again`, async () => {
    const ip = "198.51.100.23";
    for (let i = 0; i < IP_LIMIT.limit; i++) await call(routes["/api/auth/passkey/login/options"].POST, post({}, ip));
    expect((await login(PASSWORD, ip)).status).toBe(429);
    expect(codes).toHaveLength(0);
    expect(events("rate_limited").length).toBeGreaterThan(0);
    // Other IPs are not affected.
    expect((await login(PASSWORD, "198.51.100.24")).status).toBe(200);
    setSystemTime(new Date(Date.now() + 61 * 1000));
    expect((await login(PASSWORD, ip)).status).toBe(200);
  });

  test("X-Forwarded-For is ignored unless AUTH_TRUST_PROXY=on", async () => {
    routes = createAuth(store, { ...ENV, AUTH_TRUST_PROXY: undefined }).routes;
    // Without a trusted proxy and without a socket, every request counts as the same unknown client.
    for (let i = 0; i < IP_LIMIT.limit; i++)
      await call(routes["/api/auth/passkey/login/options"].POST, post({}, `192.0.2.${i}`));
    expect((await login(PASSWORD, "192.0.2.200")).status).toBe(429);
  });
});

describe("Verify start cap", () => {
  test("at most 5 Verify requests per user and hour; the 6th never reaches Vonage", async () => {
    for (let i = 0; i < 5; i++) expect((await login(PASSWORD)).status).toBe(200);
    expect(codes).toHaveLength(5);
    expect((await login(PASSWORD)).status).toBe(429);
    expect(codes).toHaveLength(5);
    expect(events("2fa_limited")).toHaveLength(1);
    setSystemTime(new Date(Date.now() + 61 * 60 * 1000));
    expect((await login(PASSWORD)).status).toBe(200);
    expect(codes).toHaveLength(6);
  });

  test("the cap also covers accusation step-ups", async () => {
    const r = await login(PASSWORD);
    const { challenge_id } = (await r.json()) as { challenge_id: string };
    const v = await call(routes["/api/auth/verify"].POST, post({ challenge_id, code: codes.at(-1) }));
    const cookie = v.headers.get("Set-Cookie")!.match(new RegExp(`${COOKIE}=([^;]+)`))![1]!;
    for (let i = 0; i < 4; i++)
      expect((await call(routes["/api/auth/stepup"].POST, post({ draft_id: "d" }, undefined, cookie))).status).toBe(
        200,
      );
    expect((await call(routes["/api/auth/stepup"].POST, post({ draft_id: "d" }, undefined, cookie))).status).toBe(429);
    expect(codes).toHaveLength(5);
  });
});
