import { expect, test } from "bun:test";
import type { GenerateRequest, Model } from "./model.ts";
import { type TrailBody, wordTrail } from "./trail.ts";

type In = TrailBody["steps"][number];
const step = (s: Omit<In, "items"> & { items?: In["items"] }): In => ({ items: [], ...s });

const body: TrailBody = {
  case_id: "case-test",
  person: "Ada Example",
  role: "Accountant · Finance",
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
      what: "342 of 342 payments checked; 20 declared interests read",
      meaning: "",
      items: [
        { id: "done:0", text: "342 of 342 payments checked" },
        { id: "done:1", text: "20 declared interests read" },
      ],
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
          title: "Ada paid a firm that is not an approved supplier",
          what: "She made five payments to one firm.",
          meaning: "An honest colleague would not.",
          items: [],
        },
        // Invents an amount the step never had.
        {
          id: "gain:1",
          title: "No sign Ada gained",
          what: "Nothing found, about $2,000 checked.",
          meaning: "Like an honest colleague.",
          items: [],
        },
        // Judges the person.
        {
          id: "tax:2",
          title: "Not a tax payment",
          what: "The payee is no tax authority, so this is fraud.",
          meaning: "No innocent reason.",
          items: [],
        },
        // Drops the 78 the step shows.
        {
          id: "deleg:3",
          title: "No permission to approve",
          what: "Permissions covered 73 entries; 5 had none.",
          meaning: "It does not apply.",
          items: [],
        },
        // A list step: no text, no invented comparison; each item kept or dropped on its own (done:1 drops its 20).
        {
          id: "checked:4",
          title: "The software ran its routine checks",
          what: "Many checks.",
          meaning: "An honest review does this too.",
          items: [
            { id: "done:0", text: "All 342 of 342 payments were compared with the approved supplier list." },
            { id: "done:1", text: "The declared interests were read." },
          ],
        },
      ],
      seen,
    ),
    "test-model",
    body,
  );
  expect(out.steps.map((s) => s.id)).toEqual(["did:0", "checked:4"]);
  expect(out.steps[1]).toMatchObject({ what: "", meaning: "", items: [{ id: "done:0" }] });
  const sent = JSON.parse((seen[0]!.contents[0]!.parts[0] as { text: string }).text);
  expect(sent.steps[0].lane).toBe("here the person differs from an honest colleague in the same job");
  expect(sent.job).toBe("Accountant · Finance");
});
