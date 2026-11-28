/**
 * Cases: an overview of every case (↑ ↓, Enter), and one page per case with breadcrumbs, back, previous and next,
 * the case file and its evidence docked next to it (← → move between cases, Backspace goes back).
 */
import { RelatedReviews } from "../pages/ExpenseReviews.tsx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { z } from "zod";
import { AnimatePresence, motion } from "motion/react";
import {
  flagsByPerson,
  orderedCases,
  PracticeResultsResponse,
  type WbCaseCard,
  type WbCaseFile,
  WbCaseCard as WbCaseCardSchema,
  WbCaseFile as WbCaseFileSchema,
  type WbExplanation,
  type WbQuestion,
  WbProgress,
  WbRequests,
  WbTest,
  WbSent,
} from "@audit-clue/contracts";
import { api } from "../api.ts";
import { MOVE, Reveal, rowExit, scrollBehavior } from "../motion.tsx";
import { useDecide, useWb, useWbCtx } from "./data.tsx";
import { DrawerContent, useDrawer } from "./drawer.tsx";
import { caseEvidencePack, download, StoryView } from "./guide.tsx";
import { AskInChat, AuditReplay } from "./replay.tsx";
import { caseShown, leaveCase } from "./morph.ts";
import { AnalystDatasets } from "./AnalystDatasets.tsx";
import { analystPeople, type AnalystPerson } from "./analyst-people.ts";
import { AnalystColumnLabels, AnalystPersonRow } from "./AnalystPersonRow.tsx";
import { ExpectedValue } from "./RequestsScreen.tsx";
import { n, usd } from "./format.ts";
import { TagLegend } from "./tags.tsx";
import { ScanButton } from "./scan.tsx";
import { SecondOpinion } from "./opinion.tsx";
import {
  Btn,
  ConfirmDialog,
  decidedTitle,
  ErrorLine,
  Num,
  PageWorking,
  ReasonPrompt,
  SourceChip,
  STATE_LABEL,
  StatusWord,
  StrengthChip,
  Tick,
  useWide,
  Working,
} from "./ui.tsx";

const Cards = z.array(WbCaseCardSchema);
const Tests = z.array(WbTest);

// ---- overview -------------------------------------------------------------------------------------

const KEY =
  "min-w-[22px] rounded-md border border-line-2 border-b-2 bg-panel px-1.5 py-0.5 text-center font-sans text-[11px] font-medium text-ink-2";

