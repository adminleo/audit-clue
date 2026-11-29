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
  WbRequests,
  WbTest,
} from "@audit-clue/contracts";
import { ENTER, MOVE, rowExit } from "../motion.tsx";
import { useSessionOptional } from "../session.tsx";
import { useUndo, useWb } from "./data.tsx";
import { DrawerContent, useDrawer } from "./drawer.tsx";
import { AuditReplay } from "./replay.tsx";
import { RequestCard } from "./request.tsx";
import { AccusationsLine, CaseAccusation, CaseAround, SendVerdict, useAccusationStates } from "./CaseAccusation.tsx";
import { caseShown, leaveCase } from "./morph.ts";
import { AnalystDatasets } from "./AnalystDatasets.tsx";
import { parseSyntheticCaseId, SyntheticCase } from "./SyntheticCase.tsx";
import { analystPeople, type AnalystPerson } from "./analyst-people.ts";
import { AnalystColumnLabels, AnalystPersonRow, type RowSuspicion } from "./AnalystPersonRow.tsx";
import { bySuspicion, markViewed, useSuspicion, useViewedCases } from "./suspicion.ts";
import { TagLegend } from "./tags.tsx";
import { Btn, ErrorLine, PageWorking, useWide } from "./ui.tsx";
import { CARD_FRAME } from "../page.ts";

const Cards = z.array(WbCaseCardSchema);
const Drafts = z.array(AccusationDraft);
const Tests = z.array(WbTest);

// ---- overview -------------------------------------------------------------------------------------

/**
 * Every suspect, one row per person, most suspicious first: Gemini's 1–100 rating sets the order once it is ready
 * (suspicion.ts); until then, or without Gemini, the rule-based order (independent warning signs first) stands.
 */
function CasesOverview({ dataset }: { dataset?: string }) {
  const navigate = useNavigate();
  const cards = useWb("/api/wb/cases", Cards);
  const practice = useWb(
    !dataset || dataset === "practice" ? "/api/wb/practice-results" : null,
    PracticeResultsResponse,
  );
  const isPractice = dataset === "practice" || (!dataset && !!practice.data);
  const reference = isPractice ? practice.data : null;
  const tests = useWb("/api/wb/tests", Tests);
  const flagsOf = useMemo(() => tests.data && flagsByPerson(tests.data), [tests.data]);
  const { primary, others } = useMemo(
    () => analystPeople(cards.data ?? [], flagsOf, reference?.people ?? []),
    [cards.data, flagsOf, reference],
  );
  const suspicion = useSuspicion(!!cards.data);
  const scores = useMemo(() => new Map((suspicion?.scores ?? []).map((s) => [s.person_id, s] as const)), [suspicion]);
  const viewed = useViewedCases();
  // While Gemini is still rating, only the people it has rated so far are listed, most suspicious first, and each new
  // one slides into its place. Once it is done (or off, or failed) everyone is listed; the unrated keep the rule order.
  const rating = !suspicion || suspicion.status === "working";
  const visible = useMemo(() => {
    // Cleared people, and those concluded as not fraud, are no longer suspects.
    const suspects = [...primary, ...others].filter(
      (p) =>
        !p.card || (p.card.state !== "cleared" && !(p.card.state === "concluded" && p.card.conclusion !== "fraud")),
    );
    const ranked = bySuspicion(suspects, new Map([...scores].map(([id, s]) => [id, s.score])));
    return rating ? ranked.filter((p) => scores.has(p.personId)) : ranked;
  }, [primary, others, scores, rating]);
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
  // Rows glide when a decision re-sorts the list and fold away when someone leaves it; J/K only moves the selection.
  const accusations = useAccusationStates();
  const ratingOf = (person: AnalystPerson): RowSuspicion => {
    const s = scores.get(person.personId);
    if (s) return s;
    if (!suspicion || suspicion.status === "working") return "working";
    return suspicion.status === "off" ? "off" : "failed";
  };
  const row = (person: AnalystPerson) => (
    <motion.div
      key={person.personId}
      layout="position"
      // A rating that just arrived: the row eases in where it ranks (present on the first render: no entrance).
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0, transition: ENTER }}
      transition={MOVE}
      exit={rowExit}
    >
      <AnalystPersonRow
        person={person}
        flags={flagsOf?.get(person.personId) ?? []}
        selected={person.personId === selectedId}
        viewed={!!person.card && viewed.has(person.card.case_id)}
        suspicion={ratingOf(person)}
        accusation={accusations.get(person.personId) ?? null}
      />
    </motion.div>
  );
  return (
    <>
      <section aria-label="Investigation findings">
        {cards.error && <ErrorLine error={cards.error} />}
        {tests.error && <ErrorLine error={tests.error} />}
        {suspicion?.status === "failed" && (
          <p className="mt-4 text-[13px] text-muted">
            The AI rating is unavailable{suspicion.error ? ` (${suspicion.error})` : ""}; the list keeps the rule-based
            order.
          </p>
        )}
        {/* The rating's progress sits above the list, beside the legend, so it stays put while rows arrive. */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[12px] text-muted">
          <TagLegend />
          {cards.data && rating && (
            <span aria-live="polite" className="inline-flex items-center gap-2 tabular-nums">
              <span className="relative h-1 w-20 overflow-hidden rounded-full bg-line" aria-hidden>
                <motion.span
                  className="absolute inset-y-0 left-0 rounded-full bg-ink-2"
                  initial={false}
                  animate={{ width: `${suspicion?.total ? (scores.size / suspicion.total) * 100 : 4}%` }}
                  transition={MOVE}
                />
              </span>
              {suspicion?.total
                ? `Gemini is rating suspects · ${scores.size} of ${suspicion.total}`
                : "Gemini is rating suspects"}
            </span>
          )}
          {suspicion?.status === "ready" && suspicion.scores.length > 0 && (
            <span title={suspicion.model ? `Rated by ${suspicion.model}` : undefined}>
              Ordered by Gemini’s suspicion rating
            </span>
          )}
        </div>
        <div className="mt-3 border-t border-line">
          <AnalystColumnLabels />
          <AnimatePresence initial={false}>{visible.map(row)}</AnimatePresence>
          {/* Cases first (a big ledger takes a while to weigh); the rating starts once they are in. */}
          {!visible.length && !cards.data && !cards.error && <PageWorking>Loading investigation findings…</PageWorking>}
          {!visible.length && !rating && !loading && cards.data && tests.data && (
            <p className="px-4 py-6 text-[14px] text-muted">No suspects yet.</p>
          )}
        </div>
        <AccusationsLine />
        <SchemeRequests />
      </section>
    </>
  );
}

