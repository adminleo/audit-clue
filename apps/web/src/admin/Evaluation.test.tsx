/// <reference types="bun" />
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import type { EvalCulprit, EvalFreeData, Rehearsal } from "@audit-clue/contracts";
import { Evaluation, FreeDataScores, PracticeScores, RehearsalScores, SyntheticScores } from "./Evaluation.tsx";

test("the Admin index renders its evaluation and controls on a direct visit", () => {
  const page = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/admin"]}>
      <Routes>
        <Route path="/admin" element={<Evaluation />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(page).toContain("Evaluation</h1>");
  expect(page).toContain("Scoring the Analyst page");
  expect(page).toContain("Refresh</button>");
  expect(page).toContain("Re-scan &amp; update</button>");
});

test("Practice compares unique detected people against the named checker reference", () => {
  const culprit = (person_id: string): EvalCulprit => ({
    name: person_id,
    title: null,
    what: null,
    person_id,
    status: "detected",
    rank: null,
    case_id: null,
    strength: null,
    state: null,
    flags: [],
    explained: [],
    accusation: null,
  });
  const report = {
    culprits: ["p-1", "p-1", "p-2", "p-3"].map(culprit),
    detected: ["p-1", "p-1", "p-2", "p-4"].map((person_id, i) => ({
      person_id,
      case_id: `case-${i}`,
      name: person_id,
      rank: i + 1,
      reason: "Independent warning signs",
      flags: [],
      culprit: person_id !== "p-4",
    })),
    missed: 1,
    released: true,
  };
  const page = renderToStaticMarkup(<PracticeScores e={report} />);
  expect(page).toContain('aria-label="Practice scores"');
  expect(page).toContain("2 of 3");
  expect(page).not.toContain("Proven from documents");
  expect(page).toContain("66.7%");
  expect(page).toContain("2 of 4 culprits");
  const pending = renderToStaticMarkup(<PracticeScores e={{ ...report, missed: 0, released: false }} />);
  expect(pending).toContain("Challenge-wide recall is pending");
  expect(pending).toContain("2 of 3");
});

test("Admin links a published synthetic score to its dataset, never a holdout, and displays the run time", () => {
  const evaluated = "2026-01-12T10:15:30.000Z";
  const score = {
    dataset: {
      id: "sample",
      company_name: "Sample Company",
      seed: 17,
      fiscal_year_end: "2025-12-31",
      hardened: false,
      holdout: false,
    },
    evaluated_at: evaluated,
    metrics: {
      planted: 2,
      detected: 2,
      detected_planted: 1,
      proven: 1,
      missed: 1,
      false_positives: 0,
      precision: 1,
      recall: 0.5,
      simulated_units: 3,
    },
  };
  const holdout = { ...score, dataset: { ...score.dataset, id: "held", company_name: "Held Company", holdout: true } };
  const page = renderToStaticMarkup(
    <MemoryRouter>
      <SyntheticScores scores={[score, holdout]} />
    </MemoryRouter>,
  );
  expect(page).toContain('href="/app/cases?example=sample"');
  expect(page).not.toContain("example=held");
  expect(page).toContain("Never-tuned holdouts: 1 of 2 culprits proven, 0 incorrect, over 1 company.");
  expect(page).toContain("1 of 2");
  expect(page).toContain(evaluated);
  const empty = renderToStaticMarkup(<SyntheticScores scores={[]} />);
  expect(empty).toContain("No synthetic companies have been scored");
});

test("Final rehearsal: both suites added up per order and budget, sealed half and schemes shown", () => {
  const row = (
    suite: "challenges" | "meta-holdout",
    order: "default" | "final-round",
    budget: "first round" | "with reserve",
    found: number,
  ) => ({
    suite,
    order,
    budget,
    scenarios: 11,
    culprits: 68,
    found,
    wrong: 0,
    lookalikes: 0,
    units: 2 * found,
    units_per_found: 2,
  });
  const r: Rehearsal = {
    generated_at: "2026-11-29T12:00:00.000Z",
    commit: "abc1234",
    scenarios: 22,
    rows: [
      row("challenges", "default", "first round", 56),
      row("challenges", "default", "with reserve", 68),
      row("meta-holdout", "default", "first round", 59),
      row("meta-holdout", "default", "with reserve", 67),
      row("challenges", "final-round", "first round", 50),
      row("challenges", "final-round", "with reserve", 68),
      row("meta-holdout", "final-round", "first round", 52),
      row("meta-holdout", "final-round", "with reserve", 67),
    ],
    schemes: [{ scheme: "P6", planted: 10, found_first_round: 4, found_with_reserve: 9 }],
    first_round_leads: 7.4,
  };
  const page = renderToStaticMarkup(<RehearsalScores r={r} />);
  expect(page).toContain("With reserve: 135 of 136 culprits proven, 0 incorrect");
  expect(page).toContain("sealed half: 67 of 68");
  expect(page).toContain("First round alone: 115 of 136.");
  expect(page).toContain("Engine order (family by family)");
  expect(page).toContain("Engine order, per scheme.");
  expect(page).toContain("102 of 136");
  expect(page).toContain("P6");
  expect(page).toContain("abc1234");
  expect(renderToStaticMarkup(<RehearsalScores r={null} />)).toContain("Not run yet");
});

test("FreeDataScores reports single pattern matches as listed", () => {
  const free: EvalFreeData = {
    flagged: 10,
    flagged_culprits: 6,
    listed: 6,
    listed_culprits: 6,
    top_hits: 6,
    culprits: [
      {
        name: "Ada Fenwick",
        person_id: "p-1",
        rank: 6,
        signs: 1,
        listed: true,
        flags: ["Claims under limit"],
        scheme: null,
      },
    ],
  };
  const page = renderToStaticMarkup(<FreeDataScores f={free} total={6} />);
  expect(page).toContain("Listed: pattern match or 2+ warning signs");
  expect(page).toContain("6 of 6");
});
