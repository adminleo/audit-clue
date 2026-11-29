import { describe, expect, test } from "bun:test";
import { type EvidenceItem, Lead, type WbCaseCard, type WbTest } from "@audit-clue/contracts";
import {
  computeLiveEvaluation,
  currentProofTotals,
  evaluate,
  freeDataRanking,
  type EvalInput,
  type TeamResults,
} from "./index.ts";

// Invented people and results only (public repo): no Practice names.
const people = new Map([
  ["p-1", { name: "Ada Q. Fenwick", title: "Payables clerk" }],
  ["p-2", { name: "Bo Lindqvist", title: "Sales rep" }],
  ["p-3", { name: "Cy Moreau", title: "Controller" }],
  ["p-4", { name: "Dee Okafor", title: "Buyer" }],
  ["p-5", { name: "Eli Park", title: "Warehouse lead" }],
  ["p-6", { name: "Fay Rossi", title: "Payroll" }],
]);

const card = (person_id: string, amount: string, over: Partial<WbCaseCard> = {}): WbCaseCard => ({
  case_id: `c-${person_id}`,
  person_id,
  name: people.get(person_id)!.name,
  reason: "invented",
  strength: "indication",
  state: "lead",
  amount,
  conclusion: null,
  decided: null,
  ...over,
});

const flagTest = (title: string, ids: string[], over: Partial<WbTest> = {}): WbTest => ({
  test_id: title,
  rule_id: title,
  title,
  population: { total: 100, unit: "lines" },
  exceptions: 3,
  explained: 0,
  unexplained: 3,
  explanation: null,
  amount: "10",
  people: ids.map((person_id) => ({ person_id, name: people.get(person_id)!.name })),
  status: "open",
  decided: null,
  notes: [],
  source: { source_id: `test:${title}`, label: "ledger" },
  ...over,
});

const input = (team: TeamResults, over: Partial<EvalInput> = {}): EvalInput => ({
  dataset: "practice",
  fetchedAt: "2026-11-28T18:00:00.000Z",
  team,
  people,
  // p-2: two flags → detected #1; p-1: two flags, less money → #2; p-4: one flag → off the page.
  cards: [card("p-1", "50"), card("p-2", "900"), card("p-4", "70")],
  tests: [
    flagTest("Split payments", ["p-1", "p-2", "p-4"]),
    flagTest("Ghost vendor", ["p-1", "p-2"]),
    flagTest("Keyed late", ["p-5"]),
  ],
  explained: new Map([["p-3", [{ test: "Over limit", reason: "covered by a delegation" }]]]),
  schemes: [],
  cloud: null,
  ...over,
});

