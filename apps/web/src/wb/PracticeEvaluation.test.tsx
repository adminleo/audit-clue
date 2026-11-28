/// <reference types="bun" />
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { PracticeResultsResponse } from "@audit-clue/contracts";
import { PracticeEvaluation } from "./PracticeEvaluation.tsx";

const people = ["p-1", "p-2", "p-3"].map((person_id) => ({
  person_id,
  name: "Test employee",
  title: "Clerk",
  explanation_tags: [],
  entries: [],
  submitted_reasoning: [],
}));
const evaluated_at = "2026-05-01T12:00:00.000Z";
const render = (result?: PracticeResultsResponse, error?: string, detection?: { matched: number; reported: number }) =>
  renderToStaticMarkup(<PracticeEvaluation result={result} error={error} detection={detection} />);

function cells(html: string, stage: string) {
  const row = html.split(`>${stage}</th>`)[1]?.split("</tr>")[0] ?? "";
  return [...row.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((match) => match[1]);
}

test("Practice shows full detection coverage alongside partial documentary proof", () => {
  const html = render(
    { people, proof: { proven_right: 2, proven_total: 4, proven_wrong: 2, evaluated_at } },
    undefined,
    { matched: 3, reported: 3 },
  );
  expect(html).toContain("Practice evaluation</h2>");
  expect(html).not.toContain("<button");
  expect(html).toContain(evaluated_at);
  expect(cells(html, "Detected by the investigation")).toEqual(["3 of 3", "0", "0", "100%", "100%"]);
  expect(cells(html, "Proven from documents")).toEqual(["2 of 3", "1", "2", "50%", "66.7%"]);
  const noProof = render({ people, proof: { proven_right: 0, proven_total: 0, proven_wrong: 0, evaluated_at } });
  expect(cells(noProof, "Proven from documents")).toEqual(["0 of 3", "3", "0", "—", "0%"]);
  expect(cells(noProof, "Detected by the investigation")).toEqual(["Score unavailable"]);
});

test("unavailable references, missing proof and failed loads do not look like zero scores", () => {
  for (const html of [
    render(),
    render(null),
    render({ people: [] }),
    render(undefined, "Could not read test ledger"),
  ]) {
    expect(html).not.toContain('aria-label="Practice scores"');
    expect(html).not.toContain("0%");
    expect(html).not.toContain("<button");
  }
  expect(render(null)).toContain("unavailable");
  const detectionOnly = render({ people }, undefined, { matched: 2, reported: 3 });
  expect(cells(detectionOnly, "Detected by the investigation")).toEqual(["2 of 3", "1", "1", "66.7%", "66.7%"]);
  expect(cells(detectionOnly, "Proven from documents")).toEqual(["Score unavailable"]);
  expect(render(undefined, "Could not read test ledger")).toContain("Could not read test ledger");
});
