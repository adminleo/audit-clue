import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LlmError, type GenerateRequest, type Model } from "./model.ts";
import { rateSuspects, type Score, type SuspectFacts, Suspicion } from "./suspicion.ts";

const suspect = (person_id: string): SuspectFacts => ({
  person_id,
  name: person_id,
  finding: "",
  warning_signs: [],
  independent_signs: 0,
  case_strength: "indication",
  state: "lead",
  auditor_decision: null,
  conclusion: null,
  amount_usd: 0,
  documents_received: 0,
});
const personOf = (req: GenerateRequest) =>
  (JSON.parse((req.contents[0]!.parts[0] as { text: string }).text) as { person: SuspectFacts }).person;

/** A model that rates each person by `answer(person)`: text for the structured output, or a thrown LlmError. */
function perPerson(answer: (p: SuspectFacts, call: number) => string): Model & { asked: string[] } {
  const asked: string[] = [];
  const model = (async (req: GenerateRequest) => {
    const p = personOf(req);
    asked.push(p.person_id);
    return { parts: [{ text: answer(p, asked.length) }], inputTokens: 0, outputTokens: 0 };
  }) as Model & { asked: string[] };
  model.asked = asked;
  return model;
}

test("one call per person, the likeliest suspects asked first, each rating handed over as it comes back", async () => {
  const strong = { ...suspect("p-weak-id-but-strong"), independent_signs: 3 };
  const seen: string[] = [];
  const model = perPerson((p) =>
    JSON.stringify({ score: p.independent_signs ? 140.6 : 0.2, reason: ` ${p.person_id}\n  facts ` }),
  );
  const got = await rateSuspects(model, "m", [suspect("p1"), strong, suspect("p2")], (s) => seen.push(s.person_id), 1);
  expect(model.asked).toEqual(["p-weak-id-but-strong", "p1", "p2"]);
  expect(seen).toEqual(model.asked);
  // Rounded and clamped to 1..100; the reason on one line.
  expect(got[0]).toEqual({ person_id: "p-weak-id-but-strong", score: 100, reason: "p-weak-id-but-strong facts" });
  expect(got[1]!.score).toBe(1);
});

test("a failed call is tried once more; someone still unrated fails the run after the others are rated", async () => {
  const flaky = perPerson((p, call) => {
    if (p.person_id === "p1" && call === 1) throw new LlmError("HTTP 503");
    return JSON.stringify({ score: 50, reason: "ok" });
  });
  expect((await rateSuspects(flaky, "m", [suspect("p1"), suspect("p2")], undefined, 1)).length).toBe(2);

  const seen: string[] = [];
  const broken = perPerson((p) => (p.person_id === "p1" ? "not json" : JSON.stringify({ score: 40, reason: "ok" })));
  expect(rateSuspects(broken, "m", [suspect("p1"), suspect("p2")], (s) => seen.push(s.person_id))).rejects.toThrow(
    "could not rate 1 of 2",
  );
  await Bun.sleep(0);
  expect(seen).toEqual(["p2"]);
});

test("while rating, the ratings so far show; a complete run is cached and never asked again", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "suspicion-")), "suspicion.json");
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let calls = 0;
  const s = new Suspicion(file, {
    model: "m",
    rate: async (facts, onScore) => {
      calls++;
      const scores: Score[] = facts.map((f, i) => ({ person_id: f.person_id, score: 90 - i, reason: "r" }));
      onScore(scores[0]!);
      await gate;
      onScore(scores[1]!);
      return scores;
    },
  });
  const facts = async () => [suspect("p1"), suspect("p2")];
  expect(await s.get(facts)).toMatchObject({ status: "working", total: 2 });
  await Bun.sleep(0);
  // The first rating is in, the second still on its way.
  expect(await s.get(facts)).toMatchObject({ status: "working", scores: [{ person_id: "p1" }] });
  release();
  await s.idle();
  expect(await s.get(facts)).toMatchObject({ status: "ready", total: 2 });
  expect(calls).toBe(1);
  // New facts: a new run.
  void s.get(async () => [suspect("p1"), suspect("p3")]);
  await s.idle();
  expect(calls).toBe(2);
});

test("a failed run keeps what it rated, and is not retried at once", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "suspicion-")), "suspicion.json");
  let calls = 0;
  const s = new Suspicion(file, {
    model: "m",
    rate: async (_facts, onScore) => {
      calls++;
      onScore({ person_id: "p1", score: 70, reason: "r" });
      throw new LlmError("it left 1 of 2 people unrated");
    },
  });
  const facts = async () => [suspect("p1"), suspect("p2")];
  await s.get(facts);
  await s.idle();
  const failed = await s.get(facts);
  expect(failed.status).toBe("failed");
  expect(failed.error).toContain("left 1 of 2");
  expect(failed.scores.map((x) => x.person_id)).toEqual(["p1"]);
  expect(calls).toBe(1);
});

test("off without a model", async () => {
  const s = new Suspicion(join(mkdtempSync(join(tmpdir(), "suspicion-")), "s.json"), null);
  expect(await s.get(async () => [suspect("p1")])).toEqual({
    status: "off",
    model: null,
    generated_at: null,
    total: 0,
    scores: [],
  });
});
