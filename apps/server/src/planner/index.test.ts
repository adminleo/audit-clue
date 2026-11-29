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
  // Proven person settles the entire person_id; refuted lead settles ONLY that specific lead_id!
  expect(settled.has("p-00001")).toBe(true);
  expect(settled.has("p-00002")).toBe(false);
  expect(settled.has("l-refuted")).toBe(true);
  expect(nextRequest([proven, refuted], (id) => id === shared || id === third, { settledTargets: settled })).toBeNull();

  // Refuting Lead A for p-00002 MUST NOT suppress a separate unrelated Lead B for the same person!
  const unrelatedForP2 = lead("l-other-p2", ["GJ-2025-0000009"], 0.75, "Check deferred revenue release", {
    detector: "deferred_revenue_release",
    personId: "p-00002",
  });
  const settledWithSecond = settledTargetsFromStore([proven, refuted, unrelatedForP2], evidence, cached);
  expect(settledWithSecond.has("l-refuted")).toBe(true);
  expect(settledWithSecond.has("l-other-p2")).toBe(false);
  expect(
    nextRequest([proven, refuted, unrelatedForP2], (id) => id === shared || id === third, {
      settledTargets: settledWithSecond,
    })?.tx_ids,
  ).toEqual(["GJ-2025-0000009"]);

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

test("empty unavailable[] bundle never settles a target; pair-required leads wait for two parsed bundles", () => {
  const unavailLead = lead("l-unavail", [shared, separate, third], 0.9, "Check supplier master", {
    detector: "goods_3way_bypass_fast_pay",
    personId: "p-00011",
  });
  const dupExpLead = lead("l-dupexp", [fourth, "GJ-2025-0000005"], 0.85, "Check duplicate expense claims", {
    detector: "duplicate_expense_claim",
    personId: "p-00012",
  });

  // First probe returns 0 documents (unavailable[]): MUST NOT mark target settled, falls through to candidate #2.
  const settledAfterEmpty1 = settledTargetsFromStore([unavailLead], [], [{ _requested_ids: [shared], documents: [] }]);
  expect(settledAfterEmpty1.has("p-00011")).toBe(false);
  expect(settledAfterEmpty1.has("l-unavail")).toBe(false);
  expect(nextRequest([unavailLead], (id) => id === shared, { settledTargets: settledAfterEmpty1 })?.tx_ids).toEqual([
    separate,
  ]);

  // Even when BOTH candidate #1 and #2 return 0 documents (unavailable[]), target stays open and probes candidate #3!
  const settledAfterEmpty2 = settledTargetsFromStore(
    [unavailLead],
    [],
    [
      { _requested_ids: [shared], documents: [] },
      { _requested_ids: [separate], documents: [] },
    ],
  );
  expect(settledAfterEmpty2.has("p-00011")).toBe(false);
  expect(settledAfterEmpty2.has("l-unavail")).toBe(false);
  expect(
    nextRequest([unavailLead], (id) => id === shared || id === separate, { settledTargets: settledAfterEmpty2 })
      ?.tx_ids,
  ).toEqual([third]);

  // A pair-required lead (duplicate_expense_claim) MUST NOT settle after only 1 clean claim bundle;
  // it requires both legs (>= 2 parsed bundles) before a refutation settles the lead.
  const oneCleanEv = [pbcEvidence("E-DUP-1", "p-00012", "D-CLM-1", "refutes")];
  const settledOneLeg = settledTargetsFromStore([dupExpLead], oneCleanEv, [
    { _requested_ids: [fourth], documents: [{ document_id: "D-CLM-1" }] },
  ]);
  expect(settledOneLeg.has("l-dupexp")).toBe(false);
  expect(nextRequest([dupExpLead], (id) => id === fourth, { settledTargets: settledOneLeg })?.tx_ids).toEqual([
    "GJ-2025-0000005",
  ]);

  // Once BOTH claims are parsed and clean (refutes, zero supports), the pair-required lead cleanly settles by lead_id.
  const twoCleanEv = [
    pbcEvidence("E-DUP-1", "p-00012", "D-CLM-1", "refutes"),
    pbcEvidence("E-DUP-2", "p-00012", "D-CLM-2", "refutes"),
  ];
  const settledTwoLegs = settledTargetsFromStore([dupExpLead], twoCleanEv, [
    { _requested_ids: [fourth], documents: [{ document_id: "D-CLM-1" }] },
    { _requested_ids: ["GJ-2025-0000005"], documents: [{ document_id: "D-CLM-2" }] },
  ]);
  expect(settledTwoLegs.has("l-dupexp")).toBe(true);
  expect(settledTwoLegs.has("p-00012")).toBe(false);

  // External parent_line_splits also waits for both child split + parent master bundles (>= 2 parsed bundles).
  const splitLead = lead("lead-parent-split", [fourth, "GJ-2025-0000005"], 0.85, "Check external split", {
    detector: "parent_line_splits",
    personId: "p-00013",
  });
  const splitOne = settledTargetsFromStore(
    [splitLead],
    [pbcEvidence("E-SP-1", "p-00013", "D-SP-1", "refutes")],
    [{ _requested_ids: [fourth], documents: [{ document_id: "D-SP-1" }] }],
  );
  expect(splitOne.has("lead-parent-split")).toBe(false);
  const splitTwo = settledTargetsFromStore(
    [splitLead],
    [pbcEvidence("E-SP-1", "p-00013", "D-SP-1", "refutes"), pbcEvidence("E-SP-2", "p-00013", "D-SP-2", "refutes")],
    [
      { _requested_ids: [fourth], documents: [{ document_id: "D-SP-1" }] },
      { _requested_ids: ["GJ-2025-0000005"], documents: [{ document_id: "D-SP-2" }] },
    ],
  );
  expect(splitTwo.has("lead-parent-split")).toBe(true);
  expect(splitTwo.has("p-00013")).toBe(false);
});

test("rankRequests prioritizes higher-exposure entries when entryAmounts are provided", () => {
  const txSmall = "GJ-2025-0000101";
  const txBig = "GJ-2025-0000102";
  const smallExpense = lead("l-exp", [txSmall], 0.85, "Check $480 expense claim", {
    detector: "expense_near_limit",
    personId: "p-00021",
  });
  const bigReclass = lead("l-reclass", [txBig], 0.85, "Check $250k year-end reclass", {
    detector: "year_end_reclass",
    personId: "p-00022",
  });
  const amounts = new Map<string, number>([
    [txSmall, 480],
    [txBig, 250_000],
  ]);
  const ranked = rankRequests([smallExpense, bigReclass], () => false, { entryAmounts: amounts });
  expect(ranked[0]?.tx_ids).toEqual([txBig]);
  expect(ranked[1]?.tx_ids).toEqual([txSmall]);
});
