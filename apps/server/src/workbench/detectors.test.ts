/** Detector leads become red flags: one per detector, hits from the lead's entries, covered detectors left out. */
import { expect, test } from "bun:test";
import { Lead } from "@audit-clue/contracts";
import { DETECTOR_V1_IDS } from "../detectors/v1.ts";
import { detectorRuns, detectorTitle } from "./detectors.ts";
import type { Facts } from "./facts.ts";

const lead = (detector_id: string, person_id: string, tx_ids: string[], summary: string) =>
  Lead.parse({
    lead_id: `${detector_id}-${person_id}`,
    dataset: "practice",
    person_id,
    pattern_id: "PX",
    hypothesis: "A test hypothesis.",
    signals: [{ detector_id, pattern_id: "PX", summary, tx_ids, zip_paths: [], weight: 0.5, base_rate: 0.1 }],
    suspicion_score: 0.5,
  });

const facts = {
  dataset: "practice",
  ledgerLines: 1000,
  db: {
    rows: async () => [
      { tx: "GJ-1", day: "2025-12-22", lines: 2, amt: 9100.6, memo: "sale" },
      { tx: "GJ-2", day: "2026-01-05", lines: 2, amt: 9100.6, memo: "credit" },
    ],
  },
} as unknown as Facts;

test("each new detector is one red flag; covered detectors stay with the workbench's own test", async () => {
  const runs = await detectorRuns(facts, [
    lead("year_end_credit", "p-1", ["GJ-1", "GJ-2"], "Sale before the close, credit after"),
    lead("expense_near_limit", "p-2", ["GJ-1"], "Claims under the limit"),
    lead("ghost_employee", "p-3", [], "Paid but never worked"),
  ]);
  expect(runs.map((r) => r.test_id).sort()).toEqual(["det_ghost_employee", "det_year_end_credit"]);
  const yec = runs.find((r) => r.test_id === "det_year_end_credit")!;
  expect(yec.title).toBe("Sales reversed right after the year-end close");
  expect(yec.hits.map((h) => h.tx_ids[0])).toEqual(["GJ-1", "GJ-2"]);
  expect(yec.hits[0]!.actors).toEqual(["p-1"]);
  expect(yec.hits[0]!.detail).toBe("Sale before the close, credit after");
  expect(yec.hits[0]!.amount).toBe(9100.6);
  // A lead without entries still makes one hit, so its person gets a case.
  expect(runs.find((r) => r.test_id === "det_ghost_employee")!.hits).toHaveLength(1);
});

test("unknown detector ids are turned into words and all v1/analytics detectors get plain red-flag titles", () => {
  expect(detectorTitle("v1_round_amount_wires")).toBe("Round amount wires");
  expect(detectorTitle("ghost_payroll")).toContain("ghost payroll");
  expect(detectorTitle("goods_3way_bypass_fast_pay")).toContain("three-way match");
  expect(detectorTitle("duplicate_ap_altered")).toContain("altered invoice");
  expect(detectorTitle("peer_anomaly")).toContain("Isolation Forest");
  expect(detectorTitle("graph_pmi")).toContain("PMI");
  const fallbackWords = (id: string) => {
    const s = id
      .replace(/^v\d+[_-]/, "")
      .replace(/[_-]+/g, " ")
      .trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  for (const id of DETECTOR_V1_IDS) {
    const title = detectorTitle(id);
    expect(title).not.toBe(fallbackWords(id));
    expect(title.length).toBeGreaterThan(15);
  }
});
