/// <reference types="bun" />
import { expect, test } from "bun:test";
import { type PersonFlag, type WbCaseCard } from "@audit-clue/contracts";
import { analystPeople, type ConfirmedPerson } from "./analyst-people.ts";

function card(person_id: string, overrides: Partial<WbCaseCard> = {}): WbCaseCard {
  return {
    person_id,
    case_id: `file/${person_id}`,
    name: "Example employee",
    state: "lead",
    strength: "indication",
    conclusion: null,
    decided: null,
    reason: "A test finding",
    amount: "100",
    ...overrides,
  };
}

function confirmed(person_id: string): ConfirmedPerson {
  return {
    person_id,
    name: "Example employee",
    title: "Test role",
    explanation_tags: ["Test explanation"],
    entries: [{ tx_id: "test-entry", source: "Test journal" }],
    submitted_reasoning: ["Reviewed the test entry."],
  };
}

const warnings: PersonFlag[] = ["first", "second"].map((criterion) => ({
  criterion,
  counts: true,
  tag: criterion,
  titles: [criterion],
}));

test("dataset investigations without checker results retain the independent ranking and remaining cases", () => {
  const proven = card("p1", { strength: "proven" });
  const ranked = card("p2");
  const remaining = card("p3");
  const result = analystPeople([remaining, proven, ranked], new Map([["p2", warnings]]), []);
  expect(result.primary.map((row) => row.card)).toEqual([ranked, proven]);
  expect(result.others.map((row) => row.card)).toEqual([remaining]);
  expect(result.detectedCount).toBe(2);
  expect(result.primary.every((row) => row.confirmed === undefined)).toBe(true);
});

test("each person appears once with both sources, including unranked and cardless checker confirmations", () => {
  const ranked = card("ranked", { state: "supported" });
  const lowerCardForSamePerson = card("ranked", { case_id: "other file" });
  const secondary = card("secondary");
  const ordinary = card("ordinary");
  const checked = confirmed("ranked");
  const checkedSecondary = confirmed("secondary");
  const noCard = confirmed("no/card");
  const { primary, others, detectedCount, detectedConfirmedCount } = analystPeople(
    [lowerCardForSamePerson, secondary, ordinary, ranked, ordinary],
    new Map(),
    [noCard, checkedSecondary, checked, checked],
  );
  expect(primary.map((row) => row.personId)).toEqual(["ranked", "no/card", "secondary"]);
  expect(primary[0]).toEqual({
    personId: "ranked",
    card: ranked,
    confirmed: checked,
    href: "/app/cases/file%2Franked",
  });
  expect(primary[1]).toEqual({ personId: "no/card", confirmed: noCard, href: "/app/rules/people/no%2Fcard" });
  expect(primary[2]?.card).toBe(secondary);
  expect(primary[2]?.confirmed).toBe(checkedSecondary);
  expect(others.map((row) => row.personId)).toEqual(["ordinary"]);
  expect(detectedCount).toBe(1);
  expect(detectedConfirmedCount).toBe(1);
});

test("missing tests keep known case links and confirmations without publishing partial detections", () => {
  const matched = card("matched");
  const proven = card("undisplayed", { strength: "proven" });
  const check = confirmed("matched");
  const result = analystPeople([matched, proven], undefined, [check]);
  expect(result.primary).toEqual([
    { personId: "matched", card: matched, confirmed: check, href: "/app/cases/file%2Fmatched" },
  ]);
  expect(result.others).toEqual([]);
  expect(result.detectedCount).toBe(0);
  expect(analystPeople([], undefined, [])).toEqual({
    primary: [],
    others: [],
    detectedCount: 0,
    detectedConfirmedCount: 0,
  });
});
