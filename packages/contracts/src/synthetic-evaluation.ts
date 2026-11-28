import { z } from "zod";

export const SyntheticDataset = z.object({
  id: z.string(),
  company_name: z.string(),
  seed: z.int(),
  fiscal_year_end: z.string(),
  hardened: z.boolean(),
  /** A never-tuned holdout company: scored, never published for browsing. */
  holdout: z.boolean().default(false),
});
export type SyntheticDataset = z.infer<typeof SyntheticDataset>;

const SyntheticMetrics = z.object({
  planted: z.int().nonnegative(),
  detected: z.int().nonnegative(),
  detected_planted: z.int().nonnegative(),
  proven: z.int().nonnegative(),
  missed: z.int().nonnegative(),
  false_positives: z.int().nonnegative(),
  precision: z.number().min(0).max(1).nullable(),
  recall: z.number().min(0).max(1).nullable(),
  simulated_units: z.int().nonnegative(),
});

export const SyntheticEvaluationSummary = z.object({
  dataset: SyntheticDataset,
  evaluated_at: z.iso.datetime({ offset: true }),
  metrics: SyntheticMetrics,
});
export type SyntheticEvaluationSummary = z.infer<typeof SyntheticEvaluationSummary>;

export const SyntheticEvaluation = z.object({
  dataset: SyntheticDataset,
  /** Older reports predate recording when the investigator finished. */
  evaluated_at: SyntheticEvaluationSummary.shape.evaluated_at.optional(),
  investigator: z.string(),
  budget: z.int().nonnegative(),
  ledger_lines: z.int().nonnegative(),
  staff_count: z.int().nonnegative(),
  metrics: SyntheticMetrics,
  people: z.array(
    z.object({
      person_id: z.string(),
      name: z.string(),
      title: z.string(),
      planted: z.boolean(),
      /** Named in a free-data lead or a document-backed proposal. */
      detected: z.boolean(),
      /** A proof-gated proposal cited an entry planted for this person. */
      proven: z.boolean(),
      /** The proposal named an innocent or failed to cite a matching entry. */
      false_positive: z.boolean(),
      tags: z.array(z.string()),
      schemes: z.array(z.string()),
      findings: z.array(z.string()),
      cited_entries: z.array(z.string()),
      document_ids: z.array(z.string()),
    }),
  ),
});
export type SyntheticEvaluation = z.infer<typeof SyntheticEvaluation>;
