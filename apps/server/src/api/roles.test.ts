import { expect, test } from "bun:test";
import { adminOnly, protect } from "./app.ts";

const ok = () => Response.json({ ok: true });
const routes = protect(
  {
    "/api/wb/cases": ok,
    "/api/admin/evaluation": ok,
    "/api/admin/figures": { GET: ok, POST: ok },
    "/api/benchmarks/synthetic/:id": { GET: ok, POST: ok },
  },
  (req) => {
    const role = req.headers.get("x-role");
    if (!role) throw Object.assign(new Error("login required"), { status: 401 });
    return { role };
  },
);

async function status(path: string, method: "GET" | "POST", role?: string) {
  const v = routes[path]!;
  const h = typeof v === "function" ? v : v[method]!;
  try {
    const res = await h(new Request(`http://x${path}`, { method, headers: role ? { "x-role": role } : {} }) as never);
    return res.status;
  } catch (e) {
    return (e as { status?: number }).status ?? 500;
  }
}

test("admin routes: admins only, whatever the handler checks itself", () => {
  expect(adminOnly("/api/admin/users", "GET")).toBe(true);
  expect(adminOnly("/api/admin/evaluation", "ANY")).toBe(true);
  expect(adminOnly("/api/benchmarks/synthetic/x", "POST")).toBe(true);
  expect(adminOnly("/api/benchmarks/synthetic/x", "GET")).toBe(false);
  expect(adminOnly("/api/datasets/:name/upload", "POST")).toBe(true);
  expect(adminOnly("/api/datasets/:name/status", "GET")).toBe(false);
  expect(adminOnly("/api/wb/cases", "ANY")).toBe(false);
});

test("role matrix: no login 401, analyst 403 on admin routes, admin everywhere", async () => {
  expect(await status("/api/wb/cases", "GET")).toBe(401);
  expect(await status("/api/wb/cases", "GET", "auditor")).toBe(200);
  expect(await status("/api/admin/evaluation", "GET", "auditor")).toBe(403);
  expect(await status("/api/admin/figures", "POST", "auditor")).toBe(403);
  expect(await status("/api/admin/figures", "GET", "viewer")).toBe(403);
  expect(await status("/api/benchmarks/synthetic/:id", "POST", "auditor")).toBe(403);
  expect(await status("/api/benchmarks/synthetic/:id", "GET", "auditor")).toBe(200);
  for (const [p, m] of [
    ["/api/wb/cases", "GET"],
    ["/api/admin/evaluation", "GET"],
    ["/api/admin/figures", "POST"],
    ["/api/benchmarks/synthetic/:id", "POST"],
  ] as const)
    expect(await status(p, m, "admin")).toBe(200);
});
