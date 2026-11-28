/// <reference types="bun" />
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { PracticeResultsResponse } from "@audit-clue/contracts";
import { PracticeEvaluation } from "./PracticeEvaluation.tsx";
import { WbDataProvider } from "./data.tsx";

const people = ["p-1", "p-2", "p-3"].map((person_id) => ({
  person_id,
  name: "Test employee",
  title: "Clerk",
  explanation_tags: [],
  entries: [],
  submitted_reasoning: [],
}));
const evaluated_at = "2026-05-01T12:00:00.000Z";
const render = (result?: PracticeResultsResponse, error?: string) =>
  renderToStaticMarkup(
    <WbDataProvider>
      <PracticeEvaluation result={result} error={error} />
    </WbDataProvider>,
  );

test("Practice computes missed, precision and recall from current documentary proof", () => {
  const html = render({ people, proof: { proven_right: 2, proven_total: 4, proven_wrong: 2, evaluated_at } });
  expect(html).toContain("Practice evaluation</h2>");
  expect(html).toContain("Re-evaluate Practice</button>");
  expect(html).not.toMatch(/<button[^>]+ disabled=/);
  for (const [name, value] of [
    ["Culprits proven", "2 of 3"],
    ["Missed", "1"],
    ["Incorrect attributions", "2"],
    ["Precision", "50%"],
    ["Recall", "66.7%"],
  ])
    expect(html).toMatch(new RegExp(`>${name}</dt><dd[^>]*>${value}</dd>`));
  const noProof = render({ people, proof: { proven_right: 0, proven_total: 0, proven_wrong: 0, evaluated_at } });
  expect(noProof).toMatch(/>Precision<\/dt><dd[^>]*>—<\/dd>/);
  expect(noProof).toMatch(/>Recall<\/dt><dd[^>]*>0%<\/dd>/);
});

test("unavailable references, missing proof and failed loads do not look like zero scores", () => {
  for (const html of [
    render(),
    render(null),
    render({ people: [] }),
    render({ people }),
    render(undefined, "Could not read test ledger"),
  ]) {
    expect(html).not.toContain("Culprits proven");
    expect(html).not.toContain("0%");
  }
  expect(render(null)).toContain("unavailable");
  expect(render(null)).toMatch(/<button[^>]+ disabled=/);
  expect(render({ people })).toContain("proof scores are unavailable");
  expect(render(undefined, "Could not read test ledger")).toContain("Could not read test ledger");
});
