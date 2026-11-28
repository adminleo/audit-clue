import { describe, expect, test } from "bun:test";
import type { WbCaseCard, WbTest } from "@audit-clue/contracts";
import { evaluate, type EvalInput, type TeamResults } from "./index.ts";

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
});
