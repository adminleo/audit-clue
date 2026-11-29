/** Runtime config from the environment (root .env). The dataset name is never hard-coded elsewhere. */
import { join, resolve } from "node:path";
import { Dataset } from "@audit-clue/contracts";

export const ROOT = resolve(import.meta.dir, "../../..");

/** Where data/, cache/, state/ and logs/ live: the repo root, or AUDIT_CLUE_HOME (the desktop app's own folder). */
export function homeDir(env: Record<string, string | undefined> = Bun.env): string {
  return env.AUDIT_CLUE_HOME ? resolve(env.AUDIT_CLUE_HOME) : ROOT;
}

/** `local` = development on a laptop (mock 2FA allowed, no HSTS); `production` = the EC2 server. */
export const ENVS = ["local", "production"] as const;
export type AppEnv = (typeof ENVS)[number];

export type Config = {
  /** AUDIT_CLUE_ENV: which environment this process runs in. */
  env: AppEnv;
  dataset: Dataset;
  /** A `local-<name>` dataset: files come from `data/<dataset>/`, nothing is sent to the Audit Clue API. */
  local: boolean;
  baseUrl: string;
  token: string | null;
  dryRun: boolean;
  /** AUDIT_CLUE_ACCUSE=on: this process may send accusations (production only, see pbc/accuse.ts). Default off. */
  accuse: boolean;
  budget: number;
  dataDir: string;
  cacheDir: string;
  stateDir: string;
  logDir: string;
  espresso: { apiKey: string | null; baseUrl: string; keyExpires: string | null };
  /** Shared ClickHouse Cloud service for team data (evaluation runs); null without CLICKHOUSE_URL. */
  clickhouse: { url: string; user: string; password: string; prefix?: string } | null;
};

/** Reads AUDIT_CLUE_ENV strictly: a typo must not silently run production as development. */
export function appEnv(env: Record<string, string | undefined> = Bun.env): AppEnv {
  const v = env.AUDIT_CLUE_ENV ?? "local";
  if (!(ENVS as readonly string[]).includes(v))
    throw new Error(`AUDIT_CLUE_ENV must be one of ${ENVS.join(", ")}, not "${v}"`);
  return v as AppEnv;
}

/** The ClickHouse Cloud database for a dataset: production and development never share one. */
export function cloudDatabase(cfg: Config, dataset: string = cfg.dataset): string {
  if (!cfg.clickhouse) throw new Error("CLICKHOUSE_URL is not set");
  const prefix = cfg.clickhouse.prefix ?? (cfg.env === "production" ? "audit_clue" : "audit_clue_dev");
  return `${prefix}_${dataset.replaceAll("-", "_")}`;
}

export function loadConfig(
  dataset?: string,
  env: Record<string, string | undefined> = Bun.env,
  root = homeDir(env),
): Config {
  const ds = Dataset.parse(dataset ?? env.AUDIT_CLUE_DATASET ?? "practice");
  const appenv = appEnv(env);
  return {
    env: appenv,
    dataset: ds,
    local: ds.startsWith("local-"),
    baseUrl: (env.AUDIT_CLUE_BASE_URL ?? "https://audit-clue.exe.xyz").replace(/\/+$/, ""),
    token: env.AUDIT_CLUE_TOKEN || null,
    dryRun: env.AUDIT_CLUE_DRY_RUN !== "0",
    accuse: env.AUDIT_CLUE_ACCUSE === "on",
    // Env names cannot hold a dash: local-acme reads AUDIT_CLUE_BUDGET_LOCAL_ACME. Local files cost nothing real.
    budget: Number(
      env[`AUDIT_CLUE_BUDGET_${ds.toUpperCase().replaceAll("-", "_")}`] ?? (ds.startsWith("local-") ? 1000 : 0),
    ),
    dataDir: join(root, "data", ds),
    cacheDir: join(root, "cache", ds),
    stateDir: join(root, "state", ds),
    logDir: join(root, "logs", ds),
    espresso: {
      apiKey: env.ESPRESSO_API_KEY || null,
      baseUrl: (env.ESPRESSO_BASE_URL ?? "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1").replace(/\/+$/, ""),
      keyExpires: env.ESPRESSO_KEY_EXPIRES || null,
    },
    clickhouse: env.CLICKHOUSE_URL
      ? {
          url: env.CLICKHOUSE_URL.replace(/\/+$/, ""),
          user: env.CLICKHOUSE_USER || "default",
          password: env.CLICKHOUSE_PASSWORD ?? "",
          // Production keeps the plain names (audit_clue_final, …); a laptop writes to audit_clue_dev_*.
          prefix: env.CLICKHOUSE_DATABASE_PREFIX || (appenv === "production" ? "audit_clue" : "audit_clue_dev"),
        }
      : null,
  };
}
