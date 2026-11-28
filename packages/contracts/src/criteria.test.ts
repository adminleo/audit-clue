/** Red flags become per-person criteria: one short tag each, counted once, only for the people who acted. */
import { expect, test } from "bun:test";
import { countedFlags, criterionOf, detectedCases, flagsByPerson, type WbCaseCard, type WbTest } from "./index.ts";

const redFlag = (test_id: string, title: string, people: WbTest["people"]): WbTest => ({
  test_id,
  rule_id: test_id,
  title,
  population: { total: 100, unit: "lines" },
  exceptions: 2,
  explained: 0,
  unexplained: 2,
  explanation: null,
  amount: "10",
  people,
  status: "open",
  decided: null,
  notes: [],
  source: { source_id: `test:${test_id}`, label: "ledger" },
});

const card = (person_id: string): WbCaseCard => ({
  case_id: `c-${person_id}`,
  person_id,
  name: person_id,
  reason: "invented",
  strength: "indication",
  state: "lead",
  amount: "100",
  conclusion: null,
  decided: null,
});

const ann = { person_id: "p-1", name: "Ann" };

test("two red flags that measure the same thing count once, under one short tag", () => {
  const flags = flagsByPerson([
    redFlag("payee_not_in_master", "Payments by journal to payees missing from the supplier list", [ann]),
    redFlag("det_manual_wires", "Manual journal wire payments to undisclosed payees", [ann]),
  ]);
  expect(flags.get("p-1")).toEqual([
    {
      criterion: "off-list-payee",
      tag: "Off-list payee",
      counts: true,
      titles: [
        "Payments by journal to payees missing from the supplier list",
        "Manual journal wire payments to undisclosed payees",
      ],
    },
  ]);
  expect(detectedCases([card("p-1")], flags)).toEqual([]);
});

test("revenue booked early is one criterion, whichever rule saw it", () => {
  const flags = flagsByPerson([
    redFlag("no_shipment", "Sales invoices with no shipment", [ann]),
    redFlag("det_year_end_credit", "Sales reversed right after the year-end close", [ann]),
  ]);
  expect(flags.get("p-1")?.map((f) => f.tag)).toEqual(["Revenue timing"]);
});

test("whoever only keyed the entry is not flagged; context criteria show but never count", () => {
  const flags = flagsByPerson([
    redFlag("self_approval", "Entries approved by the person who prepared them", [
      ann,
      { person_id: "p-2", name: "Ben", role: "keyed" },
    ]),
    redFlag("det_peer_anomaly", "Peer-conditioned statistical outliers", [ann]),
    redFlag("det_graph_pmi", "High-risk preparer–approver pairs", [ann]),
  ]);
  expect(flags.get("p-2")).toBeUndefined();
  expect(flags.get("p-1")?.map((f) => f.tag)).toEqual(["Self-approved", "Peer outlier", "Risky pairing"]);
  expect(countedFlags(flags.get("p-1"))).toBe(1);
  expect(detectedCases([card("p-1"), card("p-2")], flags)).toEqual([]);
});

test("two independent criteria put a person on the Detected page; a new rule is its own criterion", () => {
  expect(criterionOf({ test_id: "det_round_wires", title: "Round-amount wires" })).toEqual({
    id: "det_round_wires",
    tag: "Round-amount wires",
    counts: true,
  });
  const flags = flagsByPerson([
    redFlag("self_approval", "Entries approved by the person who prepared them", [ann]),
    redFlag("det_round_wires", "Round-amount wires", [ann]),
  ]);
  expect(detectedCases([card("p-1")], flags).map((c) => c.person_id)).toEqual(["p-1"]);
});
