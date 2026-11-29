/**
 * Admin → Evaluation: the app's Detected page scored against the challenge server's own results
 * (`GET /api/{dataset}/team`: the culprits we have found, how many we missed, every accusation and whether it was
 * right). The server is the ground truth; nothing here is guessed.
 */
import { z } from "zod";
import { Rehearsal, SyntheticEvaluationSummary } from "./synthetic-evaluation.ts";
import { WbCaseState, WbStrength } from "./workbench.ts";

/**
 * Where the app leaves a culprit:
 * - `detected`: on the Detected page (`rank` is the position);
 * - `single_flag`: a case, but one warning sign only, so not on the Detected page;
 * - `cleared`: a case the auditor cleared or concluded as no fraud;
 * - `scheme_found`: no case yet, but their scheme's supplier or payee is on the request plan, waiting for the
 *   document that names who acted;
 * - `keyed_only`: on open red flags only as the person who keyed the entry, never a case;
 * - `dismissed`: flagged only by tests the auditor dismissed;
 * - `explained`: flagged, but every hit was explained away by a record;
 * - `not_flagged`: no test touches them;
 * - `unknown`: the name is not in the staff records.
 */
export const EvalStatus = z.enum([
  "detected",
  "single_flag",
  "cleared",
  "scheme_found",
  "keyed_only",
  "dismissed",
  "explained",
  "not_flagged",
  "unknown",
]);

export const EvalAccusation = z.object({
  name: z.string(),
  person_id: z.string().nullable(),
  /** null while the server has not scored it. */
  correct: z.boolean().nullable(),
  entries_cited: z.int(),
  entries_matched: z.int(),
  at: z.string().nullable(),
});

export const EvalCulprit = z.object({
  name: z.string(),
  title: z.string().nullable(),
  /** The server's one-line account of what they did. */
  what: z.string().nullable(),
  person_id: z.string().nullable(),
  status: EvalStatus,
  /** 1-based position on the Detected page; null when not on it. */
  rank: z.int().nullable(),
  case_id: z.string().nullable(),
  strength: WbStrength.nullable(),
  state: WbCaseState.nullable(),
  /** Open red flags on them, by criterion tag (packages/contracts/src/criteria.ts). */
  flags: z.array(z.string()),
  /** Tests that hit them but were explained away, with the record that explained it. */
  explained: z.array(z.object({ test: z.string(), reason: z.string() })),
  accusation: EvalAccusation.nullable(),
});

/** One row of the Detected page, in its order. */
export const EvalDetectedRow = z.object({
  rank: z.int(),
  case_id: z.string(),
  person_id: z.string(),
  name: z.string(),
  reason: z.string(),
  flags: z.array(z.string()),
  culprit: z.boolean(),
});

/** A scheme found on a supplier, payee or employee record that no received document has tied to a person yet. */
export const EvalScheme = z.object({
  label: z.string(),
  kind: z.string(),
  /** Criterion tag of the red flag that found it. */
  tag: z.string(),
  suspicion_score: z.number(),
});

/** The figures one evaluation run is judged by (stored per run once runs are kept). */
export const EvalScore = z.object({
  /** Named culprits plus the ones the server counts as missed. */
  culprits: z.int(),
  /** Culprits on the Detected page. */
  detected_culprits: z.int(),
  /** People on the Detected page. */
  detected: z.int(),
  /** detected_culprits ÷ detected; null with an empty page. */
  precision: z.number().nullable(),
  /** detected_culprits ÷ culprits; null with no culprits. */
  recall: z.number().nullable(),
  /** Culprits among the first `culprits` rows of the Detected page. */
  top_hits: z.int(),
  accusations_correct: z.int(),
  accusations_wrong: z.int(),
  units: z.int(),
});

/** Live metrics of the current code on locally held data + cached documents (0 API calls). */
export const EvalLive = z.object({
  /** Culprits currently proven by the proof gate from held documents. */
  proven_right: z.int(),
  /** Non-culprits wrongly marked proven by the proof gate (target: 0). */
  proven_wrong: z.int(),
  /** Total cases currently marked proven by the proof gate. */
  proven_total: z.int(),
  /** Total units used when replaying the current deterministic planner over locally cached entries. */
  planner_units: z.int(),
  /** Fewest planner units needed to reach peak culprits found in the local replay. */
  planner_units_to_find: z.int(),
  /** Known culprits reached (proven or document-attributed) during the live local replay. */
  planner_found: z.int(),
  /** Non-culprits wrongly marked proven during the live local replay (target: 0). */
  planner_wrong: z.int(),
  /** Cached entries available to the local replay. */
  cached_entries: z.int(),
});

