import { expect, test } from "bun:test";
import { Lead } from "@audit-clue/contracts";
import { nextRequest } from "./index.ts";

const shared = "GJ-2025-0000001";
const separate = "GJ-2025-0000002";
function lead(id: string, tx: string, score: number, question: string) {
  return Lead.parse({
    lead_id: id,
    person_id: id,
    dataset: "practice",
    pattern_id: "P3",
    hypothesis: question,
    suspicion_score: score,
    candidate_tx: [{ tx_id: tx, expected_value: 0.8, reason: question }],
  });
}

test("selects one entry for two related questions and skips it after receipt", () => {
  const leads = [
    lead("a", shared, 0.6, "Does the receipt match the claim?"),
    lead("b", shared, 0.5, "Who requested the payment?"),
    lead("c", separate, 0.9, "Was this payment reversed?"),
  ];
  const next = nextRequest(leads, () => false);
  expect(next?.tx_ids).toEqual([shared]);
  expect(next?.units).toBe(1);
  expect(next?.reason).toContain("Who requested");
  expect(nextRequest(leads, (id) => id === shared)?.tx_ids).toEqual([separate]);
  expect(nextRequest(leads, () => true)).toBeNull();
});
