import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthStore } from "../auth/store.ts";
import { ROOT } from "../config.ts";
import { DESKTOP_USER_ID, desktopOptions, desktopRoutes, ensureSample, localDatasets } from "./runtime.ts";

const TOKEN = "t".repeat(40);
const home = mkdtempSync(join(tmpdir(), "audit-clue-desktop-"));
const valid = { AUDIT_CLUE_DESKTOP: "1", AUDIT_CLUE_DESKTOP_TOKEN: TOKEN, AUDIT_CLUE_HOME: home };

afterAll(() => rmSync(home, { recursive: true, force: true }));

test("desktop mode needs its flag, a local env, a long token and an absolute home", () => {
  expect(desktopOptions(valid)).toEqual({ token: TOKEN, home });
  expect(() => desktopOptions({ ...valid, AUDIT_CLUE_DESKTOP: undefined })).toThrow();
  expect(() => desktopOptions({ ...valid, AUDIT_CLUE_ENV: "production" })).toThrow();
  expect(() => desktopOptions({ ...valid, NODE_ENV: "production" })).toThrow();
  expect(() => desktopOptions({ ...valid, AUDIT_CLUE_DESKTOP_TOKEN: "short" })).toThrow();
  expect(() => desktopOptions({ ...valid, AUDIT_CLUE_HOME: "relative/home" })).toThrow();
});

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

test("the server image never reaches desktop mode", () => {
  // The image runs index.ts; only desktop/main.ts builds desktop options.
  expect(readFileSync(join(ROOT, "apps/server/src/index.ts"), "utf8")).not.toContain("desktop");
  for (const path of [join(ROOT, "Dockerfile"), ...filesUnder(join(ROOT, "deploy"))]) {
    const text = readFileSync(path, "utf8");
    expect(text).not.toContain("AUDIT_CLUE_DESKTOP");
    expect(text).not.toContain("desktop/main");
  }
});

test("datasets are folders with raw/ or records/ and a valid name", () => {
  ensureSample(home, "local-sample");
  mkdirSync(join(home, "data", "local-acme", "raw"), { recursive: true });
  mkdirSync(join(home, "data", "local-empty"), { recursive: true });
  mkdirSync(join(home, "data", "Not A Dataset", "raw"), { recursive: true });
  expect(localDatasets(home)).toEqual(["local-acme", "local-sample"]);
});

let store: AuthStore;
let routes: ReturnType<typeof desktopRoutes>;
beforeAll(() => {
  store = new AuthStore(join(home, "state"));
  routes = desktopRoutes({ token: TOKEN, home }, store, {
    AUDIT_CLUE_DATASET: "local-sample",
    GEMINI_API_KEY: "secret-gemini-value",
  });
});

const cookies = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]!);

test("enter: the launch token opens a session for the one local admin; anything else is refused", () => {
  const bad = routes.open["/desktop/enter"].GET(new Request("http://127.0.0.1/desktop/enter?token=nope"));
  expect(bad.status).toBe(403);

  const res = routes.open["/desktop/enter"].GET(
    new Request(`http://127.0.0.1/desktop/enter?token=${TOKEN}&next=/app/settings`),
  );
  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe("/app/settings");
  const session = cookies(res)
    .find((c) => c.startsWith("ac_session="))!
    .split("=")[1]!;
  expect(store.sessionUser(session)?.user_id).toBe(DESKTOP_USER_ID);
  expect(store.user(DESKTOP_USER_ID)?.role).toBe("admin");

  // Never redirects off the app.
  const away = routes.open["/desktop/enter"].GET(
    new Request(`http://127.0.0.1/desktop/enter?token=${TOKEN}&next=https://example.org`),
  );
  expect(away.headers.get("Location")).toBe("/app/cases");
});

test("session renewal needs the launch cookie", () => {
  const renew = routes.open["/api/desktop/session"].POST;
  expect(renew(new Request("http://127.0.0.1/api/desktop/session", { method: "POST" })).status).toBe(401);
  const ok = renew(
    new Request("http://127.0.0.1/api/desktop/session", { method: "POST", headers: { Cookie: `ac_desktop=${TOKEN}` } }),
  );
  expect(ok.status).toBe(200);
  expect(cookies(ok).some((c) => c.startsWith("ac_session="))).toBe(true);
});

test("status says yes or no about keys and never returns a value", async () => {
  const res = routes.guarded["/api/desktop/status"].GET();
  const text = await res.text();
  expect(text).not.toContain("secret-gemini-value");
  const body = JSON.parse(text) as Record<string, unknown>;
  expect(body).toMatchObject({ gemini_key: true, challenge_token: false, dry_run: true, dataset: "local-sample" });
  expect(body.clickhouse).toBeNull();
  expect(body.llm).toEqual({
    provider: "gemini",
    enabled: true,
    model: "gemini-flash-latest",
    base_url: null,
    key: false,
  });
});

test("ClickHouse: status shows host and the dev database, never user or password", async () => {
  const cloud = desktopRoutes({ token: TOKEN, home }, store, {
    AUDIT_CLUE_DATASET: "local-sample",
    CLICKHOUSE_URL: "https://ch.example.invalid:8443",
    CLICKHOUSE_USER: "secret-user",
    CLICKHOUSE_PASSWORD: "secret-password",
  });
  const text = await cloud.guarded["/api/desktop/status"].GET().text();
  expect(text).not.toContain("secret-");
  expect(JSON.parse(text).clickhouse).toEqual({
    host: "ch.example.invalid:8443",
    database: "audit_clue_dev_local_sample",
  });
});
