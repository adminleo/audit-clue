import { expect, test } from "bun:test";
import type { WbCaseFile } from "@audit-clue/contracts";
import type { Model } from "./model.ts";
import { LlmError } from "./model.ts";
import { type CaseFactsInput, caseFacts, factsHash, keepSentence, plainNarrative, wordNarrative } from "./narrative.ts";

const src = (source_id: string) => ({ source_id, label: source_id });

const file = {
  card: { case_id: "c-x-1", person_id: "x-1", name: "Ada Example", amount: "1200.00" },
  role: "Payables clerk",
  department: "Finance",
  manager: null,
  could: { finding: "Can create payees", number: null, source: src("rights:x-1") },
  did: { finding: "Paid 3 invoices to 1 new payee; documents name x-1", number: "3×", source: src("hits:t1:x-1") },
  gain: { finding: null, number: null, source: null },
  explanations: [
    { explanation_id: "e1", question: "Rent?", status: "unlikely", reason: "not a lessor", source: src("zip:rent") },
    { explanation_id: "e2", question: "Refund?", status: "open", reason: "no refund record", source: null },
  ],
} as unknown as WbCaseFile;

const input: CaseFactsInput = {
  file,
  amount: "$1,200",
  span: { first: "2025-01-02", last: "2025-03-04", entries: 3, source: src("hits:t1:x-1") },
  baseline: [],
  around: {
    neighbours: [
      { person_id: "x-2", name: "Ben Sample", title: "AP clerk", relation: "processor", why: null },
      {
        person_id: "x-3",
        name: "Dee Test",
        title: "AP supervisor",
        relation: "could have acted",
        why: "AP supervisor: holds the right, but no record shows them using it",
      },
    ],
    instructions: [
      { label: "Approved by", quote: "Ada Example (x-1)", document_id: "d1" },
      { label: "Requested by", quote: "Cleo Demo", document_id: "d2" },
    ],
  },
  proof: {
    person_id: "x-1",
    verdict: "strong",
    checks: [
      { id: "names_person", ok: true, detail: "2 facts name x-1", evidence_ids: [], document_ids: ["d1"] },
      { id: "benefit", ok: false, detail: "no benefit found", evidence_ids: [], document_ids: [] },
    ],
    missing: [],
  },
  docNames: new Map([["d1", "invoice-1.pdf"]]),
};

test("facts carry sources; a fact without one, and the person's own approval, are left out", () => {
  const facts = caseFacts(input);
  expect(facts.every((f) => f.sources.length > 0)).toBe(true);
  const texts = facts.map((f) => f.text).join("\n");
  expect(texts).toContain("Ada Example is a payables clerk in Finance.");
  expect(texts).toContain("Ruled out: rent. Not a lessor.");
  expect(texts).not.toContain("Refund"); // no source
  expect(texts).not.toContain("no benefit found"); // failed check with no document
  expect(texts).toContain("Who acted: 2 facts name Ada Example.");
  expect(texts).toContain("Paid 3 invoices to 1 new payee; documents name Ada Example (3×).");
  expect(texts).toContain("Ben Sample (AP clerk) only processed the entries and is not a suspect.");
  expect(texts).not.toContain("Ada Example (x-1)");
  expect(texts).toContain(
    "Dee Test (AP supervisor) could have acted, and was cleared: holds the right, but no record shows them using it.",
  );
  expect(texts).toContain('Requested by, in the document\'s own words: "Cleo Demo".');
  expect(facts.find((f) => f.text.startsWith("Who acted"))!.sources[0]!.label).toBe("invoice-1.pdf");
});

test("a worded sentence is kept only with known facts, no new number and no judgement", () => {
  const facts = caseFacts(input);
  const byId = new Map(facts.map((f) => [f.id, f]));
  const did = facts.find((f) => f.text.startsWith("Paid"))!;
  expect(keepSentence("Ada paid 3 invoices to one new payee.", [did.id], byId)?.[0]?.source_id).toBe("hits:t1:x-1");
  expect(keepSentence("Ada paid 4 invoices.", [did.id], byId)).toBeNull();
  expect(keepSentence("Ada paid 3 invoices.", ["nope"], byId)).toBeNull();
  expect(keepSentence("Ada paid 3 invoices.", [], byId)).toBeNull();
  expect(keepSentence("Ada committed fraud on 3 invoices.", [did.id], byId)).toBeNull();
});

test("Gemini words the facts; a section with no surviving sentence keeps its facts", async () => {
  const facts = caseFacts(input);
  const did = facts.find((f) => f.text.startsWith("Paid"))!;
  const model: Model = async () => ({
    parts: [
      {
        text: JSON.stringify({
          sections: [
            { id: "happened", sentences: [{ text: "Ada paid 3 invoices to a new payee.", fact_ids: [did.id] }] },
            { id: "not_mistake", sentences: [{ text: "She stole $9,999.", fact_ids: [did.id] }] },
          ],
        }),
      },
    ],
    inputTokens: 1,
    outputTokens: 1,
  });
  const out = await wordNarrative(model, "test-model", "c-x-1", facts);
  expect(out.worded_by).toBe("test-model");
  expect(out.hash).toBe(factsHash(facts));
  const happened = out.sections.find((s) => s.id === "happened")!;
  expect(happened.sentences).toEqual([{ text: "Ada paid 3 invoices to a new payee.", sources: [src("hits:t1:x-1")] }]);
  const plain = plainNarrative("c-x-1", facts, null, true);
  expect(out.sections.find((s) => s.id === "not_mistake")).toEqual(plain.sections.find((s) => s.id === "not_mistake")!);
});

test("malformed model output is an LlmError, so the caller shows the facts", async () => {
  const model: Model = async () => ({ parts: [{ text: "not json" }], inputTokens: 1, outputTokens: 1 });
  expect(wordNarrative(model, "m", "c-x-1", caseFacts(input))).rejects.toBeInstanceOf(LlmError);
});

test("when no worded sentence passes, the brief is the facts and is not labelled as Gemini's", async () => {
  const facts = caseFacts(input);
  const model: Model = async () => ({
    parts: [
      {
        text: JSON.stringify({
          sections: [{ id: "happened", sentences: [{ text: "Ada paid 7.", fact_ids: ["f2"] }] }],
        }),
      },
    ],
    inputTokens: 1,
    outputTokens: 1,
  });
  const out = await wordNarrative(model, "test-model", "c-x-1", facts);
  expect(out.worded_by).toBeNull();
  expect(out.gemini.note).toBe("Gemini's wording did not pass the checks.");
  expect(out.sections).toEqual(plainNarrative("c-x-1", facts, null, true).sections);
});
