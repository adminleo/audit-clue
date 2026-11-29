/** File-backed state per dataset (CONTRACTS.md "Storage layout"): leads, evidence, drafts, accusation log. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { AccusationDraft, EvidenceItem, Lead } from "@audit-clue/contracts";
import type { Config } from "./config.ts";
import { readReviews, reviewEvidence, reviewLead } from "./review/expense.ts";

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

  reviews() {
    return readReviews(this.cfg);
  }

  /** Sorted by suspicion_score, highest first. */
  leads() {
    return [...this.reviews().map(reviewLead), ...readJson(join(this.cfg.stateDir, "leads.json"), Lead)].sort(
      (a, b) => b.suspicion_score - a.suspicion_score,
    );
  }

  evidence() {
    return [
      ...this.reviews().flatMap(reviewEvidence),
      ...readJsonl(join(this.cfg.stateDir, "evidence.jsonl"), EvidenceItem),
    ];
  }

  drafts() {
    const stored = readJson(join(this.cfg.stateDir, "drafts.json"), AccusationDraft);
    const ids = new Set(stored.map((draft) => draft.draft_id));
    return [
      ...stored,
      ...this.reviews()
        .map((r) => r.draft)
        .filter((draft) => !ids.has(draft.draft_id)),
    ];
  }

  /** Writes the stored drafts (state/<dataset>/drafts.json) atomically: beside the file, then renamed. */
  saveDrafts(drafts: AccusationDraft[]) {
    mkdirSync(this.cfg.stateDir, { recursive: true });
    const path = join(this.cfg.stateDir, "drafts.json");
    writeFileSync(`${path}.tmp`, JSON.stringify(z.array(AccusationDraft).parse(drafts), null, 2) + "\n");
    renameSync(`${path}.tmp`, path);
  }

  /** Replaces one stored draft by its id. */
  updateDraft(draft: AccusationDraft) {
    const stored = readJson(join(this.cfg.stateDir, "drafts.json"), AccusationDraft);
    this.saveDrafts(stored.map((d) => (d.draft_id === draft.draft_id ? draft : d)));
  }

  accusationLog() {
    return readJsonl(join(this.cfg.logDir, "accusations.jsonl"), AccusationDraft);
  }
}
