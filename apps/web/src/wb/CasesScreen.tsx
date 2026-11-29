/**
 * Cases: an overview of every case (↑ ↓, Enter), and one page per case with breadcrumbs, back, previous and next,
 * the case file and its evidence docked next to it (← → move between cases, Backspace goes back).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { z } from "zod";
import { AnimatePresence, motion } from "motion/react";
import {
  AccusationDraft,
  flagsByPerson,
  orderedCases,
  PracticeResultsResponse,
  type WbCaseCard,
  WbCaseCard as WbCaseCardSchema,
  WbProgress,
  WbTest,
} from "@audit-clue/contracts";
import { MOVE, Reveal, rowExit } from "../motion.tsx";
import { useWb } from "./data.tsx";
import { DrawerContent, useDrawer } from "./drawer.tsx";
import { AuditReplay } from "./replay.tsx";
import { CaseNarrative } from "./CaseNarrative.tsx";
import { AccusationsLine, CaseAccusation, CaseAround, useAccusationStates } from "./CaseAccusation.tsx";
import { caseShown, leaveCase } from "./morph.ts";
import { AnalystDatasets } from "./AnalystDatasets.tsx";
import { parseSyntheticCaseId, SyntheticCase } from "./SyntheticCase.tsx";
import { PracticeEvaluation } from "./PracticeEvaluation.tsx";
import { analystPeople, type AnalystPerson } from "./analyst-people.ts";
import { AnalystColumnLabels, AnalystPersonRow } from "./AnalystPersonRow.tsx";
import { n } from "./format.ts";
import { TagLegend } from "./tags.tsx";
import { Btn, ErrorLine, PageWorking, useWide } from "./ui.tsx";
import { CARD_FRAME } from "../page.ts";

const Cards = z.array(WbCaseCardSchema);
const Drafts = z.array(AccusationDraft);
const Tests = z.array(WbTest);

// ---- overview -------------------------------------------------------------------------------------

const KEY =
  "min-w-[22px] rounded-md border border-line-2 border-b-2 bg-panel px-1.5 py-0.5 text-center font-sans text-[11px] font-medium text-ink-2";

/** Ranked investigation leads and checker evidence share one row per person. */
/**
 * The efficiency line under the Analyst heading (a judging criterion): requests spent of the budget, people proven,
 * requests per proven person, and the way to the requests.
 */
function Efficiency({ progress: p }: { progress: WbProgress }) {
  const per = p.proven_people ? p.requests_used / p.proven_people : null;
  return (
    <p className="-mt-3 mb-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-ink-2">
      <span>
        <span className="num font-medium text-ink">{n(p.requests_used)}</span> of{" "}
        <span className="num">{n(p.request_budget)}</span> requests used
      </span>
      <span aria-hidden className="text-faint">
        ·
      </span>
      <span>
        <span className="num font-medium text-ink">{n(p.proven_people)}</span>{" "}
        {p.proven_people === 1 ? "person" : "people"} proven
      </span>
      {per !== null && (
        <>
          <span aria-hidden className="text-faint">
            ·
          </span>
          <span>
            <span className="num font-medium text-ink">{per.toFixed(per % 1 ? 1 : 0)}</span>{" "}
            {per === 1 ? "request" : "requests"} per proven person
          </span>
        </>
      )}
      <Link to="/app/requests" className="ml-1 font-medium text-accent hover:underline">
        Requests →
      </Link>
    </p>
  );
}

