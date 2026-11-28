/** File-backed state per dataset (CONTRACTS.md "Storage layout"): leads, evidence, drafts, accusation log. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { AccusationDraft, EvidenceItem, Lead } from "@audit-clue/contracts";
import type { Config } from "./config.ts";

function readJson<T extends z.ZodType>(path: string, schema: T): z.infer<T>[] {
  if (!existsSync(path)) return [];
  return z.array(schema).parse(JSON.parse(readFileSync(path, "utf8")));
}

function readJsonl<T extends z.ZodType>(path: string, schema: T): z.infer<T>[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => schema.parse(JSON.parse(line)));
}

export class Store {
  constructor(private readonly cfg: Config) {}

  /** Sorted by suspicion_score, highest first. */
  leads() {
    return readJson(join(this.cfg.stateDir, "leads.json"), Lead).sort((a, b) => b.suspicion_score - a.suspicion_score);
  }

  evidence() {
    return readJsonl(join(this.cfg.stateDir, "evidence.jsonl"), EvidenceItem);
  }

  drafts() {
    return readJson(join(this.cfg.stateDir, "drafts.json"), AccusationDraft);
  }

  accusationLog() {
    return readJsonl(join(this.cfg.logDir, "accusations.jsonl"), AccusationDraft);
  }
}
