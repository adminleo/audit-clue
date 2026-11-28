import {
  detectedCases,
  orderedCases,
  type PersonFlag,
  type PracticeResultsResponse,
  type WbCaseCard,
} from "@audit-clue/contracts";

export type ConfirmedPerson = NonNullable<PracticeResultsResponse>["people"][number];
export type AnalystPerson = {
  personId: string;
  card?: WbCaseCard;
  confirmed?: ConfirmedPerson;
  href: string;
};

function casePerson(card: WbCaseCard): AnalystPerson {
  return { personId: card.person_id, card, href: `/app/cases/${encodeURIComponent(card.case_id)}` };
}

export function analystPeople(
  cards: readonly WbCaseCard[],
  flags: Map<string, PersonFlag[]> | undefined,
  confirmations: readonly ConfirmedPerson[],
) {
  const primary = new Map<string, AnalystPerson>();
  const others = new Map<string, AnalystPerson>();
  for (const card of flags ? detectedCases(cards, flags) : []) {
    if (!primary.has(card.person_id)) primary.set(card.person_id, casePerson(card));
  }
  const detectedCount = primary.size;
  const detectedConfirmedCount = new Set(confirmations.map((p) => p.person_id).filter((id) => primary.has(id))).size;
  for (const card of orderedCases(cards)) {
    if (!primary.has(card.person_id) && !others.has(card.person_id)) others.set(card.person_id, casePerson(card));
  }

  // Attach the checker result without changing the independent ranking. Confirmed people
  // outside that ranking follow it in checker order, including those with no case file.
  for (const confirmed of confirmations) {
    const id = confirmed.person_id;
    const row: AnalystPerson = primary.get(id) ??
      others.get(id) ?? {
        personId: id,
        href: `/app/rules/people/${encodeURIComponent(id)}`,
      };
    row.confirmed ??= confirmed;
    primary.set(id, row);
    others.delete(id);
  }
  return {
    primary: [...primary.values()],
    others: flags ? [...others.values()] : [],
    detectedCount,
    detectedConfirmedCount,
  };
}
