/// <reference types="bun" />
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { Evaluation, SyntheticScores } from "./Evaluation.tsx";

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

test("Admin links a completed synthetic score to its dataset and displays the run time", () => {
  const evaluated = "2026-01-12T10:15:30.000Z";
  const score = {
    dataset: { id: "sample", company_name: "Sample Company", seed: 17, fiscal_year_end: "2025-12-31", hardened: false },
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
  const page = renderToStaticMarkup(
    <MemoryRouter>
      <SyntheticScores scores={[score]} />
    </MemoryRouter>,
  );
  expect(page).toContain('href="/app/cases?example=sample"');
  expect(page).toContain("1 of 2");
  expect(page).toContain(evaluated);
  const empty = renderToStaticMarkup(<SyntheticScores scores={[]} />);
  expect(empty).toContain("No synthetic companies have been scored");
});