describe("evaluate", () => {
  const team: TeamResults = {
    team: "Testers",
    released: true,
    metered: { metered_units: 12, transaction_units: 12, question_documents: 0 },
    results: {
      // "Ada Fenwick" has no middle initial: still the staff record "Ada Q. Fenwick".
      found: [{ name: "Ada Fenwick" }, { name: "Cy Moreau" }, { name: "Dee Okafor" }, { name: "Eli Park" }],
      missed_count: 1,
    },
    accusations: [
      { name: "Ada Fenwick", employee_id: "p-1", correct: true, entries_cited: 4, entries_matched: 3 },
      { name: "Bo Lindqvist", employee_id: "p-2", correct: false, entries_cited: 2, entries_matched: 0 },
    ],
  };
  const e = evaluate(input(team));
  const status = (name: string) => e.culprits.find((c) => c.name === name)!;

  test("places every culprit where the app leaves them", () => {
    expect(status("Ada Fenwick")).toMatchObject({ person_id: "p-1", status: "detected", rank: 2 });
    expect(status("Dee Okafor")).toMatchObject({ status: "single_flag", rank: null, case_id: "c-p-4" });
    expect(status("Eli Park")).toMatchObject({ status: "keyed_only", flags: ["Keyed late"] });
    expect(status("Cy Moreau").status).toBe("explained");
    expect(status("Cy Moreau").explained[0]?.reason).toBe("covered by a delegation");
  });

  test("scores the Detected page against all culprits, the unnamed missed ones included", () => {
    expect(e.detected.map((r) => [r.person_id, r.culprit])).toEqual([
      ["p-2", false],
      ["p-1", true],
    ]);
    expect(e.score).toMatchObject({
      culprits: 5,
      detected_culprits: 1,
      detected: 2,
      precision: 0.5,
      recall: 0.2,
      top_hits: 1,
      accusations_correct: 1,
      accusations_wrong: 1,
      units: 12,
    });
    expect(e.other_cases).toBe(1);
    expect(status("Ada Fenwick").accusation).toMatchObject({ correct: true, entries_matched: 3 });
  });

  test("a test the auditor dismissed no longer counts as a flag", () => {
    const tests = [
      flagTest("Split payments", ["p-1", "p-2", "p-4"]),
      flagTest("Ghost vendor", ["p-1", "p-2"], { status: "dismissed" }),
    ];
    const d = evaluate(input(team, { tests, cards: [card("p-1", "50"), card("p-2", "900")] }));
    expect(d.detected).toEqual([]);
    expect(d.culprits.find((c) => c.name === "Ada Fenwick")?.status).toBe("single_flag");
  });

  test("before release, the culprits are the ones our right accusations named", () => {
    const early = evaluate(input({ accusations: team.accusations }));
    expect(early.released).toBe(false);
    expect(early.culprits.map((c) => [c.person_id, c.status])).toEqual([["p-1", "detected"]]);
    expect(early.score.culprits).toBe(1);
  });

  test("a name outside the staff records is reported, not guessed", () => {
    const odd = evaluate(input({ results: { found: [{ name: "Zed Unknown" }], missed_count: 0 } }));
    expect(odd.culprits[0]).toMatchObject({ status: "unknown", person_id: null });
  });

  test("a culprit whose scheme is on the request plan, with no person named yet, is scheme_found", () => {
    const schemes = [{ label: "Lumen Supplies Ltd", kind: "supplier", tag: "Paid twice", suspicion_score: 0.7 }];
    const found = { name: "Fay Rossi", what: "Had Lumen Supplies Ltd invoices paid twice into her account." };
    const s = evaluate(input({ results: { found: [found], missed_count: 0 } }, { schemes }));
    expect(s.culprits[0]).toMatchObject({ person_id: "p-6", status: "scheme_found", rank: null });
    expect(s.schemes).toEqual(schemes);
  });

  test("whoever only keyed flagged entries is not flagged by them, but stays on the red flags", () => {
    const tests = [
      flagTest("Keyed late", ["p-5"], { people: [{ person_id: "p-5", name: "Eli Park", role: "keyed" }] }),
    ];
    const k = evaluate(input(team, { tests }));
    expect(k.culprits.find((c) => c.name === "Eli Park")).toMatchObject({ status: "keyed_only", flags: [] });
  });

  test("computeLiveEvaluation scores current proof gate and planner replay independently of frozen server totals", () => {
    const tx1 = "GJ-2025-0000001";
    const tx2 = "GJ-2025-0000002";
    const leads = [
      Lead.parse({
        lead_id: "L-1",
        dataset: "practice",
        person_id: "p-1",
        pattern_id: "P1",
        hypothesis: "Undisclosed supplier.",
        signals: [
          {
            detector_id: "goods_3way_bypass_fast_pay",
            pattern_id: "P1",
            summary: "fast",
            tx_ids: [tx1],
            zip_paths: [],
            weight: 0.9,
            base_rate: 0.05,
          },
        ],
        suspicion_score: 0.85,
        candidate_tx: [{ tx_id: tx1, reason: "Check order and registry", expected_value: 0.9 }],
      }),
      Lead.parse({
        lead_id: "L-2",
        dataset: "practice",
        person_id: "p-2",
        pattern_id: "P13",
        hypothesis: "Routine self-approval only.",
        signals: [
          {
            detector_id: "self_approval",
            pattern_id: "P13",
            summary: "self",
            tx_ids: [tx2],
            zip_paths: [],
            weight: 0.5,
            base_rate: 0.1,
          },
        ],
        suspicion_score: 0.45,
        candidate_tx: [{ tx_id: tx2, reason: "Check approval", expected_value: 0.5 }],
      }),
    ];
    const ev = (id: string, person_id: string, doc: string, field: string, compared: string | null): EvidenceItem => ({
      evidence_id: id,
      dataset: "practice",
      lead_id: null,
      person_id,
      source: "pbc",
      document_id: doc,
      zip_path: null,
      tx_id: person_id === "p-1" ? tx1 : tx2,
      field,
      extracted_value: person_id,
      compared_to: compared ? { source: "records", value: compared } : null,
      stance: "supports",
      quote: "verbatim",
      extractor: "rule",
      confidence: 1,
      page: 1,
    });
    const evidence: EvidenceItem[] = [
      ev("E-1", "p-1", "D-1", "registry.owner", "employee p-1"),
      ev("E-2", "p-1", "D-2", "change_history.forged_approval", "override"),
      // p-2 has two self_approval items with ZERO benefit → must NOT be counted as proven_wrong!
      ev("E-3", "p-2", "D-3", "change_history.self_approval", "self"),
      ev("E-4", "p-2", "D-4", "change_history.self_approval", "self"),
    ];
    const cached = [
      { _requested_ids: [tx1], documents: [{ document_id: "D-1" }, { document_id: "D-2" }] },
      { _requested_ids: [tx2], documents: [{ document_id: "D-3" }, { document_id: "D-4" }] },
    ];
    const live = computeLiveEvaluation(leads, evidence, cached, new Set(["p-1"]), [
      card("p-1", "50"),
      card("p-2", "900"),
    ]);
    expect(live).toMatchObject({
      proven_right: 1,
      proven_wrong: 0,
      proven_total: 1,
      planner_units_to_find: 1,
      planner_found: 1,
      planner_wrong: 0,
      cached_entries: 2,
    });
    const cards = [card("p-1", "50"), card("p-1", "90"), card("p-2", "900")];
    expect(currentProofTotals(cards, evidence, new Set(["p-2"]))).toEqual({
      proven_right: 0,
      proven_wrong: 1,
      proven_total: 1,
    });
  });
});

