/**
 * Drafts without a laptop step: every person on the Analyst list (in its order) who has no draft yet gets one from
 * their strongest lead, with the same content `accuse:prepare` writes (prepare.ts). The planned entry prefers one
 * already requested, so documents already on the server are picked up at once (pickup.ts). Drafts are written as
 * plain facts first; when a model is set up, it words them in the background and only the reasoning changes. No
 * request, no units. Team drafts (teams/drafts.ts) keep precedence: a person, lead or draft ID they cover is skipped.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { AccusationDraft, Lead } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import type { LlmConfig } from "../llm/model.ts";
import type { PbcClient } from "../pbc/client.ts";
import type { Store } from "../store.ts";
import { draftEntries, draftIdFor, type PreparedCase, prepareDrafts } from "./prepare.ts";

export type Covered = { draftIds: ReadonlySet<string>; leadIds: ReadonlySet<string>; people: ReadonlySet<string> };

/**
 * The cases to prepare: per person in list order, their highest-scoring lead, unless a draft already covers the
 * person, the lead or its draft ID. The planned entry is the first of the lead's entries already requested, else the
 * lead's first candidate.
 */
export function autoCases(
  dataset: string,
  people: readonly string[],
  leads: readonly Lead[],
  requested: ReadonlySet<string>,
  covered: Covered,
): PreparedCase[] {
  const best = new Map<string, Lead>();
  for (const l of leads)
    if (l.person_id && (!best.has(l.person_id) || l.suspicion_score > best.get(l.person_id)!.suspicion_score))
      best.set(l.person_id, l);
  const out: PreparedCase[] = [];
  for (const person of new Set(people)) {
    const lead = best.get(person);
    if (!lead || covered.people.has(person) || covered.leadIds.has(lead.lead_id)) continue;
    if (covered.draftIds.has(draftIdFor(dataset, lead.lead_id))) continue;
    const first = plannedEntry(lead, requested);
    if (!first) continue;
    out.push({
      lead_id: lead.lead_id,
      pattern: lead.pattern_id,
      who: person,
      first,
      scheme: lead.signals[0]?.detector_id ?? "",
      summary: lead.signals
        .map((s) => s.summary)
        .join(" | ")
        .slice(0, 600),
    });
  }
  return out;
}

/** The records files of the dataset: the unpacked records folder, else the zip's index. */
export function recordPaths(dataDir: string): Set<string> {
  const dir = join(dataDir, "records");
  if (existsSync(dir))
    return new Set(
      readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((p) => statSync(join(dir, p)).isFile()),
    );
  const zip = join(dataDir, "raw", "records.zip");
  if (!existsSync(zip)) return new Set();
  return new Set(Bun.spawnSync(["unzip", "-Z1", zip]).stdout.toString().split("\n").filter(Boolean));
}

/** A lead's planned entry: the first of its entries already requested (documents on the server), else its first. */
export function plannedEntry(lead: Lead, requested: ReadonlySet<string>): string | undefined {
  const entries = draftEntries(
    { lead_id: lead.lead_id, pattern: lead.pattern_id, who: lead.person_id, first: "" },
    lead,
  );
  return entries.find((t) => requested.has(t)) ?? lead.candidate_tx[0]?.tx_id ?? entries[0];
}

type Ctx = { cfg: Config; db: Db; pbc: PbcClient; store: Store };
const running = new Map<string, Promise<AccusationDraft[]>>();
const wording = new Map<string, Promise<void>>();

/**
 * Writes drafts for the people on the list that have none yet (drafts.json) and returns them. One run per dataset
 * at a time: a second caller waits for the first. When `llm` is set up, the new drafts are worded in the background.
 */
export function ensureAutoDrafts(
  ctx: Ctx,
  people: readonly string[],
  existing: readonly Pick<AccusationDraft, "draft_id" | "lead_id" | "person_id">[],
  llm: LlmConfig | null,
): Promise<AccusationDraft[]> {
  const key = ctx.cfg.dataset;
  const before = running.get(key);
  if (before) return before.then(() => []);
  const run = (async () => {
    const requested = new Set([...ctx.pbc.requestedIds(), ...ctx.pbc.cachedIds()]);
    const covered: Covered = {
      draftIds: new Set(existing.map((d) => d.draft_id)),
      leadIds: new Set(existing.map((d) => d.lead_id)),
      people: new Set(existing.map((d) => d.person_id).filter(Boolean)),
    };
    const cases = autoCases(key, people, ctx.store.leads(), requested, covered);
    if (!cases.length) return [];
    const staff = new Map(
      (
        await ctx.db.rows<{ person_id: string; name: string; employee_no: string }>(
          "SELECT person_id, name, employee_no FROM persons",
        )
      ).map((p) => [p.person_id, p]),
    );
    const records = recordPaths(ctx.cfg.dataDir);
    const { drafts } = await prepareDrafts(ctx.cfg, cases, { llm: null, staff, records });
    const stored = ctx.store.drafts();
    const ids = new Set(stored.map((d) => d.draft_id));
    ctx.store.saveDrafts([...stored, ...drafts.filter((d) => !ids.has(d.draft_id))]);
    if (llm?.enabled && !wording.has(key)) {
      const job = wordInBackground(ctx, cases, { llm, staff, records })
        .catch((err: Error) => console.warn(`[drafts] wording failed: ${err.message}`))
        .finally(() => wording.delete(key));
      wording.set(key, job);
    }
    return drafts;
  })().finally(() => running.delete(key));
  running.set(key, run);
  return run;
}

/** Gemini words the new drafts; only the reasoning of a draft that is still an unsent draft changes. */
async function wordInBackground(
  ctx: Ctx,
  cases: PreparedCase[],
  opts: Parameters<typeof prepareDrafts>[2],
): Promise<void> {
  const { drafts: worded } = await prepareDrafts(ctx.cfg, cases, opts);
  for (const w of worded) {
    const now = ctx.store.drafts().find((d) => d.draft_id === w.draft_id);
    if (now && now.status === "draft" && now.reasoning !== w.reasoning)
      ctx.store.updateDraft({ ...now, reasoning: w.reasoning });
  }
}

/** For tests: waits for a background wording run of this dataset, if one is going. */
export const wordingDone = (dataset: string) => wording.get(dataset) ?? Promise.resolve();
