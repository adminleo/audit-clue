import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { ConfigResponse, ExpenseReview, Lead, UserResponse, WbCaseCard, WbCaseFile } from "@audit-clue/contracts";
import { createServer } from "../api/app.ts";
import { createPreview, type PreviewRuntime } from "./runtime.ts";

let preview: PreviewRuntime;
let server: ReturnType<typeof createServer>;
let cookie: string;

function request(path: string, method = "GET", authenticated = true) {
  return fetch(new URL(path, server.url), {
    method,
    headers: authenticated ? { Cookie: cookie } : {},
    redirect: "manual",
  });
}

beforeAll(async () => {
  preview = await createPreview();
  server = createServer(0, { preview });
  const entry = await request("/", "GET", false);
  expect(entry.status).toBe(303);
  expect(entry.headers.get("location")).toBe("/app/cases");
  const setCookie = entry.headers.get("set-cookie")!;
  expect(setCookie).toContain("HttpOnly");
  cookie = setCookie.split(";")[0]!;
}, 30000);

afterAll(async () => {
  await server?.stop(true);
  preview?.close();
});

test("a sample viewer can inspect detected cases with zero units", async () => {
  expect((await request("/api/wb/cases", "GET", false)).status).toBe(401);
  expect(UserResponse.parse(await (await request("/api/me")).json()).user.role).toBe("viewer");
  expect(ConfigResponse.parse(await (await request("/api/config")).json())).toMatchObject({
    dry_run: true,
    budget: { used: 0, limit: 0 },
  });
  const cases = WbCaseCard.array().parse(await (await request("/api/wb/cases")).json());
  expect(cases.map((c) => c.name).sort()).toEqual(["Ann A. Rep", "Finn Q. Manager"]);
  const file = WbCaseFile.parse(await (await request("/api/wb/cases/c-p-00001")).json());
  expect(file.gain.finding).toBe("Paid $55,000 above their usual month");
});

test("the preview rejects another dataset, auth endpoints, writes and exports that log decisions", async () => {
  expect((await request("/api/wb/cases?dataset=other")).status).toBe(404);
  expect((await request("/api/auth/signup", "POST")).status).toBe(403);
  expect((await request("/api/wb/decisions", "POST")).status).toBe(403);
  expect((await request("/api/wb/report/workpaper.html")).status).toBe(403);
  expect((await request("/api/llm/next-step", "POST")).status).toBe(403);
  expect(await (await request("/api/llm/status")).json()).toMatchObject({ enabled: false });
  expect(await (await request("/api/wb/decisions")).json()).toEqual([]);
});

test("the investigation pages can read only the sample's leads, reviews and cached entry IDs", async () => {
  const leads = Lead.array().parse(await (await request("/api/leads")).json());
  expect(await Bun.file(join(preview.cfg.stateDir, "leads.json")).json()).toEqual(leads);
  expect(ExpenseReview.array().parse(await (await request("/api/reviews")).json())).toEqual([]);
  expect(await (await request("/api/planner/received")).json()).toEqual([]);
  expect((await request("/api/pbc", "POST")).status).toBe(403);
});
