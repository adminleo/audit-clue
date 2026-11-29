import { useEffect, useRef } from "react";
import { Link } from "react-router";
import type { PersonFlag } from "@audit-clue/contracts";
import type { AnalystPerson, ConfirmedPerson } from "./analyst-people.ts";
import { CriterionTag, ExplanationTag } from "./tags.tsx";
import { decidedTitle } from "./ui.tsx";
import { dotsOf, type SuspicionScore } from "./suspicion.ts";
import { openCase, rowShown } from "./morph.ts";

/** An accusation's state on a row: the proof verdict, or "drafted" before the proof is checked. */
export type RowAccusation = "proven" | "strong" | "insufficient" | "drafted";
const ACCUSATION: Record<RowAccusation, { word: string; tone: string }> = {
  proven: { word: "Accusation · proven", tone: "bg-checked-soft text-checked" },
  strong: { word: "Accusation · strong, not proven", tone: "bg-open-soft text-open" },
  insufficient: { word: "Accusation · not enough yet", tone: "bg-fraud-soft text-fraud" },
  drafted: { word: "Accusation drafted", tone: "bg-bg text-ink-2" },
};

/** The AI's rating for this person, or why there is none yet. */
export type RowSuspicion = SuspicionScore | "working" | "off" | "failed";

/** ●●●○○ 62: Gemini's 1–100 rating as five dots and the number; the reason on hover. */
function Suspicion({ value }: { value: RowSuspicion }) {
  if (typeof value === "string")
    return value === "working" ? (
      <span className="inline-flex items-center gap-2" aria-label="AI rating on its way" title="The AI is rating…">
        <span className="inline-flex animate-pulse gap-[3px] motion-reduce:animate-none">
          {[1, 2, 3, 4, 5].map((i) => (
            <span key={i} className="h-[7px] w-[7px] rounded-full bg-line-2" />
          ))}
        </span>
      </span>
    ) : (
      <span className="text-[13px] text-faint" title={value === "off" ? "No AI configured" : "AI rating unavailable"}>
        —
      </span>
    );
  const k = dotsOf(value.score);
  return (
    <span
      className="inline-flex items-center gap-2"
      aria-label={`Suspicion ${value.score} of 100, rated by the AI: ${value.reason}`}
      title={`AI rating ${value.score}/100 · ${value.reason}`}
    >
      <span className="inline-flex gap-[3px]" aria-hidden>
        {[1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={`h-[7px] w-[7px] rounded-full ${i <= k ? "bg-ink-2" : "border border-faint"}`} />
        ))}
      </span>
      <span aria-hidden className="num w-7 text-right text-[13px] font-medium tabular-nums text-ink-2">
        {value.score}
      </span>
    </span>
  );
}

export const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto_12px] gap-x-3 gap-y-2 px-3 md:grid-cols-[minmax(155px,1fr)_minmax(0,2fr)_110px_12px] md:gap-x-5 md:px-4";

export function AnalystColumnLabels() {
  return (
    <div
      className={`${ROW_GRID} hidden border-b border-line py-2 text-[12px] font-medium text-muted md:grid`}
      aria-hidden
    >
      <span>Person</span>
      <span>Warning signs and explanations</span>
      <span>Suspicion</span>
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
  viewed = false,
  suspicion,
}: {
  person: AnalystPerson;
  flags: readonly PersonFlag[];
  selected: boolean;
  /** This person's accusation, if one is drafted. */
  accusation?: RowAccusation | null;
  /** This browser already opened the person's case: the row gets a faint tint. */
  viewed?: boolean;
  suspicion: RowSuspicion;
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
    <div
      data-analyst-person={person.personId}
      data-viewed={viewed || undefined}
      className={`border-b border-line ${selected ? "bg-panel" : viewed ? "bg-ink/[0.035]" : ""}`}
    >
      <Link
        ref={ref}
        to={person.href}
        data-case-card
        aria-label={name}
        title={viewed ? "Opened before" : card ? decidedTitle(card.decided) : undefined}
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
            <Suspicion value={suspicion} />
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