/** Ranked investigation leads and checker evidence share one row per person. */
function CasesOverview() {
  const navigate = useNavigate();
  const cards = useWb("/api/wb/cases", Cards);
  const practice = useWb("/api/wb/practice-results", PracticeResultsResponse);
  const progress = useWb("/api/wb/progress", WbProgress);
  const tests = useWb("/api/wb/tests", Tests);
  const flagsOf = useMemo(() => tests.data && flagsByPerson(tests.data), [tests.data]);
  const { primary, others, detectedCount } = useMemo(
    () => analystPeople(cards.data ?? [], flagsOf, practice.data?.people ?? []),
    [cards.data, flagsOf, practice.data],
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
  const confirmedCount = primary.filter((person) => person.confirmed).length;
  const loading = cards.loading || tests.loading || practice.loading;
  const p = progress.data;
  // Rows glide when a decision re-sorts the list and fold away when someone leaves it; J/K only moves the selection.
  const row = (person: AnalystPerson) => (
    <motion.div key={person.personId} layout="position" transition={MOVE} exit={rowExit}>
      <AnalystPersonRow
        person={person}
        flags={flagsOf?.get(person.personId) ?? []}
        selected={person.personId === selectedId}
      />
    </motion.div>
  );
  return (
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
          {confirmedCount > 0 && (
            <p className="mt-1 text-sm font-medium text-ink">
              The Practice checker confirmed fraud for {n(confirmedCount)} {confirmedCount === 1 ? "person" : "people"}.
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
          <ScanButton />
        </div>
      </div>
      {cards.error && <ErrorLine error={cards.error} />}
      {tests.error && <ErrorLine error={tests.error} />}
      {practice.error && <ErrorLine error={`Could not load confirmed Practice results. ${practice.error}`} />}
      {practice.data?.people.length === 0 && (
        <p className="mt-3 text-sm text-muted">Verified Practice results are unavailable for this dataset.</p>
      )}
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
            {showAll ? "Hide" : "Show"} the other {n(others.length)} flagged {others.length === 1 ? "person" : "people"}
          </button>
          <Reveal show={showAll}>
            <div className="mt-2 border-t border-line opacity-80">
              <AnimatePresence initial={false}>{others.map(row)}</AnimatePresence>
            </div>
          </Reveal>
        </section>
      )}
    </section>
  );
}

// ---- case file ------------------------------------------------------------------------------------

/** Makes the key number of a sentence open the rows behind it: `number` when the sentence contains it, else the
 * first count or amount (years and dates are skipped). */
function WithNumber({
  text,
  source,
  number = null,
}: {
  text: string;
  source: { source_id: string; label: string } | null;
  number?: string | null;
}) {
  if (!source) return <>{text}</>;
  let at = number ? text.indexOf(number) : -1;
  let hit = number ?? "";
  if (at < 0) {
    const m = [...text.matchAll(/[$−-]?\d[\d,.]*[×%MK]?/g)].find((x) => !/^(19|20)\d\d$/.test(x[0]));
    if (!m || m.index === undefined) return <>{text}</>;
    [at, hit] = [m.index, m[0]];
  }
  return (
    <>
      {text.slice(0, at)}
      <Num source={source} className="font-medium text-ink">
        {hit}
      </Num>
      {text.slice(at + hit.length)}
    </>
  );
}

function QuestionBox({ label, q }: { label: string; q: WbQuestion }) {
  return (
    <div
      className={`relative rounded-lg border bg-panel px-3.5 pb-3.5 pt-3 ${q.finding ? "border-line" : "border-dashed border-line-2"}`}
    >
      <div className="flex min-h-[24px] flex-wrap items-center justify-between gap-1.5">
        <p className="whitespace-nowrap text-[10.5px] font-semibold uppercase tracking-[0.07em] text-muted">{label}</p>
        <SourceChip source={q.source} className="ml-auto px-1.5 text-[11px]" />
      </div>
      <p className={`mt-2 text-[13.5px] leading-snug ${q.finding ? "text-ink" : "text-muted"}`}>
        {q.finding ? <WithNumber text={q.finding} source={q.source} number={q.number} /> : "Nothing found"}
      </p>
    </div>
  );
}

function ExplanationLine({ e }: { e: WbExplanation }) {
  const decide = useDecide();
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <li className="py-2">
      <div className="flex items-start gap-3 text-[14px] leading-snug">
        <p className="min-w-0 flex-1">
          <span className="text-ink">{e.question}</span>{" "}
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            className="rounded hover:bg-bg"
            title="Change your call on this explanation"
          >
            <StatusWord status={e.status} />
          </button>
          <span className="text-muted">: {e.reason}</span>
        </p>
        <SourceChip source={e.source} className="mt-px" />
      </div>
      <Reveal show={menu && !asking}>
        <div className="mt-1.5 flex gap-1.5 pl-1 text-[12px]">
          {(["unlikely", "open"] as const).map((s) => (
            <Btn
              key={s}
              size="sm"
              kind="secondary"
              onClick={() => {
                setMenu(false);
                void decide(
                  { target: { kind: "explanation", id: e.explanation_id }, action: s },
                  `“${e.question}” marked ${s}`,
                );
              }}
            >
              {s === "open" ? "Open" : "Unlikely"}
            </Btn>
          ))}
          <Btn size="sm" kind="secondary" onClick={() => setAsking(true)}>
            Explains it…
          </Btn>
        </div>
      </Reveal>
      <Reveal show={asking}>
        <ReasonPrompt
          label="What explains it?"
          placeholder="e.g. the 2025 sales commission plan pays these amounts in January"
          confirm="Explains it"
          onCancel={() => {
            setAsking(false);
            setMenu(false);
          }}
          onSubmit={(reason) => {
            setAsking(false);
            setMenu(false);
            void decide(
              { target: { kind: "explanation", id: e.explanation_id }, action: "explains", reason },
              `“${e.question}” explains it: the case is suggested for clearing`,
            );
          }}
        />
      </Reveal>
    </li>
  );
}

