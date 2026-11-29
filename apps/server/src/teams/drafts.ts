/**
 * Accusation drafts as team data (`audit_clue_teams.team_drafts`): a laptop prepares them (`accuse:prepare`), the
 * production server reads them, runs the proof check and sends (pbc/ACCUSE.md). Each write is a new row with a higher
 * `version`; reads use FINAL, so the newest row per draft wins. A row holds the draft itself (IDs and text only, never
 * a document or a token), the latest proof verdict, and what happened to the accusation: open, sent (with the
 * server's accusation ID) or withdrawn. Requests and received documents stay in `audit_clue_requests` and the
 * production server's cache; only that status comes back here. SQL text is constant; values are bound or row data.
 */
import { z } from "zod";
import { AccusationDraft } from "@audit-clue/contracts";
import type { Cloud } from "../cloud.ts";
import { chTime, ensureSchema, TABLE, viaCloud } from "./schema.ts";

export const AccuseState = z.enum(["open", "sent", "withdrawn"]);
export type AccuseState = z.infer<typeof AccuseState>;

export type TeamDraft = {
  draft: AccusationDraft;
  verdict: "proven" | "strong" | "insufficient" | null;
  accuse_status: AccuseState;
  accusation_id: string | null;
  version: number;
  updated_by: string;
  env: string;
};

export const DRAFT_SQL = {
  list: `SELECT draft, verdict, accuse_status, accusation_id, version, updated_by, env FROM ${TABLE.drafts} FINAL
         WHERE team_id = {team_id:String} AND dataset = {dataset:String} ORDER BY draft_id`,
  one: `SELECT draft, verdict, accuse_status, accusation_id, version, updated_by, env FROM ${TABLE.drafts} FINAL
        WHERE team_id = {team_id:String} AND dataset = {dataset:String} AND draft_id = {draft_id:String} LIMIT 1`,
} as const;

const Row = z.object({
  draft: z.string(),
  verdict: z.string(),
  accuse_status: AccuseState,
  accusation_id: z.string(),
  version: z.coerce.number(),
  updated_by: z.string(),
  env: z.string(),
});
const Verdict = z.enum(["proven", "strong", "insufficient"]);
/** Reads follow writes (prepare, then the case card), so every read waits for them. */
const READ_SETTINGS = { select_sequential_consistency: 1 };

const toDraft = (r: z.infer<typeof Row>): TeamDraft => ({
  draft: AccusationDraft.parse(JSON.parse(r.draft)),
  verdict: Verdict.safeParse(r.verdict).data ?? null,
  accuse_status: r.accuse_status,
  accusation_id: r.accusation_id || null,
  version: r.version,
  updated_by: r.updated_by,
  env: r.env,
});

/** Strictly increasing per process, so two writes in the same millisecond still order. */
let lastVersion = 0;
const nextVersion = () => (lastVersion = Math.max(Date.now(), lastVersion + 1));

function row(teamId: string, d: Omit<TeamDraft, "version">) {
  return {
    team_id: teamId,
    dataset: d.draft.dataset,
    draft_id: d.draft.draft_id,
    version: nextVersion(),
    updated_at: chTime(new Date()),
    updated_by: d.updated_by,
    env: d.env,
    draft: JSON.stringify(AccusationDraft.parse(d.draft)),
    verdict: d.verdict ?? "",
    accuse_status: d.accuse_status,
    accusation_id: d.accusation_id ?? "",
  };
}

/**
 * Writes prepared drafts for the team. A draft already sent or withdrawn keeps that status and its accusation ID:
 * preparing again never reopens an accusation.
 */
export function pushTeamDrafts(
  cloud: Cloud,
  teamId: string,
  drafts: AccusationDraft[],
  who: { email: string; env: string },
): Promise<number> {
  return viaCloud("The team's drafts could not be written", async () => {
    await ensureSchema(cloud);
    const datasets = [...new Set(drafts.map((d) => d.dataset))];
    const existing = new Map(
      (await Promise.all(datasets.map((ds) => listRows(cloud, teamId, ds)))).flat().map((t) => [t.draft.draft_id, t]),
    );
    const rows = drafts.map((draft) => {
      const was = existing.get(draft.draft_id);
      return row(teamId, {
        draft,
        verdict: was?.verdict ?? null,
        accuse_status: was?.accuse_status ?? "open",
        accusation_id: was?.accusation_id ?? null,
        updated_by: who.email,
        env: who.env,
      });
    });
    await cloud.insert(TABLE.drafts, rows);
    return rows.length;
  });
}

async function listRows(cloud: Cloud, teamId: string, dataset: string): Promise<TeamDraft[]> {
  const rows = await cloud.query(Row, DRAFT_SQL.list, { team_id: teamId, dataset }, READ_SETTINGS);
  return rows.map(toDraft);
}

/** The team's drafts on this dataset, newest version of each. */
export function listTeamDrafts(cloud: Cloud, teamId: string, dataset: string): Promise<TeamDraft[]> {
  return viaCloud("The team's drafts could not be read", async () => {
    await ensureSchema(cloud);
    return listRows(cloud, teamId, dataset);
  });
}

/**
 * Writes back what production did with one draft: the documents its planned request brought (`draft`), the proof
 * verdict, or the accusation sent (with the server's ID) or withdrawn. Fields not given are copied from the newest row.
 */
export function recordTeamDraft(
  cloud: Cloud,
  teamId: string,
  dataset: string,
  draftId: string,
  change: {
    draft?: AccusationDraft;
    verdict?: TeamDraft["verdict"];
    accuse_status?: AccuseState;
    accusation_id?: string | null;
  },
  who: { email: string; env: string },
): Promise<TeamDraft | null> {
  return viaCloud("The team's draft could not be updated", async () => {
    await ensureSchema(cloud);
    const [current] = (
      await cloud.query(Row, DRAFT_SQL.one, { team_id: teamId, dataset, draft_id: draftId }, READ_SETTINGS)
    ).map(toDraft);
    if (!current) return null;
    const next = {
      draft: change.draft ?? current.draft,
      verdict: change.verdict === undefined ? current.verdict : change.verdict,
      accuse_status: change.accuse_status ?? current.accuse_status,
      accusation_id: change.accusation_id === undefined ? current.accusation_id : change.accusation_id,
      updated_by: who.email,
      env: who.env,
    };
    const written = row(teamId, next);
    await cloud.insert(TABLE.drafts, [written]);
    return { ...next, version: written.version };
  });
}
