/**
 * Second opinion on a case: Gemini argues both sides (knowing involvement, doing their job) from an evidence
 * packet the server builds, every point cites a source from that packet, and code checks the citations.
 * Advisory only: it never changes a case's state, strength or conclusion.
 */
import { z } from "zod";
import { WbSourceRef } from "./workbench.ts";

export const OpinionVerdict = z.enum(["knowing", "doing_their_job", "undecided"]);
export const OpinionConfidence = z.enum(["low", "medium", "high"]);

export const OpinionPoint = z.object({ text: z.string(), sources: z.array(WbSourceRef).min(1) });

/** How the person compares with everyone else who has the same job title, per red flag. */
export const JobBaseline = z.object({
  test_id: z.string(),
  tag: z.string(),
  title: z.string(),
  /** People with this job title. */
  peers: z.int(),
  /** Of them, how many acted on an open hit of this red flag (the person included when they did). */
  peers_flagged: z.int(),
  role: z.enum(["actor", "keyed"]),
  source: WbSourceRef,
});

/** Fewer people than this with one job title cannot tell the job from the person. */
export const MIN_JOB_PEERS = 3;

/** How a baseline reads: most of a large enough job title doing it is the job; one person doing it is not. */
export function jobReading(b: Pick<JobBaseline, "peers" | "peers_flagged" | "role">): string {
  if (b.role === "keyed") return "only keyed or approved other people's entries";
  if (b.peers < MIN_JOB_PEERS) return "too few people with this title to tell the job from the person";
  if (b.peers_flagged <= 1) return "only this person: not how the job is done";
  if (b.peers_flagged * 2 >= b.peers) return "most of the job title: looks like the job";
  return "a minority of the job title";
}

export const WbSecondOpinion = z.object({
  case_id: z.string(),
  person_id: z.string(),
  model: z.string(),
  at: z.string(),
  verdict: OpinionVerdict,
  confidence: OpinionConfidence,
  /** One sentence: where the evidence leans and why. */
  summary: z.string(),
  knowing: z.array(OpinionPoint),
  doing_their_job: z.array(OpinionPoint),
  /** The point that tips it, or what is missing to tip it. */
  deciding: z.string(),
  /** The fact that would change the verdict. */
  would_change: z.string(),
  /** At most one request from the case's request plan that would settle it. */
  settle: z
    .object({
      suggestion_id: z.string(),
      label: z.string(),
      units: z.int(),
      why: z.string(),
    })
    .nullable(),
  baseline: z.array(JobBaseline),
  /** Points removed because none of their sources were in the evidence packet. */
  dropped: z.int(),
  /** Rules code applied on top of the model's answer ("Capped at medium: no document read yet"). */
  guards: z.array(z.string()),
  /** What the packet held. */
  packet: z.object({ entries: z.int(), documents: z.int(), sources: z.int() }),
  /** The packet changed since this opinion was written (new documents, decisions or a rescan). */
  stale: z.boolean().default(false),
});

export type OpinionVerdict = z.infer<typeof OpinionVerdict>;
export type OpinionConfidence = z.infer<typeof OpinionConfidence>;

/** GET /api/wb/cases/:case_id/second-opinion: the job baseline is code, so it shows before Gemini is asked. */
export const WbSecondOpinionState = z.object({
  enabled: z.boolean(),
  baseline: z.array(JobBaseline),
  opinion: WbSecondOpinion.nullable(),
});
export type WbSecondOpinionState = z.infer<typeof WbSecondOpinionState>;
export type OpinionPoint = z.infer<typeof OpinionPoint>;
export type JobBaseline = z.infer<typeof JobBaseline>;
export type WbSecondOpinion = z.infer<typeof WbSecondOpinion>;
