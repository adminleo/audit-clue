import { z } from "zod";
import { EvalLive } from "./evaluation.ts";

/** The released Practice result, independent of the workbench's current investigation. */
export const PracticeResultsResponse = z
  .object({
    /** Current local proof against the verified people in this snapshot. Older responses can omit it. */
    proof: EvalLive.pick({ proven_right: true, proven_wrong: true, proven_total: true })
      .extend({ evaluated_at: z.iso.datetime() })
      .optional(),
    people: z.array(
      z.object({
        person_id: z.string(),
        name: z.string(),
        title: z.string(),
        explanation_tags: z.array(z.string()),
        entries: z.array(z.object({ tx_id: z.string(), source: z.string() })),
        submitted_reasoning: z.array(z.string()),
      }),
    ),
  })
  .nullable();
export type PracticeResultsResponse = z.infer<typeof PracticeResultsResponse>;
