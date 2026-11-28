/** The Gemini review layer with a stand-in model: cache, cost cap, schema, and what reaches the prompt. */
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Lead } from "@audit-clue/contracts";
import type { Model } from "../llm/model.ts";
import { accusationPrompt, Reviewer, reviewAccusation, reviewLead } from "./llm-review.ts";

const counting = (answer: unknown) => {
  const seen: string[] = [];
  const model: Model = async (req) => {
    seen.push(req.contents[0]!.parts.map((p) => ("text" in p ? p.text : "")).join(""));
    return { parts: [{ text: JSON.stringify(answer) }], inputTokens: 10, outputTokens: 5 };
  };
  return { model, seen };
};
const dir = () => mkdtempSync(join(tmpdir(), "llm-review-"));
const accusation = {
  reasoning: 'Jordan A. Example approved "own claim" above the limit.',
  transaction_ids: ["GJ-2028-0000001"],
  documents: [{ document_id: "doc-1", filename: "claim_form-1.html", text: "Claim approved by Jordan A. Example" }],
  correct: false,
};
const supported = {
  core_supported: true,
  supported: true,
  uncovered_claims: [],
  innocent_explanation: "",
  settling_document: "",
};

test("answers are cached by prompt: a second run makes no new call", async () => {
  const cache = dir();
  const { model, seen } = counting(supported);
  const first = new Reviewer(model, "m", cache, 5);
  expect(await reviewAccusation(first, accusation)).toEqual(supported);
  const second = new Reviewer(model, "m", cache, 5);
  expect(await reviewAccusation(second, accusation)).toEqual(supported);
  expect(seen).toHaveLength(1);
  expect([second.calls, second.cached]).toEqual([0, 1]);
});

test("the cap stops new calls, and an answer that does not fit the schema is dropped", async () => {
  const { model, seen } = counting({ supported: "maybe" });
  const r = new Reviewer(model, "m", dir(), 1);
  expect(await reviewAccusation(r, accusation)).toBeNull();
  expect(await reviewAccusation(r, { ...accusation, reasoning: "another" })).toBeNull();
  expect(seen).toHaveLength(1);
  expect(r.skipped).toBe(1);
});

test("the organizer's verdict never reaches the model; documents and cited entries do", () => {
  const prompt = accusationPrompt(accusation);
  expect(prompt).toContain("doc-1");
  expect(prompt).toContain("GJ-2028-0000001");
  expect(prompt).not.toMatch(/correct|false/i);
});

test("a lead review sees the candidate entries and their ledger lines", async () => {
  const answer = {
    innocent_explanation: "x",
    settling_entry: "GJ-2028-0000002",
    explanation_faithful: true,
    unsupported_statements: [],
  };
  const { model, seen } = counting(answer);
  const lead = Lead.parse({
    lead_id: "v1-x",
    dataset: "practice",
    person_id: "p-00001",
    pattern_id: "P3",
    hypothesis: "Claims just under the limit",
    suspicion_score: 0.7,
    candidate_tx: [{ tx_id: "GJ-2028-0000002", reason: "claim", expected_value: 0.7 }],
  });
  const out = await reviewLead(new Reviewer(model, "m", dir(), 5), lead, "Jordan A. Example, Engineer", [
    {
      tx_id: "GJ-2028-0000002",
      day: "2028-01-02",
      source: "Expense Claims",
      memo: "Expense claim EC-1",
      amount: 498.5,
      preparer: "x",
      approver: "",
    },
  ]);
  expect(out?.settling_entry).toBe("GJ-2028-0000002");
  expect(seen[0]).toContain("498.50");
  expect(seen[0]).toContain("Candidate entries (request one):\n- GJ-2028-0000002");
});