function CasesOverview({ dataset }: { dataset?: string }) {
  const navigate = useNavigate();
  const cards = useWb("/api/wb/cases", Cards);
  const practice = useWb(
    !dataset || dataset === "practice" ? "/api/wb/practice-results" : null,
    PracticeResultsResponse,
  );
  const isPractice = dataset === "practice" || (!dataset && !!practice.data);
  const reference = isPractice ? practice.data : null;
  const progress = useWb("/api/wb/progress", WbProgress);
  const tests = useWb("/api/wb/tests", Tests);
  const flagsOf = useMemo(() => tests.data && flagsByPerson(tests.data), [tests.data]);
  const { primary, others, detectedCount, detectedConfirmedCount } = useMemo(
    () => analystPeople(cards.data ?? [], flagsOf, reference?.people ?? []),
    [cards.data, flagsOf, reference],
  );
  const [showAll, setShowAll] = useState(false);
  const visible = useMemo(() => (showAll ? [...primary, ...others] : primary), [showAll, primary, others]);
  const [selectedId, select] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return; // ⌘K stays Jump
      if (
        (e.target as HTMLElement).closest(
          "input, textarea, select, a, summary, button, [contenteditable], [role=dialog]",
        )
      )
        return;
      const step = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 }[e.key];
      const index = visible.findIndex((person) => person.personId === selectedId);
      if (step) {
        e.preventDefault();
        const next = Math.min(Math.max(index + step, 0), visible.length - 1);
        select(visible[next]?.personId ?? null);
      }
      if (e.key === "Enter" && visible[index]) void navigate(visible[index].href);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, selectedId, navigate]);
  const loading = cards.loading || tests.loading || practice.loading;
  const p = progress.data;
  // Rows glide when a decision re-sorts the list and fold away when someone leaves it; J/K only moves the selection.
  const accusations = useAccusationStates();
  const row = (person: AnalystPerson) => (
    <motion.div key={person.personId} layout="position" transition={MOVE} exit={rowExit}>
      <AnalystPersonRow
        person={person}
        flags={flagsOf?.get(person.personId) ?? []}
        selected={person.personId === selectedId}
        accusation={accusations.get(person.personId) ?? null}
      />
    </motion.div>
  );
  return (
    <>
      {p && <Efficiency progress={p} />}
      {isPractice && (
        <PracticeEvaluation
          result={practice.data}
          error={practice.error}
          detection={
            cards.data && tests.data ? { matched: detectedConfirmedCount, reported: detectedCount } : undefined
          }
        />
      )}
      <section aria-labelledby="investigation-findings">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="investigation-findings" className="text-[21px] font-semibold tracking-[-0.02em]">
              Investigation findings
            </h2>
            {cards.data && tests.data && (
              <p className="mt-1 max-w-[640px] text-[14px] text-muted">
                {n(detectedCount)} investigation {detectedCount === 1 ? "lead" : "leads"} based on independent warning
                signs, documentary proof, or an auditor’s decision.
                {p && (
                  <>
                    {" "}
                    Scanned {n(p.ledger_lines)} ledger lines and {n(p.record_files)} record files.
                  </>
                )}
              </p>
            )}
          </div>
          <div className="flex items-center gap-4">
            <p
              className="hidden items-center gap-1.5 text-[12px] text-muted md:flex"
              aria-label="J and K move, Enter opens"
            >
              <kbd className={KEY}>J</kbd>
              <kbd className={KEY}>K</kbd>
              <span className="mr-2">move</span>
              <kbd className={KEY}>Enter</kbd>
              <span>opens</span>
            </p>
          </div>
        </div>
        {cards.error && <ErrorLine error={cards.error} />}
        {tests.error && <ErrorLine error={tests.error} />}
        <div className="mt-6 text-[12px] text-muted">
          <TagLegend />
        </div>
        <div className="mt-3 border-t border-line">
          <AnalystColumnLabels />
          <AnimatePresence initial={false}>{primary.map(row)}</AnimatePresence>
          {!primary.length && loading && <PageWorking>Loading investigation findings…</PageWorking>}
          {!primary.length && !loading && cards.data && tests.data && (
            <p className="px-4 py-6 text-[14px] text-muted">No investigation leads meet the evidence threshold yet.</p>
          )}
        </div>
        {others.length > 0 && (
          <section className="mt-6" aria-label="Also flagged">
            <button
              type="button"
              aria-expanded={showAll}
              onClick={() => setShowAll((v) => !v)}
              className="px-4 text-[13px] font-medium text-accent hover:underline"
            >
              {showAll ? "Hide" : "Show"} the other {n(others.length)} flagged{" "}
              {others.length === 1 ? "person" : "people"}
            </button>
            <Reveal show={showAll}>
              <div className="mt-2 border-t border-line opacity-80">
                <AnimatePresence initial={false}>{others.map(row)}</AnimatePresence>
              </div>
            </Reveal>
          </section>
        )}
        <AccusationsLine />
      </section>
    </>
  );
}

// ---- the screen -----------------------------------------------------------------------------------

/**
 * A case on its own page: breadcrumbs and back, how the audit was done, the accusation with its proof, and the
 * evidence docked next to it. Everything explains back to the records from here.
 */
