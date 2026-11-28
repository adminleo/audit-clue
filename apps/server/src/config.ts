/** Runtime config from the environment (root .env). The dataset name is never hard-coded elsewhere. */
import { join, resolve } from "node:path";
import { Dataset } from "@audit-clue/contracts";

export const ROOT = resolve(import.meta.dir, "../../..");

export type Config = {
  dataset: Dataset;
  baseUrl: string;
  token: string | null;
  dryRun: boolean;
  budget: number;
  dataDir: string;
  cacheDir: string;
  stateDir: string;
  logDir: string;
  espresso: { apiKey: string | null; baseUrl: string; keyExpires: string | null };
};

export function loadConfig(dataset?: string, env: Record<string, string | undefined> = Bun.env, root = ROOT): Config {
  const ds = Dataset.parse(dataset ?? env.AUDIT_CLUE_DATASET ?? "practice");
  return {
    dataset: ds,
    baseUrl: (env.AUDIT_CLUE_BASE_URL ?? "https://audit-clue.exe.xyz").replace(/\/+$/, ""),
    token: env.AUDIT_CLUE_TOKEN || null,
    dryRun: env.AUDIT_CLUE_DRY_RUN !== "0",
    budget: Number(env[`AUDIT_CLUE_BUDGET_${ds.toUpperCase()}`] ?? 0),
    dataDir: join(root, "data", ds),
    cacheDir: join(root, "cache", ds),
    stateDir: join(root, "state", ds),
    logDir: join(root, "logs", ds),
    espresso: {
      apiKey: env.ESPRESSO_API_KEY || null,
      baseUrl: (env.ESPRESSO_BASE_URL ?? "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1").replace(/\/+$/, ""),
      keyExpires: env.ESPRESSO_KEY_EXPIRES || null,
    },
  };
}
