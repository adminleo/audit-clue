/// <reference types="bun" />
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import type { PersonFlag, WbCaseCard } from "@audit-clue/contracts";
import { AnalystPersonRow } from "./AnalystPersonRow.tsx";
import type { AnalystPerson, ConfirmedPerson } from "./analyst-people.ts";

const card: WbCaseCard = {
  case_id: "case-1",
  person_id: "p1",
  name: "Test Auditor",
  reason: "Supporting documents",
  strength: "proven",
  state: "lead",
  amount: "0",
  conclusion: null,
  decided: null,
};
const confirmed: ConfirmedPerson = {
  person_id: card.person_id,
  name: card.name,
  title: "Bookkeeper",
  explanation_tags: ["Self-approved", "Bank redirect"],
  entries: [{ tx_id: "GJ-001", source: "General" }],
  submitted_reasoning: ["The payment was redirected."],
};
const rating = { person_id: "p1", score: 87, reason: "Approved her own payments to an off-list payee." };
const rendered = (person: AnalystPerson, flags: PersonFlag[] = []) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <AnalystPersonRow person={person} flags={flags} selected={false} suspicion={rating} />
    </MemoryRouter>,
  );

test("one case link combines colored findings, both sources for a shared label, and a separate evidence disclosure", () => {
  const html = rendered({ card, confirmed, personId: card.person_id, href: "/app/cases/case-1" }, [
    { criterion: "self-approved", tag: "Self-approved", counts: true, titles: ["Invoice checks"] },
  ]);
  expect(html.match(/>Self-approved</g)).toHaveLength(1);
  expect(html).toContain("Invoice checks · Also cited in the team submission");
  expect(html).toContain("bg-blue-100");
  expect(html).toContain(">Bank redirect<");
  expect(html).toContain("bg-violet-100");
  expect(html).toContain("Checker-confirmed fraud");
  expect(html).toContain(">87<");
  expect(html).toContain("AI rating 87/100 · Approved her own payments to an off-list payee.");
  expect(html).toContain(">Bookkeeper<");
  expect(html.indexOf("</a>")).toBeLessThan(html.indexOf("<details"));
  expect(html).toContain('href="/app/entry/GJ-001"');
  expect(html).toContain("The payment was redirected.");
});

test("a high AI rating alone cannot confer confirmation, and a checker-only row keeps its profile and ledger links", () => {
  const onlyCase = rendered({ card, personId: card.person_id, href: "/app/cases/case-1" });
  expect(onlyCase).toContain(">87<");
  expect(onlyCase).not.toContain("Checker-confirmed");
  const onlyConfirmation = rendered({
    confirmed: { ...confirmed, submitted_reasoning: [] },
    personId: card.person_id,
    href: "/app/rules/people/p1",
  });
  expect(onlyConfirmation).toContain('href="/app/rules/people/p1"');
  expect(onlyConfirmation).toContain('href="/app/entry/GJ-001"');
  expect(onlyConfirmation).not.toContain(">87<");
});

test("a row shows its accusation when one is drafted, and no reason line beside the tags", () => {
  const withReason = { ...card, reason: "Account exec · Jan pay 24×", amount: "194212" };
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <AnalystPersonRow
        person={{ card: withReason, personId: card.person_id, href: "/app/cases/case-1" }}
        flags={[{ criterion: "pay", tag: "Pay spike", counts: true, titles: ["Pay far above"] }]}
        selected={false}
        suspicion="working"
        accusation="proven"
      />
    </MemoryRouter>,
  );
  // The warning-sign tags (explained by the legend) say why the person is there; the case's reason is not repeated.
  expect(html).not.toContain("Account exec · Jan pay 24×");
  expect(html).toContain("Accusation · proven");
});
