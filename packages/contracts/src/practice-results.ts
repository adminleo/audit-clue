import { z } from "zod";

/** The released Practice result, independent of the workbench's current investigation. */
export const PracticeResultsResponse = z
  .object({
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
