import { expect, test } from "bun:test";
import type { GenerateRequest, Model } from "./model.ts";
import { type TrailBody, wordTrail } from "./trail.ts";

type In = TrailBody["steps"][number];
const step = (s: Omit<In, "listed"> & { listed?: boolean }): In => ({ listed: false, ...s });

const body: TrailBody = {
  case_id: "case-test",
  person: "Ada Example",
  steps: [
    step({
      id: "did:0",
      kind: "did",
      lane: "off",
      title: "Did they do it?",
      what: "Prepared 5 journal payments to 1 payee",
      meaning: "A legitimate case has no entries like these.",
    }),
    step({
      id: "gain:1",
      kind: "gain",
      lane: "legit",
      title: "Did they gain from it?",
      what: "Nothing found.",
      meaning: "No personal gain found.",
    }),
    step({
      id: "tax:2",
      kind: "explanation",
      lane: "off",
      title: "Ruled out: Tax payment?",
      what: "The payee is not a tax authority",
      meaning: "That reason does not apply.",
    }),
    step({
      id: "deleg:3",
      kind: "explanation",
      lane: "off",
      title: "Ruled out: Covered by a delegation?",
      what: "73 of 78 covered; 5 not",
      meaning: "That reason does not apply.",
    }),
    step({
      id: "checked:4",
      kind: "checked",
      lane: "off",
      title: "Checked for you",
      what: "342 of 342 payments checked",
      meaning: "",
      listed: true,
    }),
  ],
};

const fake =
  (steps: object[], seen: GenerateRequest[] = []): Model =>
  async (req) => {
    seen.push(req);
    return { parts: [{ text: JSON.stringify({ steps }) }], inputTokens: 1, outputTokens: 1 };
  };

test("a rewrite is kept only if it keeps every shown number, adds none and judges no one", async () => {
  const seen: GenerateRequest[] = [];
  const out = await wordTrail(
    fake(
      [
        // Spelled-out numbers count as the same numbers.
        {
          id: "did:0",
          title: "Payments to an unlisted payee",
          what: "She prepared five journal payments to one payee.",
          meaning: "A legitimate case would show none.",
        },
        // Invents an amount the step never had.
        {
          id: "gain:1",
          title: "No gain found",
          what: "Nothing found, about $2,000 checked.",
          meaning: "As in a legitimate case.",
        },
        // Judges the person.
        {
          id: "tax:2",
          title: "Not a tax payment",
          what: "The payee is no tax authority, so this is fraud.",
          meaning: "No innocent reason.",
        },
        // Drops the 78 the step shows.
        {
          id: "deleg:3",
          title: "Delegation ruled out",
          what: "Delegations covered 73 entries; 5 had none.",
          meaning: "It does not apply.",
        },
        // A listed step: its text stays the list, and it gets no comparison it did not have.
        {
          id: "checked:4",
          title: "Automated checks completed",
          what: "Many checks.",
          meaning: "A legitimate review does this too.",
        },
      ],
      seen,
    ),
    "test-model",
    body,
  );
  expect(out.steps.map((s) => s.id)).toEqual(["did:0", "checked:4"]);
  expect(out.steps[1]).toMatchObject({ what: "", meaning: "" });
  const sent = JSON.parse((seen[0]!.contents[0]!.parts[0] as { text: string }).text);
  expect(sent.steps[0].lane).toBe("departs from what a legitimate case looks like");
});