test("the free-data ranking ignores auditor dismissals and documents, and ranks ties against the culprit", () => {
  const tests = [
    flagTest("Split payments", ["p-1", "p-2", "p-4"]),
    // Dismissed by an auditor: still counts, the code raised it.
    flagTest("Ghost vendor", ["p-1", "p-2"], { status: "dismissed" }),
  ];
  // A document has since named p-6 on the scheme lead: the scheme was still found from free data.
  const scheme = Lead.parse({
    lead_id: "L-s",
    dataset: "practice",
    person_id: "p-6",
    pattern_id: "P5",
    hypothesis: "Paid twice.",
    subject: { kind: "supplier", id: "S-9", label: "Vexwood Ltd" },
    signals: [],
    suspicion_score: 0.7,
    candidate_tx: [],
  });
  const f = freeDataRanking(
    tests,
    [scheme],
    [
      { name: "Ada Fenwick", person_id: "p-1", what: null },
      { name: "Dee Okafor", person_id: "p-4", what: null },
      { name: "Fay Rossi", person_id: "p-6", what: "Paid Vexwood Ltd invoices twice." },
    ],
  );
  expect(f.culprits.map((c) => [c.name, c.rank, c.signs, c.listed, c.scheme])).toEqual([
    // Level with the innocent p-2: placed second, not first.
    ["Ada Fenwick", 2, 2, true, null],
    ["Dee Okafor", 3, 1, false, null],
    ["Fay Rossi", null, 0, false, "Vexwood Ltd"],
  ]);
  expect(f).toMatchObject({ flagged: 3, flagged_culprits: 2, listed: 2, listed_culprits: 1, top_hits: 2 });
});

test("freeDataRanking lists single specific fraud-pattern hits ahead of single broad control exceptions", () => {
  const tests = [
    flagTest("expense_near_limit", ["p-1"], { title: "Claims under limit" }),
    flagTest("over_limit", ["p-2", "p-4"], { title: "Over own limit" }),
    flagTest("self_approval", ["p-4"], { title: "Self-approved" }),
  ];
  const f = freeDataRanking(
    tests,
    [],
    [
      { name: "Ada Fenwick", person_id: "p-1", what: null },
      { name: "Bo Lindqvist", person_id: "p-2", what: null },
    ],
  );
  // p-4 has 2 broad signs (#1), p-1 has 1 specific pattern hit (#2, listed!), p-2 has 1 broad sign (#3, not listed).
  expect(f.culprits.map((c) => [c.name, c.rank, c.signs, c.listed])).toEqual([
    ["Ada Fenwick", 2, 1, true],
    ["Bo Lindqvist", 3, 1, false],
  ]);
  expect(f).toMatchObject({ flagged: 3, flagged_culprits: 2, listed: 2, listed_culprits: 1, top_hits: 1 });
});
