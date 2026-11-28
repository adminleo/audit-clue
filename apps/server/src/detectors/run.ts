import { existsSync, linkSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { runDetectors } from "./v0.ts";
import { inside } from "../safe-path.ts";

/** Publish only complete lead files. Startup preserves any existing review state; the CLI can explicitly refresh. */
export async function ensureDetectorLeads(cfg: Config, db: Db, refresh = false) {
  // Fixed file names inside the dataset's state folder only (path guard, #24).
  const path = inside(cfg.stateDir, "leads.json");
  if (!refresh && existsSync(path)) return;
  const leads = await runDetectors(cfg.dataset, db, join(cfg.dataDir, "records"));
  mkdirSync(cfg.stateDir, { recursive: true });
  const temp = inside(cfg.stateDir, `leads.json.${randomUUID()}`);
  try {
    writeFileSync(temp, JSON.stringify(leads, null, 2) + "\n");
    if (refresh) renameSync(temp, path);
    else linkSync(temp, path);
  } catch (error) {
    if (refresh || (error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    rmSync(temp, { force: true });
  }
  return leads;
}
