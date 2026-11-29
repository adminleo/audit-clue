/// <reference types="bun" />
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import type { EvalCulprit, EvalFreeData } from "@audit-clue/contracts";
import { Evaluation, FreeDataScores, PracticeScores, SyntheticScores } from "./Evaluation.tsx";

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