/** Where the current code puts one culprit from free data alone. */
export const EvalFreeRank = z.object({
  name: z.string(),
  person_id: z.string().nullable(),
  /** Place by warning signs; a tie takes the last of its shared places. null without an independent warning sign. */
  rank: z.int().nullable(),
  /** Independent warning signs: counted criteria only. */
  signs: z.int(),
  /** Whether free data alone puts this person on the Analyst page (specific fraud pattern or 2+ warning signs). */
  listed: z.boolean().optional(),
  /** Every open criterion on them by tag, context included. */
  flags: z.array(z.string()),
  /**
   * The supplier, payee or employee record a free-data scheme lead found, where the server's account of what they
   * did names it: the scheme is found, and who acted needs a document.
   */
  scheme: z.string().nullable(),
});

/**
 * The current code on free data alone, the same on every machine: no received document and no auditor decision
 * (dismissed tests count as open). Listed = a specific fraud pattern or two or more independent warning signs, the
 * Analyst page's rule before any document or decision.
 */
export const EvalFreeData = z.object({
  /** People with at least one independent warning sign. */
  flagged: z.int(),
  flagged_culprits: z.int(),
  listed: z.int(),
  listed_culprits: z.int(),
  /** Culprits placed within the first `culprits.length` places. */
  top_hits: z.int(),
  culprits: z.array(EvalFreeRank),
});

export const Evaluation = z.object({
  /** Latest completed synthetic runs on this server. Older reports did not include this field. */
  synthetic: z.array(SyntheticEvaluationSummary).optional(),
  /** Latest Final rehearsal (state/eval/rehearsal.json); null before the first run. */
  rehearsal: Rehearsal.nullable().optional(),
  dataset: z.string(),
  team: z.string().nullable(),
  /** The server has released results for this dataset. */
  released: z.boolean(),
  fetched_at: z.iso.datetime({ offset: true }),
  score: EvalScore,
  /** The current code on free data alone; null in runs recorded before it existed. */
  free_data: EvalFreeData.nullable().default(null),
  /** Live current-code proof-gate and planner-replay metrics (separate from frozen server history). */
  live: EvalLive.nullable().default(null),
  culprits: z.array(EvalCulprit),
  /** Culprits the server counts as missed; it does not name them. */
  missed: z.int(),
  detected: z.array(EvalDetectedRow),
  /** Cases not on the Detected page: one warning sign only, or cleared by the auditor. */
  other_cases: z.int(),
  /** Schemes waiting for the document that names who acted (scheme-first leads without a person). */
  schemes: z.array(EvalScheme),
  accusations: z.array(EvalAccusation),
  units: z.object({ metered: z.int(), transaction: z.int(), question_documents: z.int() }),
  /** Shared ClickHouse Cloud service (CLICKHOUSE_URL): null when not configured. */
  cloud: z.object({ host: z.string(), ok: z.boolean(), error: z.string().nullable() }).nullable(),
  /** This evaluation as a row in the shared run history (audit_clue.eval_runs); null without ClickHouse Cloud. */
  run: z
    .object({
      run_id: z.string(),
      at: z.iso.datetime({ offset: true }),
      commit: z.string(),
      recorded: z.boolean(),
      error: z.string().nullable(),
    })
    .nullable(),
});

export type EvalStatus = z.infer<typeof EvalStatus>;
export type EvalAccusation = z.infer<typeof EvalAccusation>;
export type EvalCulprit = z.infer<typeof EvalCulprit>;
export type EvalScheme = z.infer<typeof EvalScheme>;
export type EvalDetectedRow = z.infer<typeof EvalDetectedRow>;
export type EvalScore = z.infer<typeof EvalScore>;
export type EvalLive = z.infer<typeof EvalLive>;
export type EvalFreeRank = z.infer<typeof EvalFreeRank>;
export type EvalFreeData = z.infer<typeof EvalFreeData>;
export type Evaluation = z.infer<typeof Evaluation>;
