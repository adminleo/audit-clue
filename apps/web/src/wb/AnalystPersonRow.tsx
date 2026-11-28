import { useEffect, useRef } from "react";
import { Link } from "react-router";
import type { PersonFlag } from "@audit-clue/contracts";
import type { AnalystPerson, ConfirmedPerson } from "./analyst-people.ts";
import { CriterionTag, ExplanationTag } from "./tags.tsx";
import { decidedTitle, Dots, STRENGTH_LABEL } from "./ui.tsx";
import { openCase, rowShown } from "./morph.ts";
import { usd } from "./format.ts";

/** An accusation's state on a row: the proof verdict, or "drafted" before the proof is checked. */
export type RowAccusation = "proven" | "strong" | "insufficient" | "drafted";
const ACCUSATION: Record<RowAccusation, { word: string; tone: string }> = {
  proven: { word: "Accusation · proven", tone: "bg-checked-soft text-checked" },
  strong: { word: "Accusation · strong, not proven", tone: "bg-open-soft text-open" },
  insufficient: { word: "Accusation · not enough yet", tone: "bg-fraud-soft text-fraud" },
  drafted: { word: "Accusation drafted", tone: "bg-bg text-ink-2" },
};

/**
 * Why this person is on the list, in one plain line: the case's own reason ("Finance manager · 82 unlisted payees ·
 * $1.6M"), with the money at stake added when the reason does not already say it.
 */
export function reasonLine(card: { reason: string; amount: string }): string {
  const money = Number(card.amount);
  return /\$/.test(card.reason) || !money ? card.reason : `${card.reason} · ${usd(money)} at stake`;
}

const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto_12px] gap-x-3 gap-y-2 px-3 md:grid-cols-[minmax(155px,1fr)_minmax(0,2fr)_110px_12px] md:gap-x-5 md:px-4";

export function AnalystColumnLabels() {
  return (
    <div
      className={`${ROW_GRID} hidden border-b border-line py-2 text-[12px] font-medium text-muted md:grid`}
      aria-hidden
    >
      <span>Person</span>
      <span>Warning signs and explanations</span>
      <span>Evidence</span>
    </div>
  );
}

function TeamSubmission({ person }: { person: ConfirmedPerson }) {
  const { entries, submitted_reasoning: notes } = person;
  if (!entries.length && !notes.length) return null;
  const sources = [...new Set(entries.map((entry) => entry.source))];
  return (
    <details className="px-3 pb-3 text-sm md:px-4">
      <summary className="w-fit cursor-pointer text-ink-2">
        Team submission · {entries.length} cited ledger {entries.length === 1 ? "entry" : "entries"}
        {sources.length > 0 && <span className="ml-2 text-xs text-muted">Ledger sources · {sources.join(", ")}</span>}
      </summary>
      {entries.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
          {entries.map((entry) => (
            <li key={entry.tx_id}>
              <Link to={`/app/entry/${encodeURIComponent(entry.tx_id)}`} className="text-accent hover:underline">
                {entry.tx_id}
              </Link>
              <span className="ml-1 text-muted">{entry.source}</span>
            </li>
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <>
          <h3 className="mt-3 font-semibold">Team’s submitted reasoning</h3>
          {notes.map((note) => (
            <p key={note} className="mt-1 text-ink-2">
              {note}
            </p>
          ))}
        </>
      )}
    </details>
  );
}

export function AnalystPersonRow({
  person,
  flags,
  selected,
  accusation = null,
}: {
  person: AnalystPerson;
  flags: readonly PersonFlag[];
  selected: boolean;
  /** This person's accusation, if one is drafted. */
  accusation?: RowAccusation | null;
}) {
  const { card, confirmed } = person;
  const name = card?.name ?? confirmed?.name ?? person.personId;
  const fraud = card?.state === "concluded" && card.conclusion === "fraud";
  const isMain = (f: PersonFlag) => card?.reason.includes(f.tag) || f.titles.some((t) => card?.reason.includes(t));
  const warnings = [...flags].sort(
    (a, b) => Number(b.counts) - Number(a.counts) || Number(isMain(b)) - Number(isMain(a)),
  );
  const warningLabels = new Set(warnings.map((flag) => flag.tag));
  const teamLabels = new Set(confirmed?.explanation_tags);
  const explanations = [...teamLabels].filter((label) => !warningLabels.has(label));
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  // Coming back from this person's case: the case card shrinks into this row (morph.ts).
  const caseId = card?.case_id;
  useEffect(() => {
    if (caseId && ref.current) rowShown(caseId, ref.current);
  }, [caseId]);

  return (
    <div data-analyst-person={person.personId} className={`border-b border-line ${selected ? "bg-panel" : ""}`}>
      <Link
        ref={ref}
        to={person.href}
        data-case-card
        aria-label={name}
        title={card ? decidedTitle(card.decided) : undefined}
        onClick={(e) => {
          // A plain click grows the row into the case card; new-tab clicks and Enter stay instant.
          if (caseId && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey)
            openCase(caseId, e.currentTarget);
        }}
        className={`${ROW_GRID} scroll-mt-[76px] items-start py-3.5 text-left transition hover:bg-panel focus-visible:outline-accent`}
      >
        <span className="col-start-1 row-start-1 min-w-0">
          <span className={`block text-[15px] font-semibold ${fraud ? "text-fraud" : ""}`}>{name}</span>
          {confirmed?.title && <span className="block text-[13px] text-muted">{confirmed.title}</span>}
          {confirmed && (
            <span className="mt-1 block text-[12px] font-semibold text-checked">Checker-confirmed fraud</span>
          )}
        </span>
        <span className="col-span-full row-start-2 grid min-w-0 gap-1.5 md:col-span-1 md:col-start-2 md:row-start-1">
          {warnings.length > 0 && (
            <span role="group" aria-label="Warning signs" className="flex flex-wrap items-center gap-1.5">
              {warnings.map((flag) => (
                <CriterionTag
                  key={flag.criterion}
                  flag={
                    teamLabels.has(flag.tag)
                      ? { ...flag, titles: [...flag.titles, "Also cited in the team submission"] }
                      : flag
                  }
                />
              ))}
            </span>
          )}
          {card?.reason && <span className="text-[13px] text-ink-2">{reasonLine(card)}</span>}
          {accusation && (
            <span className={`w-fit rounded-full px-2 py-0.5 text-[12px] font-medium ${ACCUSATION[accusation].tone}`}>
              {ACCUSATION[accusation].word}
            </span>
          )}
          {explanations.length > 0 && (
            <span role="group" aria-label="Team explanation" className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] text-muted">Team explanation</span>
              {explanations.map((label) => (
                <ExplanationTag key={label} label={label} />
              ))}
            </span>
          )}
        </span>
        {card && (
          <span className="col-start-2 row-start-1 flex items-center gap-2 md:col-start-3">
            <Dots strength={card.strength} />
            <span className="text-[13px] text-ink-2">{STRENGTH_LABEL[card.strength]}</span>
          </span>
        )}
        <span aria-hidden className="col-start-3 row-start-1 text-faint md:col-start-4">
          ›
        </span>
      </Link>
      {confirmed && <TeamSubmission person={confirmed} />}
    </div>
  );
}
