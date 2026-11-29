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
      standalone: true,
      titles: [
        "Payments by journal to payees missing from the supplier list",
        "Manual journal wire payments to undisclosed payees",
      ],
    },
  ]);
  expect(countedFlags(flags.get("p-1"))).toBe(1);
  // A specific fraud-pattern criterion lists on its own without needing a second warning sign.
  expect(detectedCases([card("p-1")], flags).map((c) => c.person_id)).toEqual(["p-1"]);
});

test("revenue booked early is one criterion; broad screening stays secondary while specific cut-off detectors list alone", () => {
  const broad = flagsByPerson([
    redFlag("no_shipment", "Sales invoices with no shipment", [ann]),
    redFlag("det_year_end_credit", "Sales reversed right after the year-end close", [ann]),
  ]);
  expect(broad.get("p-1")?.map((f) => f.tag)).toEqual(["Revenue timing"]);
  expect(broad.get("p-1")?.[0]?.standalone).toBe(false);
  expect(detectedCases([card("p-1")], broad)).toEqual([]);

  const specific = flagsByPerson([
    redFlag("no_shipment", "Sales invoices with no shipment", [ann]),
    redFlag("det_revenue_cutoff_cn", "Year-end revenue cut-off reversals", [ann]),
  ]);
  expect(specific.get("p-1")?.map((f) => f.tag)).toEqual(["Revenue timing"]);
  expect(specific.get("p-1")?.[0]?.standalone).toBe(true);
  expect(detectedCases([card("p-1")], specific).map((c) => c.person_id)).toEqual(["p-1"]);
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

test("a specific fraud-pattern hit or two broad control exceptions put a person on the Detected page", () => {
  expect(criterionOf({ test_id: "det_round_wires", title: "Round-amount wires" })).toEqual({
    id: "det_round_wires",
    tag: "Round-amount wires",
    counts: true,
    standalone: true,
  });
  expect(criterionOf({ test_id: "custom_check", title: "Custom check" })).toEqual({
    id: "custom_check",
    tag: "Custom check",
    counts: true,
    standalone: false,
  });
  const singlePattern = flagsByPerson([
    redFlag("expense_near_limit", "Expense claims just under the second-approval limit", [ann]),
  ]);
  expect(detectedCases([card("p-1")], singlePattern).map((c) => c.person_id)).toEqual(["p-1"]);

  const twoBroad = flagsByPerson([
    redFlag("self_approval", "Entries approved by the person who prepared them", [ann]),
    redFlag("over_limit", "Approvals over role limit", [ann]),
  ]);
  expect(detectedCases([card("p-1")], twoBroad).map((c) => c.person_id)).toEqual(["p-1"]);

  const oneBroad = flagsByPerson([redFlag("over_limit", "Approvals over role limit", [ann])]);
  expect(detectedCases([card("p-1")], oneBroad)).toEqual([]);
});
