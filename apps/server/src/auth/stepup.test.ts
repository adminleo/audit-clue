/** Fallback chain, signed Vonage callbacks (mocked, no network) and the accusation step-up. */
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifySignedCallback } from "./callback.ts";
import { COOKIE, createAuth } from "./routes.ts";
import { AuthStore } from "./store.ts";
import { parseWorkflow } from "./verify.ts";

const SECRET = "test-signature-secret-not-real-0123456789";
const ENV = {
  VONAGE_MODE: "mock",
  AUDIT_CLUE_ENV: "local",
  VONAGE_WORKFLOW: "whatsapp_interactive,sms,voice",
  VONAGE_SIGNATURE_SECRET: SECRET,
};
const DRAFTS = new Set(["draft-a", "draft-b"]);
type Routes = ReturnType<typeof createAuth>["routes"];

let dir: string;
let store: AuthStore;
let routes: Routes;
let codes: string[];

const req = (method: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  new Request("http://x/", {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie: `${COOKIE}=${cookie}` } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const withParams = (r: Request, params: Record<string, string>) => Object.assign(r, { params });

async function call(fn: (req: never) => Response | Promise<Response>, r: Request) {
  try {
    return await fn(r as never);
  } catch (e) {
    return new Response(null, { status: (e as { status?: number }).status ?? 500 });
  }
}

function sign(body: string, opts: { secret?: string; iat?: number; hash?: string } = {}) {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = enc({ alg: "HS256", typ: "JWT" });
  const claims = enc({
    iat: opts.iat ?? Math.floor(Date.now() / 1000),
    jti: crypto.randomUUID(),
    iss: "Vonage",
    api_key: "abc123",
    payload_hash: opts.hash ?? createHash("sha256").update(body).digest("hex"),
  });
  const sig = createHmac("sha256", opts.secret ?? SECRET)
    .update(`${head}.${claims}`)
    .digest("base64url");
  return `Bearer ${head}.${claims}.${sig}`;
}

async function callback(payload: Record<string, unknown>, auth?: string) {
  const body = JSON.stringify(payload);
  return call(
    routes["/api/auth/vonage/callback"].POST,
    req("POST", body, undefined, { authorization: auth ?? sign(body) }),
  );
}

async function poll(challengeId: string, cookie?: string) {
  const r = await call(
    routes["/api/auth/challenge/:challenge_id"].GET,
    withParams(req("GET", undefined, cookie), { challenge_id: challengeId }),
  );
  return { r, body: r.status === 200 ? ((await r.json()) as { status: string; user: unknown }) : null };
}

async function startLogin() {
  const r = await call(
    routes["/api/auth/login"].POST,
    req("POST", { email: "aud@example.org", password: "correct horse battery" }),
  );
  expect(r.status).toBe(200);
  return (await r.json()) as { challenge_id: string; channels: string[]; mock: boolean };
}

const verifyIdOf = (challengeId: string) => store.challenge(challengeId)!.verify_id;
const cookieOf = (r: Response) => r.headers.get("Set-Cookie")!.match(new RegExp(`${COOKIE}=([^;]+)`))![1]!;

async function session() {
  const { challenge_id } = await startLogin();
  const v = await call(routes["/api/auth/verify"].POST, req("POST", { challenge_id, code: codes.at(-1) }));
  expect(v.status).toBe(200);
  return cookieOf(v);
}

async function stepUp(cookie: string, draftId = "draft-a") {
  const r = await call(routes["/api/auth/stepup"].POST, req("POST", { draft_id: draftId }, cookie));
  expect(r.status).toBe(200);
  return ((await r.json()) as { challenge_id: string }).challenge_id;
}

async function stepUpStatus(cookie: string, draftId: string) {
  const r = await call(
    routes["/api/auth/stepup/:draft_id"].GET,
    withParams(req("GET", undefined, cookie), { draft_id: draftId }),
  );
  return (await r.json()) as { approved: boolean };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stepup-"));
  store = new AuthStore(dir);
  store.createUser({
    email: "aud@example.org",
    name: "Ali Auditor",
    role: "auditor",
    phone: "+4915100000002",
    password: "correct horse battery",
    createdBy: "test",
  });
  routes = createAuth(store, ENV, { draftExists: async (_r, id) => DRAFTS.has(id) }).routes;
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

describe("workflow", () => {
  test("defaults to SMS only and validates channel names", () => {
    expect(parseWorkflow(undefined)).toEqual(["sms"]);
    expect(parseWorkflow("whatsapp_interactive, sms ,voice")).toEqual(["whatsapp_interactive", "sms", "voice"]);
    expect(() => parseWorkflow("telegram")).toThrow();
    expect(() => parseWorkflow("sms,voice,whatsapp,whatsapp_interactive")).toThrow();
    expect(() => parseWorkflow("sms,sms")).toThrow();
  });

  test("login reports the chain and mock mode", async () => {
    const ch = await startLogin();
    expect(ch.channels).toEqual(["whatsapp_interactive", "sms", "voice"]);
    expect(ch.mock).toBe(true);
  });
});

describe("tap-to-approve login via callback", () => {
  test("a signed completed event approves; polling then sets the session once", async () => {
    const { challenge_id } = await startLogin();
    expect((await poll(challenge_id)).body!.status).toBe("pending");
    const cb = await callback({
      request_id: verifyIdOf(challenge_id),
      type: "event",
      channel: "whatsapp_interactive",
      status: "completed",
    });
    expect(cb.status).toBe(204);
    const { r, body } = await poll(challenge_id);
    expect(body!.status).toBe("approved");
    expect(body!.user).not.toBeNull();
    expect(r.headers.get("Set-Cookie")).toContain(`${COOKIE}=`);
    expect((await poll(challenge_id)).r.status).toBe(410);
  });

  test("user_rejected (tapped no) rejects and gives no session", async () => {
    const { challenge_id } = await startLogin();
    await callback({ request_id: verifyIdOf(challenge_id), type: "event", status: "user_rejected" });
    const { r, body } = await poll(challenge_id);
    expect(body!.status).toBe("rejected");
    expect(r.headers.get("Set-Cookie")).toBeNull();
    // A later "completed" cannot overturn a decision.
    await callback({ request_id: verifyIdOf(challenge_id), type: "summary", status: "completed" });
    expect((await poll(challenge_id)).body!.status).toBe("rejected");
  });

  test("a failed channel only falls back; the summary ends the request", async () => {
    const { challenge_id } = await startLogin();
    await callback({
      request_id: verifyIdOf(challenge_id),
      type: "event",
      channel: "whatsapp_interactive",
      status: "failed",
    });
    expect((await poll(challenge_id)).body!.status).toBe("pending");
    await callback({ request_id: verifyIdOf(challenge_id), type: "summary", status: "expired" });
    expect((await poll(challenge_id)).body!.status).toBe("expired");
  });

  test("the SMS fallback code still works while the tap is pending", async () => {
    const { challenge_id } = await startLogin();
    const v = await call(routes["/api/auth/verify"].POST, req("POST", { challenge_id, code: codes.at(-1) }));
    expect(v.status).toBe(200);
    expect(v.headers.get("Set-Cookie")).toContain(`${COOKIE}=`);
  });

  test("bad signature, wrong secret, stale token and tampered body are refused", async () => {
    const { challenge_id } = await startLogin();
    const payload = { request_id: verifyIdOf(challenge_id), type: "event", status: "completed" };
    const body = JSON.stringify(payload);
    expect((await callback(payload, "Bearer nope")).status).toBe(401);
    expect((await callback(payload, sign(body, { secret: "other-secret" }))).status).toBe(401);
    expect((await callback(payload, sign(body, { iat: Math.floor(Date.now() / 1000) - 3600 }))).status).toBe(401);
    expect((await callback(payload, sign(body, { hash: "0".repeat(64) }))).status).toBe(401);
    expect((await callback(payload, "")).status).toBe(401);
    expect((await poll(challenge_id)).body!.status).toBe("pending");
  });

  test("callbacks are refused without a configured signature secret", async () => {
    routes = createAuth(store, { ...ENV, VONAGE_SIGNATURE_SECRET: undefined }).routes;
    const { challenge_id } = await startLogin();
    expect((await callback({ request_id: verifyIdOf(challenge_id), type: "event", status: "completed" })).status).toBe(
      503,
    );
  });

  test("verifySignedCallback accepts a well-formed token", () => {
    const body = '{"request_id":"r1","status":"completed"}';
    expect(() => verifySignedCallback(sign(body), body, SECRET)).not.toThrow();
  });

  test("the mock tap approves only in mock mode", async () => {
    const { challenge_id } = await startLogin();
    const tap = await call(routes["/api/auth/mock/tap"].POST, req("POST", { challenge_id, decision: "approve" }));
    expect(tap.status).toBe(200);
    expect((await poll(challenge_id)).body!.status).toBe("approved");
  });
});

describe("accusation step-up", () => {
  test("approval is bound to one draft and the user who started it", async () => {
    const cookie = await session();
    const challengeId = await stepUp(cookie, "draft-a");
    expect((await stepUpStatus(cookie, "draft-a")).approved).toBe(false);
    await callback({
      request_id: verifyIdOf(challengeId),
      type: "event",
      channel: "whatsapp_interactive",
      status: "completed",
    });
    expect((await stepUpStatus(cookie, "draft-a")).approved).toBe(true);
    // Wrong draft: the approval does not carry over.
    expect((await stepUpStatus(cookie, "draft-b")).approved).toBe(false);
    expect(store.consumeStepUp(store.userByEmail("aud@example.org")!.user_id, "draft-b")).toBeNull();
  });

  test("a step-up never creates a session", async () => {
    const cookie = await session();
    const challengeId = await stepUp(cookie);
    await callback({ request_id: verifyIdOf(challengeId), type: "summary", status: "completed" });
    const { r, body } = await poll(challengeId, cookie);
    expect(body!.status).toBe("approved");
    expect(body!.user).toBeNull();
    expect(r.headers.get("Set-Cookie")).toBeNull();
    // Without the session that started it, the step-up challenge is invisible.
    expect((await poll(challengeId)).r.status).toBe(401);
  });

  test("a typed code approves the step-up for that draft", async () => {
    const cookie = await session();
    const challengeId = await stepUp(cookie, "draft-b");
    const v = await call(
      routes["/api/auth/verify"].POST,
      req("POST", { challenge_id: challengeId, code: codes.at(-1) }, cookie),
    );
    expect(v.status).toBe(200);
    expect(((await v.json()) as { approved: boolean }).approved).toBe(true);
    expect((await stepUpStatus(cookie, "draft-b")).approved).toBe(true);
  });

  test("approval expires after 10 minutes and is single use", async () => {
    const cookie = await session();
    const userId = store.userByEmail("aud@example.org")!.user_id;
    const challengeId = await stepUp(cookie);
    await callback({ request_id: verifyIdOf(challengeId), type: "event", status: "completed" });
    expect(store.consumeStepUp(userId, "draft-a")).not.toBeNull();
    expect(store.consumeStepUp(userId, "draft-a")).toBeNull();

    const second = await stepUp(cookie);
    await callback({ request_id: verifyIdOf(second), type: "event", status: "completed" });
    expect((await stepUpStatus(cookie, "draft-a")).approved).toBe(true);
    setSystemTime(new Date(Date.now() + 11 * 60 * 1000));
    expect((await stepUpStatus(cookie, "draft-a")).approved).toBe(false);
  });

  test("a step-up challenge expires unanswered", async () => {
    const cookie = await session();
    const challengeId = await stepUp(cookie);
    setSystemTime(new Date(Date.now() + 11 * 60 * 1000));
    expect((await poll(challengeId, cookie)).body!.status).toBe("expired");
  });

  test("Freigeben is refused until the draft's proof check says proven", async () => {
    routes = createAuth(store, ENV, {
      draftExists: async (_r, id) => DRAFTS.has(id),
      draftProven: async (_r, id) => id === "draft-a",
    }).routes;
    const cookie = await session();
    expect((await call(routes["/api/auth/stepup"].POST, req("POST", { draft_id: "draft-b" }, cookie))).status).toBe(
      409,
    );
    expect((await call(routes["/api/auth/stepup"].POST, req("POST", { draft_id: "draft-a" }, cookie))).status).toBe(
      200,
    );
  });

  test("unknown drafts and viewers are refused", async () => {
    const cookie = await session();
    expect((await call(routes["/api/auth/stepup"].POST, req("POST", { draft_id: "nope" }, cookie))).status).toBe(404);
    store.createUser({
      email: "view@example.org",
      name: "Vic Viewer",
      role: "viewer",
      phone: "+4915100000003",
      password: "another long password",
      createdBy: "test",
    });
    const r = await call(
      routes["/api/auth/login"].POST,
      req("POST", { email: "view@example.org", password: "another long password" }),
    );
    const { challenge_id } = (await r.json()) as { challenge_id: string };
    const v = await call(routes["/api/auth/verify"].POST, req("POST", { challenge_id, code: codes.at(-1) }));
    const viewer = cookieOf(v);
    expect((await call(routes["/api/auth/stepup"].POST, req("POST", { draft_id: "draft-a" }, viewer))).status).toBe(
      403,
    );
  });
});
