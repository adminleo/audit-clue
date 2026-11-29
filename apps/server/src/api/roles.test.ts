import { expect, test } from "bun:test";
import { adminOnly, protect, requireApprover } from "./app.ts";
import { workbenchRoutes } from "../workbench/routes.ts";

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

test("accusations and PBC requests: only admins and auditors may approve or reject, viewers never", async () => {
  expect(requireApprover({ role: "admin" }).role).toBe("admin");
  expect(requireApprover({ role: "auditor" }).role).toBe("auditor");
  expect(() => requireApprover({ role: "viewer" })).toThrow("only admins and auditors send accusations");
  expect(() => requireApprover({ role: "viewer" }, "approve document requests")).toThrow(
    "only admins and auditors approve document requests",
  );
  // The route is not admin-only (auditors send too); the role check lives in the handler.
  expect(adminOnly("/api/wb/drafts/:draft_id/accuse", "POST")).toBe(false);

  // Workbench PBC send / reject / undo routes refuse viewers with 403 before touching the workbench engine.
  let called = false;
  const fakeBench = {
    decisions: {
      all: () => [
        {
          decision_id: "d-rej-1",
          target: { kind: "suggestion", id: "s-1" },
          action: "reject",
          reason: "not needed",
          value: null,
          by: { user_id: "u-aud", name: "Auditor" },
          at: "2026-11-29T12:00:00Z",
          undone: null,
        },
      ],
    },
    send: async () => {
      called = true;
      return {};
    },
    decide: async () => {
      called = true;
      return {};
    },
    undo: () => {
      called = true;
      return {};
    },
  };
  const wbRoutes = workbenchRoutes(
    async () => {
      throw new Error("context should not be called");
    },
    (req) => ({ user_id: "u-1", name: "Viewer", role: req.headers.get("x-role") ?? "viewer" }),
    null,
    null,
    null,
    async () => fakeBench as never,
  );
  const sendPost = wbRoutes["/api/wb/requests/:suggestion_id/send"].POST;
  const sendErr = await sendPost(
    Object.assign(
      new Request("http://x/api/wb/requests/s-1/send", {
        method: "POST",
        headers: { "x-role": "viewer", "content-type": "application/json" },
        body: JSON.stringify({
          confirm: true,
          dataset: "final",
          tx_ids: ["GJ-2025-0000001"],
          dry_run: false,
          max_units: 1,
        }),
      }),
      { params: { suggestion_id: "s-1" } },
    ),
  ).catch((e: { status?: number; message?: string }) => e);
  expect(sendErr).toMatchObject({ status: 403 });

  const decPost = wbRoutes["/api/wb/decisions"].POST;
  const rejectErr = await decPost(
    Object.assign(
      new Request("http://x/api/wb/decisions", {
        method: "POST",
        headers: { "x-role": "viewer", "content-type": "application/json" },
        body: JSON.stringify({
          target: { kind: "suggestion", id: "s-1" },
          action: "reject",
          reason: "duplicate",
          value: null,
        }),
      }),
      { params: {} },
    ),
  ).catch((e: { status?: number }) => e);
  expect(rejectErr).toMatchObject({ status: 403 });

  const undoPost = wbRoutes["/api/wb/decisions/:decision_id/undo"].POST;
  const undoErr = await undoPost(
    Object.assign(
      new Request("http://x/api/wb/decisions/d-rej-1/undo", {
        method: "POST",
        headers: { "x-role": "viewer", "content-type": "application/json" },
        body: JSON.stringify({ reason: "reopen" }),
      }),
      { params: { decision_id: "d-rej-1" } },
    ),
  ).catch((e: { status?: number }) => e);
  expect(undoErr).toMatchObject({ status: 403 });
  expect(called).toBe(false);
});