function CaseDetail({ caseId, list }: { caseId: string; list: WbCaseCard[] }) {
  const wide = useWide();
  const navigate = useNavigate();
  const dir = (useLocation().state as { dir?: "prev" | "next" } | null)?.dir;
  const { setDocked, close } = useDrawer();
  const i = list.findIndex((c) => c.case_id === caseId);
  // A person found from documents alone (no ledger red flag) has no case card, only an accusation.
  const personId = list[i]?.person_id ?? caseId.replace(/^c-/, "");
  const prev = i > 0 ? list[i - 1] : undefined;
  const next = i >= 0 ? list[i + 1] : undefined;
  const drafts = useWb("/api/drafts", Drafts);
  const name = list[i]?.name ?? drafts.data?.find((d) => d.person_id === personId)?.name ?? "Case";

  useEffect(() => {
    setDocked(true);
    // Leaving the page closes its evidence, so it does not float over the next screen.
    return () => {
      setDocked(false);
      close();
    };
  }, [setDocked, close]);
  // A clicked row's card grows into this one, which waits hidden until it lands; leaving to the list hands the card
  // back to its row (morph.ts). Before paint, so the page never flashes ahead of the card.
  const cardRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (cardRef.current) caseShown(caseId, cardRef.current);
    return () => leaveCase(caseId);
  }, [caseId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      if (e.key === "ArrowLeft" && prev) void navigate(`/app/cases/${prev.case_id}`);
      if (e.key === "ArrowRight" && next) void navigate(`/app/cases/${next.case_id}`);
      if (e.key === "Backspace") void navigate("/app/cases");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, navigate]);

  return (
    // One big card, 12px in from the window on every side (Shell lowers the pill to sit 12px inside its top edge);
    // its white header reaches up behind the pill, so the breadcrumb sits 12px under it.
    <div
      ref={cardRef}
      className={`${CARD_FRAME} mb-3 -mt-[62px] flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-panel ${dir === "next" ? "wb-page-next" : dir === "prev" ? "wb-page-prev" : ""}`}
    >
      <nav
        aria-label="Breadcrumb"
        className="flex items-center gap-2 border-b border-line bg-panel px-4 pb-2.5 pt-[74px] text-[14px] md:gap-3 md:px-8"
      >
        <Link
          to="/app/cases"
          className="text-[18px] leading-none text-muted hover:text-ink"
          aria-label="Back to Analyst"
        >
          ←
        </Link>
        <Link to="/app/cases" className="hidden text-muted hover:text-ink sm:inline">
          Analyst
        </Link>
        <span className="hidden text-faint sm:inline">/</span>
        <span className="min-w-0 truncate font-medium">{name}</span>
        {i >= 0 && (
          <span className="num hidden whitespace-nowrap text-[12px] text-faint sm:inline">
            {i + 1} of {list.length}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1.5">
          <Btn
            size="sm"
            disabled={!prev}
            onClick={() => prev && void navigate(`/app/cases/${prev.case_id}`, { state: { dir: "prev" } })}
          >
            ‹<span className="hidden md:inline"> Previous</span>
          </Btn>
          <Btn
            size="sm"
            disabled={!next}
            onClick={() => next && void navigate(`/app/cases/${next.case_id}`, { state: { dir: "next" } })}
          >
            <span className="hidden md:inline">Next </span>›
          </Btn>
        </span>
      </nav>
      <div className={`grid min-h-0 flex-1 ${wide ? "grid-cols-[minmax(0,1fr)_minmax(380px,40%)]" : "grid-cols-1"}`}>
        <div className="min-h-0 overflow-y-auto bg-panel px-4 py-5 md:px-10 md:py-7">
          <div className="mx-auto max-w-[760px]">
            {i >= 0 && <CaseNarrative caseId={caseId} />}
            {i >= 0 && <AuditReplay caseId={caseId} />}
            <div className={i >= 0 ? "mt-10" : ""}>
              <CaseAccusation personId={personId} />
              <div className="mt-6">
                <CaseAround personId={personId} />
              </div>
            </div>
          </div>
        </div>
        {wide && (
          <aside className="flex min-h-0 flex-col overflow-hidden border-l border-line bg-panel" aria-label="Evidence">
            <div className="min-h-0 flex-1">
              <DrawerContent docked />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

function LiveCaseDetail({ caseId }: { caseId: string }) {
  const cards = useWb("/api/wb/cases", Cards);
  const list = useMemo(() => orderedCases(cards.data ?? []), [cards.data]);
  if (cards.error) return <ErrorLine error={cards.error} />;
  if (!cards.data) return <PageWorking>Weighing the test results into cases…</PageWorking>;
  return <CaseDetail key={caseId} caseId={caseId} list={list} />;
}

export function CasesScreen() {
  const { caseId } = useParams();
  // A synthetic company's person opens the same kind of case card (x-<company>~<person>).
  if (caseId && parseSyntheticCaseId(caseId)) return <SyntheticCase key={caseId} caseId={caseId} />;
  if (caseId) return <LiveCaseDetail caseId={caseId} />;
  return <AnalystDatasets>{(dataset) => <CasesOverview dataset={dataset} />}</AnalystDatasets>;
}
