import { expect, test } from "bun:test";
import { type EvidenceItem, Lead } from "@audit-clue/contracts";
import { nextRequest, rankRequests, settledTargetsFromStore } from "./index.ts";

const shared = "GJ-2025-0000001";
const separate = "GJ-2025-0000002";
const third = "GJ-2025-0000003";
const fourth = "GJ-2025-0000004";

function lead(
  id: string,
  txs: string[],
  score: number,
  question: string,
  opts: { detector?: string; personId?: string; namesActor?: boolean } = {},
) {
  return Lead.parse({
    lead_id: id,
    person_id: opts.personId ?? id,
    dataset: "practice",
    pattern_id: "P3",
    hypothesis: question,
    signals: opts.detector
      ? [
          {
            detector_id: opts.detector,
            pattern_id: "P3",
            summary: question,
            tx_ids: txs,
            zip_paths: [],
            weight: score,
            base_rate: 0.05,
          },
        ]
      : [],
    suspicion_score: score,
    candidate_tx: txs.map((tx_id, i) => ({
      tx_id,
      expected_value: 0.8,
      reason: question,
      names_actor: i === 0 && Boolean(opts.namesActor),
    })),
  });
}

function pbcEvidence(id: string, personId: string, documentId: string, stance: "supports" | "refutes"): EvidenceItem {
  return {
    evidence_id: id,
    dataset: "practice",
    lead_id: null,
    person_id: personId,
    source: "pbc",
    document_id: documentId,
    zip_path: null,
    tx_id: shared,
    field: "claim_form.line",
    extracted_value: "100",
    compared_to: null,
    stance,
    quote: "Total 100",
    extractor: "rule",
    confidence: 1,
    page: 1,
  };
}

test("selects one entry for two related questions and skips it after receipt", () => {
  const leads = [
    lead("a", [shared], 0.6, "Does the receipt match the claim?"),
    lead("b", [shared], 0.5, "Who requested the payment?"),
    lead("c", [separate], 0.9, "Was this payment reversed?"),
  ];
  const next = nextRequest(leads, () => false);
  expect(next?.tx_ids).toEqual([shared]);
  expect(next?.units).toBe(1);
  expect(next?.reason).toContain("Who requested");
  expect(nextRequest(leads, (id) => id === shared)?.tx_ids).toEqual([separate]);
  expect(nextRequest(leads, () => true)).toBeNull();
});

test("interleaves unprobed detector families and probes each lead once before taking second candidates", () => {
  const leads = [
    lead("exp-1", [shared, separate], 0.95, "Check expense receipts", { detector: "expense_near_limit" }),
    lead("exp-2", [third], 0.85, "Check second claimant receipts", { detector: "expense_near_limit" }),
    lead("split-1", [fourth], 0.7, "Check split purchase orders", { detector: "split_po" }),
  ];
  // First request takes the top lead's first candidate.
  expect(nextRequest(leads, () => false)?.tx_ids).toEqual([shared]);
  // After probing expense_near_limit once, unprobed family split_po comes before another expense_near_limit lead or exp-1's 2nd tx.
  expect(nextRequest(leads, (id) => id === shared)?.tx_ids).toEqual([fourth]);
  // Once both families have been probed once, exp-2's first probe comes before exp-1's second candidate.
  expect(nextRequest(leads, (id) => id === shared || id === fourth)?.tx_ids).toEqual([third]);
  // Finally exp-1's second candidate remains.
  expect(rankRequests(leads, (id) => id === shared || id === fourth || id === third).map((r) => r.tx_ids[0])).toEqual([
    separate,
  ]);
});

test("skips proven people and refuted probes unless another unsettled lead shares the entry", () => {
  const proven = lead("l-proven", [shared, separate], 0.9, "Check proven person", {
    detector: "expense_near_limit",
    personId: "p-00001",
  });
  const refuted = lead("l-refuted", [third, fourth], 0.8, "Check refuted person", {
    detector: "self_approval",
    personId: "p-00002",
  });
  const evidence = [
    pbcEvidence("E-1", "p-00001", "D-1", "supports"),
    pbcEvidence("E-2", "p-00001", "D-2", "supports"),
    pbcEvidence("E-3", "p-00002", "D-3", "refutes"),
  ];
  const cached = [
    { _requested_ids: [shared], documents: [{ document_id: "D-1" }, { document_id: "D-2" }] },
    { _requested_ids: [third], documents: [{ document_id: "D-3" }] },
  ];
  const settled = settledTargetsFromStore([proven, refuted], evidence, cached);
  expect(settled.has("p-00001")).toBe(true);
  expect(settled.has("p-00002")).toBe(true);
  expect(nextRequest([proven, refuted], (id) => id === shared || id === third, { settledTargets: settled })).toBeNull();

  // If an unsettled person shares `separate`, it is still requested.
  const openOther = lead("l-open", [separate], 0.5, "Check co-actor", {
    detector: "split_po",
    personId: "p-00003",
  });
  expect(
    nextRequest([proven, refuted, openOther], (id) => id === shared || id === third, { settledTargets: settled })
      ?.tx_ids,
  ).toEqual([separate]);
});