function YourCall({ file, onRequested }: { file: WbCaseFile; onRequested: () => void }) {
  const decide = useDecide();
  const { refresh, showToast } = useWbCtx();
  const requests = useWb("/api/wb/requests", WbRequests);
  const [mode, setMode] = useState<null | "dismiss" | "clear" | "conclude">(null);
  const [conclusion, setConclusion] = useState<"fraud" | "error" | "no_issue">("error");
  const [confirm, setConfirm] = useState<null | "request" | { reason: string }>(null);
  const [busy, setBusy] = useState(false);
  const call = file.your_call;
  const target = { kind: "case" as const, id: file.card.case_id };
  const suggestion = requests.data?.suggestions.find((s) => s.suggestion_id === call.suggestion_id);

  async function send() {
    if (!call.suggestion_id) return;
    setBusy(true);
    try {
      const sent = await api(`/api/wb/requests/${call.suggestion_id}/send`, WbSent, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      showToast({
        text:
          sent.mode === "dry_run"
            ? "Dry run: logged, nothing sent, no units spent."
            : `Request ${sent.mode}: ${n(sent.units)} unit(s).`,
        decision_id: null,
      });
      refresh();
      onRequested();
    } catch (err) {
      showToast({ text: (err as Error).message, decision_id: null, error: true });
    }
    setBusy(false);
    setConfirm(null);
  }

  function primary() {
    if (call.kind === "request") setConfirm("request");
    else if (call.kind === "clear") setMode("clear");
    else setMode("conclude");
  }

  return (
    <div>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Your call</h3>
      <div className="mt-3">
        <Btn kind="primary" className="w-full" onClick={primary}>
          {call.label}
        </Btn>
        <p className="mt-1.5 text-center text-[12px] text-muted">{call.consequence}</p>
      </div>
      <div className="mt-3 flex gap-2">
        <Btn
          size="sm"
          kind="secondary"
          className="flex-1"
          disabled={file.card.state === "supported"}
          onClick={() => void decide({ target, action: "support" }, `${file.card.name}: marked Supported`)}
        >
          Mark supported
        </Btn>
        <Btn size="sm" kind="secondary" className="flex-1" onClick={() => setMode("dismiss")}>
          Dismiss…
        </Btn>
      </div>
      <Reveal show={mode === "dismiss"}>
        <ReasonPrompt
          label="Why dismiss this case?"
          placeholder="e.g. covered by a delegation the register missed"
          confirm="Dismiss"
          onCancel={() => setMode(null)}
          onSubmit={(reason) => {
            setMode(null);
            void decide({ target, action: "dismiss", reason }, `${file.card.name}: dismissed`);
          }}
        />
      </Reveal>
      <Reveal show={mode === "clear"}>
        <ReasonPrompt
          label="Clear the case because…"
          placeholder={call.consequence}
          confirm="Clear case"
          onCancel={() => setMode(null)}
          onSubmit={(reason) => {
            setMode(null);
            void decide({ target, action: "clear", reason }, `${file.card.name}: cleared`);
          }}
        />
      </Reveal>
      <Reveal show={mode === "conclude"}>
        <div className="mt-2 rounded-lg border border-line-2 bg-panel p-3">
          <p className="text-[12px] font-medium text-ink-2">Conclusion</p>
          <div className="mt-1.5 flex flex-wrap gap-3 text-[13px]">
            {(
              [
                ["error", "Error, no intent"],
                ["no_issue", "No issue"],
                ["fraud", "Fraud"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="flex items-center gap-1.5">
                <input type="radio" name="conclusion" checked={conclusion === v} onChange={() => setConclusion(v)} />
                {label}
              </label>
            ))}
          </div>
          <ReasonPrompt
            label="Why?"
            placeholder="The evidence chain in one or two sentences"
            confirm={conclusion === "fraud" ? "Conclude fraud…" : "Conclude"}
            onCancel={() => setMode(null)}
            onSubmit={(reason) => {
              if (conclusion === "fraud") return setConfirm({ reason });
              setMode(null);
              void decide({ target, action: "conclude", value: conclusion, reason }, `${file.card.name}: concluded`);
            }}
          />
        </div>
      </Reveal>
      <AnimatePresence>
        {confirm === "request" && (
          <ConfirmDialog
            title={call.label}
            confirm={busy ? "Sending…" : "Send request"}
            busy={busy}
            onCancel={() => setConfirm(null)}
            onConfirm={() => void send()}
          >
            {suggestion && <ExpectedValue s={suggestion} />}
            <p className={suggestion ? "mt-3" : ""}>{suggestion?.purpose ?? call.consequence}</p>
            {suggestion && (
              <p className="mt-3">
                Entries: <span className="num">{suggestion.tx_ids.join(", ")}</span>
              </p>
            )}
            {requests.data && suggestion && (
              <p className="mt-3 font-medium">
                Requests used: <span className="num">{n(requests.data.used)}</span> →{" "}
                <span className="num">{n(requests.data.used + (requests.data.dry_run ? 0 : suggestion.units))}</span> of{" "}
                <span className="num">{n(requests.data.budget)}</span>
              </p>
            )}
            {requests.data?.dry_run && suggestion && (
              <p className="mt-2 text-muted">
                Dry run: it is logged, nothing is sent and no units are spent. Sent live it would use{" "}
                {n(suggestion.units)} {suggestion.units === 1 ? "unit" : "units"}.
              </p>
            )}
          </ConfirmDialog>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {confirm && typeof confirm === "object" && (
          <ConfirmDialog
            title={`Conclude fraud for ${file.card.name}?`}
            confirm="Conclude fraud"
            danger
            onCancel={() => setConfirm(null)}
            onConfirm={() => {
              const reason = confirm.reason;
              setConfirm(null);
              setMode(null);
              void decide({ target, action: "conclude", value: "fraud", reason }, `${file.card.name}: concluded fraud`);
            }}
          >
            <p>
              This records your conclusion that {file.card.name} committed fraud. It goes into the report and the
              decision log under your name.
            </p>
            <p className="mt-2 text-muted">You can undo it from the decision log; nothing is sent to anyone.</p>
          </ConfirmDialog>
        )}
      </AnimatePresence>
    </div>
  );
}

/** "Found by": the red flags that put this person on the list. */
function FoundBy({ ids }: { ids: string[] }) {
  const tests = useWb(ids.length ? "/api/wb/tests" : null, Tests);
  const titles = ids.map((id) => tests.data?.find((t) => t.test_id === id)).filter((t): t is WbTest => !!t);
  if (!titles.length) return null;
  return (
    <p className="mt-1.5 text-[13px] text-muted">
      Found by{" "}
      {titles.map((t, i) => (
        <span key={t.test_id}>
          {i > 0 && ", "}
          <span className="text-ink-2">{t.title}</span>
        </span>
      ))}
    </p>
  );
}

function CaseFileView({ caseId, story, onStory }: { caseId: string; story: boolean; onStory: (on: boolean) => void }) {
  const state = useWb(`/api/wb/cases/${caseId}`, WbCaseFileSchema);
  const [packing, setPacking] = useState(false);
  const decide = useDecide();
  const { open } = useDrawer();
  const file = state.data?.card.case_id === caseId ? state.data : undefined;
  const wide = useWide();
  const opened = useRef<string | null>(null);
  useEffect(() => {
    // The drawer opens on the main evidence each time a different case is opened.
    // On phones the evidence is a sheet: it opens when you tap a source, not by itself.
    if (file && opened.current !== caseId) {
      opened.current = caseId;
      if (wide) open(file.default_source);
    }
  }, [file, caseId, open, wide]);
  if (state.error) return <ErrorLine error={state.error} />;
  if (!file) return <Working>Opening the case file…</Working>;
  if (story) return <StoryView file={file} onDone={() => onStory(false)} />;
  const c = file.card;
  async function pack() {
    setPacking(true);
    download(await caseEvidencePack(file!), file!.card.name);
    setPacking(false);
  }
  return (
    <article className="flex flex-col gap-7">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[24px] font-semibold tracking-[-0.02em]">{c.name}</h1>
          <p className="mt-1 text-[14px] text-muted">
            {file.role} · {file.department}
            {file.manager ? ` · reports to ${file.manager}` : ""}
          </p>
          <p className="mt-2 text-[13px] text-ink-2" title={decidedTitle(c.decided)}>
            {STATE_LABEL[c.state]}
            {c.state === "concluded" && c.conclusion && (
              <span className={c.conclusion === "fraud" ? "font-medium text-fraud" : ""}>
                {" "}
                · {c.conclusion === "fraud" ? "fraud" : c.conclusion === "error" ? "error, no intent" : "no issue"}
              </span>
            )}{" "}
            · <Num source={file.default_source}>{usd(c.amount)}</Num> at stake
            {!c.decided && <span className="text-faint"> · placed by the AI</span>}
          </p>
          <FoundBy ids={file.tests} />
          <RelatedReviews personId={c.person_id} />
        </div>
        <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
          <div className="flex gap-1.5">
            <Btn size="sm" onClick={() => onStory(true)}>
              Tell me the story
            </Btn>
            <Btn
              size="sm"
              disabled={packing}
              onClick={() => void pack()}
              title="One page for an auditor: each claim with the rows or passage behind it"
            >
              {packing ? "Packing…" : "Evidence pack ↓"}
            </Btn>
          </div>
          <StrengthChip
            strength={c.strength}
            decided={file.strength_decided}
            onConfirm={() =>
              void decide(
                { target: { kind: "case", id: c.case_id }, action: "confirm_strength" },
                `Evidence strength confirmed for ${c.name}`,
              )
            }
          />
        </div>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <QuestionBox label="Could they?" q={file.could} />
        <QuestionBox label="Did they?" q={file.did} />
        <QuestionBox label="Did they gain?" q={file.gain} />
      </div>

      <section>
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
          Innocent explanations checked
        </h3>
        {file.suggest_clear && (
          <p className="mt-2 rounded-md bg-checked-soft px-3 py-2 text-[13px] text-checked">
            An explanation explains it: this case is suggested for clearing.
          </p>
        )}
        {file.explanations.length ? (
          <ul className="mt-1 divide-y divide-line">
            {file.explanations.map((e) => (
              <ExplanationLine key={e.explanation_id} e={e} />
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[13px] text-muted">No innocent explanation applies to this kind of finding.</p>
        )}
      </section>

      <section className="grid grid-cols-1 gap-6 border-t border-line pt-6 md:grid-cols-[1.25fr_1fr]">
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Done for you</h3>
          <ul className="mt-3 space-y-2.5">
            {file.done.map((d, i) => (
              <li key={i} className="flex items-start gap-2 text-[14px] text-ink-2">
                <Tick className="mt-0.5" />
                <span>
                  <WithNumber text={d.text} source={d.source} />
                </span>
              </li>
            ))}
          </ul>
        </div>
        <YourCall file={file} onRequested={() => state.reload()} />
      </section>
    </article>
  );
}

// ---- the screen -----------------------------------------------------------------------------------

/** A case on its own page: breadcrumbs and back, the case file, and its evidence docked next to it. */
function CaseDetail({ caseId, list }: { caseId: string; list: WbCaseCard[] }) {
  const wide = useWide();
  const navigate = useNavigate();
  const dir = (useLocation().state as { dir?: "prev" | "next" } | null)?.dir;
  const { setDocked, close } = useDrawer();
  const [story, setStory] = useState(false);
  const [fileOpen, setFileOpen] = useState(false);
  const fileRef = useRef<HTMLDetailsElement>(null);
  const i = list.findIndex((c) => c.case_id === caseId);
  const prev = i > 0 ? list[i - 1] : undefined;
  const next = i >= 0 ? list[i + 1] : undefined;
  const name = list[i]?.name ?? "Case";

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
      className={`mx-3 mb-3 -mt-[62px] flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-panel ${dir === "next" ? "wb-page-next" : dir === "prev" ? "wb-page-prev" : ""}`}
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
          <Link
            to={`/app/chat?case=${caseId}`}
            className="mr-1 whitespace-nowrap text-[13px] font-medium text-accent hover:underline md:mr-2"
          >
            <span className="md:hidden">Chat</span>
            <span className="hidden md:inline">Discuss in Chat</span>
          </Link>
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
            <AuditReplay
              caseId={caseId}
              onDecide={() => {
                setFileOpen(true);
                setTimeout(() => fileRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" }), 50);
              }}
            />
            <div className="mt-10">
              <SecondOpinion caseId={caseId} />
            </div>
            {!wide && (
              <div className="mt-6 overflow-hidden rounded-xl border border-line">
                <AskInChat caseId={caseId} />
              </div>
            )}
            <details
              ref={fileRef}
              open={fileOpen}
              onToggle={(e) => setFileOpen((e.target as HTMLDetailsElement).open)}
              className="mt-10 border-t border-line pt-5"
            >
              <summary className="cursor-pointer text-[15px] font-semibold">Full case file and your decision</summary>
              <div className="mt-5">
                <CaseFileView caseId={caseId} story={story} onStory={setStory} />
              </div>
            </details>
          </div>
        </div>
        {wide && (
          <aside className="flex min-h-0 flex-col overflow-hidden border-l border-line bg-panel" aria-label="Evidence">
            <div className="min-h-0 flex-1">
              <DrawerContent docked />
            </div>
            <AskInChat caseId={caseId} />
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
  if (caseId) return <LiveCaseDetail caseId={caseId} />;
  return (
    <AnalystDatasets>
      <CasesOverview />
    </AnalystDatasets>
  );
}
