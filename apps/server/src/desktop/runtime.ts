/**
 * Desktop mode (BYOK app, desktop/): one local auditor, no Vonage, no passkeys. Only `desktop/main.ts` builds these
 * options; the server image starts `index.ts`, which never does, so no environment variable can switch it on there.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Dataset } from "@audit-clue/contracts";
import { COOKIE } from "../auth/routes.ts";
import { SESSION_TTL_MS, type AuthStore } from "../auth/store.ts";
import { cloudDatabase, loadConfig } from "../config.ts";
import { loadLlmConfig } from "../llm/model.ts";
import { writeSampleCase } from "../preview/sample.ts";
import { teamDatasetId } from "../teams/open.ts";

export type DesktopOptions = { token: string; home: string };

export const DESKTOP_USER_ID = "desktop-local";
export const SAMPLE_DATASET = "local-sample";
const DESKTOP_COOKIE = "ac_desktop";

/** Validates the launcher's environment; throws instead of starting a half-configured local server. */
export function desktopOptions(env: Record<string, string | undefined>): DesktopOptions {
  if (env.AUDIT_CLUE_DESKTOP !== "1") throw new Error("desktop mode needs AUDIT_CLUE_DESKTOP=1");
  if ((env.AUDIT_CLUE_ENV ?? "local") !== "local") throw new Error("desktop mode runs only with AUDIT_CLUE_ENV=local");
  if (env.NODE_ENV === "production") throw new Error("desktop mode never runs in the server image");
  const token = env.AUDIT_CLUE_DESKTOP_TOKEN ?? "";
  if (token.length < 32) throw new Error("desktop mode needs AUDIT_CLUE_DESKTOP_TOKEN (32+ characters)");
  const home = env.AUDIT_CLUE_HOME ?? "";
  if (!isAbsolute(home)) throw new Error("desktop mode needs an absolute AUDIT_CLUE_HOME");
  return { token, home };
}

const digest = (s: string) => createHash("sha256").update(s).digest();
const sameToken = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

function cookieValue(req: Request, name: string): string | null {
  const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m?.[1] ?? null;
}

/** The single local admin; created on first launch. Phone is a placeholder: step-up runs on the local mock. */
export function ensureDesktopUser(store: AuthStore): string {
  if (!store.user(DESKTOP_USER_ID))
    store.insertUser({
      userId: DESKTOP_USER_ID,
      email: "auditor@desktop.local",
      name: "Local auditor",
      role: "admin",
      phone: "+10000000000",
      pwHash: "",
      status: "active",
      createdBy: "desktop",
    });
  return DESKTOP_USER_ID;
}

/** First launch: open the invented sample company (the preview's Testco Widgets) so the app shows a case at once. */
export function ensureSample(home: string, dataset: string | undefined) {
  const dir = join(home, "data", SAMPLE_DATASET);
  if (dataset === SAMPLE_DATASET && !existsSync(dir)) writeSampleCase(dir);
}

/**
 * Datasets with files under `<home>/data`: Practice/Final downloads dropped in and `local-<name>` companies. Copies of
 * team datasets (`local-team-*`, teams/open.ts) are left out: they open only through the team check.
 */
export function localDatasets(home: string): string[] {
  const dir = join(home, "data");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && Dataset.safeParse(d.name).success && teamDatasetId(d.name) === null)
    .filter((d) => existsSync(join(dir, d.name, "raw")) || existsSync(join(dir, d.name, "records")))
    .map((d) => d.name)
    .sort();
}

export function desktopRoutes(opts: DesktopOptions, store: AuthStore, env: Record<string, string | undefined>) {
  const session = () => {
    const token = store.createSession(ensureDesktopUser(store), { userAgent: "Audit Clue desktop" });
    return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_MS / 1000}`;
  };
  // Lives as long as the app window: lets an expired session renew without a login screen.
  const launch = `${DESKTOP_COOKIE}=${opts.token}; Path=/; HttpOnly; SameSite=Strict`;

  /** No login needed: the launcher opens /desktop/enter with its per-launch token. */
  const open = {
    "/desktop/enter": {
      GET: (req: Request) => {
        const url = new URL(req.url);
        const given = url.searchParams.get("token") ?? cookieValue(req, DESKTOP_COOKIE) ?? "";
        if (!sameToken(given, opts.token))
          return new Response("Open Audit Clue from the desktop app.", { status: 403 });
        const next = url.searchParams.get("next") ?? "";
        const headers = new Headers({ Location: next.startsWith("/app") ? next : "/app/cases" });
        headers.append("Set-Cookie", launch);
        headers.append("Set-Cookie", session());
        return new Response(null, { status: 303, headers });
      },
    },
    "/api/desktop/session": {
      POST: (req: Request) => {
        if (!sameToken(cookieValue(req, DESKTOP_COOKIE) ?? "", opts.token))
          return Response.json({ error: "not the desktop app" }, { status: 401 });
        return Response.json({ ok: true }, { headers: { "Set-Cookie": session() } });
      },
    },
  };

  /** Behind the normal session guard. Key status is a yes/no; key values never leave the launcher. */
  const guarded = {
    "/api/desktop/status": {
      GET: () => {
        const cfg = loadConfig(undefined, env, opts.home);
        const llm = loadLlmConfig(env);
        return Response.json({
          desktop: true,
          home: opts.home,
          dataset: cfg.dataset,
          datasets: localDatasets(opts.home),
          gemini_key: Boolean(env.GEMINI_API_KEY),
          // Which model explains (never decides): Gemini, or an open-weights model behind an OpenAI-compatible URL.
          llm: {
            provider: llm.provider,
            enabled: llm.enabled,
            model: llm.modelReason,
            base_url: llm.provider === "openai-compatible" ? llm.baseUrl : null,
            key: Boolean(env.LLM_API_KEY),
          },
          challenge_token: Boolean(cfg.token),
          // Host only; user and password stay with the shell.
          clickhouse: cfg.clickhouse ? { host: new URL(cfg.clickhouse.url).host, database: cloudDatabase(cfg) } : null,
          dry_run: cfg.dryRun,
          budget: cfg.budget,
        });
      },
    },
  };

  return { open, guarded };
}
