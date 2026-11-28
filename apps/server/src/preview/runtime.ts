/** Public, read-only viewer scoped to one process and its invented case. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { User } from "@audit-clue/contracts";
import type { RouteValue } from "../api/app.ts";
import { AuthError } from "../auth/routes.ts";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { ensureGraph } from "../graph/index.ts";
import { ingestLocalFiles } from "../ingest/index.ts";
import { writeSampleCase } from "./sample.ts";

// Explicit list because some GETs (e.g. report exports) record a decision or download from a provider.
const READS = new Set([
  "/api/config",
  "/api/people",
  "/api/persons/:person_id",
  "/api/entries/:tx_id",
  "/api/leads",
  "/api/leads/:lead_id",
  "/api/zip/*",
  "/api/planner/next",
  "/api/planner/received",
  "/api/reviews",
  "/api/drafts",
  "/api/log",
  "/api/llm/status",
  "/api/admin/overview",
  "/api/admin/monthly",
  "/api/admin/people",
  "/api/admin/accounts",
  "/api/admin/records",
  "/api/admin/records/:table",
  "/api/admin/funnel",
  "/api/admin/espresso",
  "/api/admin/figures",
  "/api/admin/figures/presets",
  "/api/graph/person/:id",
  "/api/graph/node/:id",
  "/api/graph/path",
  "/api/graph/shared",
  "/api/graph/clusters",
  "/api/wb/progress",
  "/api/wb/search",
  "/api/wb/source",
  "/api/wb/intake",
  "/api/wb/intake/file",
  "/api/wb/rules",
  "/api/wb/people",
  "/api/wb/people/:person_id",
  "/api/wb/tests",
  "/api/wb/cases",
  "/api/wb/cases/:case_id",
  "/api/wb/requests",
  "/api/wb/report",
  "/api/wb/decisions",
]);

const readOnly = () => Response.json({ error: "This preview is read-only." }, { status: 403 });
function readRoutes(workbench: Record<string, RouteValue>) {
  const routes: Record<string, RouteValue> = { "/api/*": readOnly };
  for (const [path, route] of Object.entries(workbench)) {
    const read = typeof route === "function" ? route : route.GET;
    if (read && READS.has(path)) routes[path] = (req) => (req.method === "GET" ? read(req) : readOnly());
  }
  return routes;
}

function guestAccess() {
  const viewer: User = {
    user_id: "sample-viewer",
    email: "viewer@example.invalid",
    name: "Sample case viewer",
    role: "viewer",
    phone_hint: "",
    active: true,
    created_at: new Date().toISOString(),
    created_by: null,
    status: "active",
    organisation: "Testco Widgets, Inc.",
    consent_at: null,
    approved_by: null,
    approved_at: null,
  };
  const token = randomBytes(32).toString("hex");
  const name = "ac_preview_viewer";
  function requireUser(req: Request) {
    if (!(req.headers.get("Cookie") ?? "").split(";").some((c) => c.trim() === `${name}=${token}`))
      throw new AuthError(401, "Open /preview for a sample viewer session.");
    return viewer;
  }
  function cookie(req: Request, value: string, age: number) {
    const host = new URL(req.url).hostname;
    const local = ["127.0.0.1", "[::1]", "localhost"].includes(host) || host.endsWith(".localhost");
    return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${local ? "" : "; Secure"}`;
  }
  function enter(req: Request) {
    return new Response(null, {
      status: 303,
      headers: { Location: "/app/cases", "Set-Cookie": cookie(req, token, 3600) },
    });
  }
  const routes = {
    "/": { GET: enter },
    "/preview": { GET: enter },
    "/api/me": { GET: (req: Request) => Response.json({ user: requireUser(req) }) },
    "/api/auth/logout": {
      POST: (req: Request) => Response.json({ ok: true }, { headers: { "Set-Cookie": cookie(req, "", 0) } }),
    },
  };
  return { routes, requireUser };
}

export async function createPreview() {
  const root = mkdtempSync(join(tmpdir(), "audit-clue-preview-"));
  const cfg = loadConfig(undefined, { AUDIT_CLUE_BASE_URL: "http://127.0.0.1:1" }, root);
  const removeFiles = () => rmSync(root, { recursive: true, force: true });
  try {
    writeSampleCase(cfg.dataDir);
    const db = await openDb(cfg);
    try {
      await ingestLocalFiles(cfg, db);
      await ensureGraph(db, cfg.dataset);
      return {
        cfg,
        db,
        readRoutes,
        auth: guestAccess(),
        close() {
          db.close();
          removeFiles();
        },
      };
    } catch (err) {
      db.close();
      throw err;
    }
  } catch (err) {
    removeFiles();
    throw err;
  }
}

export type PreviewRuntime = Awaited<ReturnType<typeof createPreview>>;