/**
 * Scheme-first PBC requests (supplier or employee record with no named person yet): rendered with the same
 * Approve / Reject controls as person cases so nothing waits off-screen. Hidden when none exist.
 */
function SchemeRequests() {
  const session = useSessionOptional();
  const canApprove = !session || session.user.role === "admin" || session.user.role === "auditor";
  const undo = useUndo();
  const requests = useWb("/api/wb/requests", WbRequests);
  const plan = requests.data;
  if (!plan) return null;
  const open = plan.suggestions.filter((s) => s.settles.length === 0 && s.status === "suggested");
  const rejected = plan.suggestions.filter((s) => s.settles.length === 0 && s.status === "skipped");
  if (!open.length && !rejected.length) return null;
  return (
    <section className="mt-10" aria-label="Scheme document requests">
      <h2 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">
        Scheme document requests · {open.length} open
      </h2>
      <p className="mt-1 text-[13px] text-muted">
        Schemes detected on a supplier or employee record where no person is named in the ledger yet. Each request needs
        explicit approval before any unit is spent.
      </p>
      <div className="mt-2 space-y-2">
        {open.map((s) => (
          <RequestCard key={s.suggestion_id} s={s} plan={plan} />
        ))}
      </div>
      {rejected.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-y border-line text-[13px] text-ink-2">
          {rejected.map((s) => (
            <li key={s.suggestion_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                Rejected <span className="font-medium text-ink">{s.purpose}</span>
                {s.decided && (
                  <span className="text-muted">
                    {" "}
                    · by {s.decided.by}
                    {s.decided.reason ? ` (“${s.decided.reason}”)` : ""} · 0 units spent
                  </span>
                )}
              </span>
              {canApprove && s.decided?.decision_id && (
                <Btn
                  size="sm"
                  kind="ghost"
                  onClick={() => void undo(s.decided!.decision_id, "Reopened scheme request")}
                >
                  Undo rejection
                </Btn>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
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
    // The Analyst list tints the rows of cases already opened.
    if (list[i]) markViewed(list[i].case_id);
  }, [list, i]);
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
            {i >= 0 && <AuditReplay caseId={caseId} />}
            <div className={i >= 0 ? "mt-10" : ""}>
              <CaseAccusation personId={personId} />
              <div className="mt-6">
                <CaseAround personId={personId} />
              </div>
              <div className="mt-6">
                <SendVerdict personId={personId} />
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
  const suspicion = useSuspicion(!!cards.data);
  // Previous and next follow the Analyst list: most suspicious first once the AI rating is in.
  const list = useMemo(() => {
    const scores = new Map((suspicion?.scores ?? []).map((s) => [s.person_id, s.score] as const));
    const ranked = bySuspicion(
      orderedCases(cards.data ?? []).map((c) => ({ personId: c.person_id, c })),
      scores,
    );
    return ranked.map((r) => r.c);
  }, [cards.data, suspicion]);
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
