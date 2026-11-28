/**
 * Tests (/app/tests): one row per exception group. Each row says how many lines broke the rule out of how many were
 * tested, how much money that is, who is involved, and how much of it is already explained. The auditor decides per
 * row (pursue, dismiss with a reason, note, reopen) or on several rows at once.
 */
import { createContext, Fragment, useContext, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { WbCaseCard, WbSourceView, WbTest } from "@audit-clue/contracts";
import { useDecide, useWb } from "./data.tsx";
import { RowsTable } from "./drawer.tsx";
import { AddFlag, ProposedFlags } from "./flags.tsx";
import { ScanButton } from "./scan.tsx";
import { money, n, of, when } from "./format.ts";
import { Btn, decidedTitle, Empty, ErrorLine, Num, ReasonPrompt, Tick, Working } from "./ui.tsx";
import { Reveal } from "../motion.tsx";

const Tests = z.array(WbTest);
const Cards = z.array(WbCaseCard);

/** Checkbox · test · count and split bar · amount · people. */
// On phones a row stacks: checkbox and title on top, then lines, money and people under the title (style.css).
const COLS =
  "wb-cols grid grid-cols-[24px_minmax(0,1fr)] gap-x-3 gap-y-2 md:grid-cols-[24px_minmax(0,2.2fr)_minmax(0,1.6fr)_132px_minmax(0,1.4fr)] md:gap-x-5 md:gap-y-0";

/** Explained (green) against unexplained (neutral ink); the green part says on hover what explains it. */
function SplitBar({ t }: { t: WbTest }) {
  const pct = (t.explained / t.exceptions) * 100;
  const explainedTitle = `${n(t.explained)} explained${t.explanation ? `: ${t.explanation}` : ""}`;
  return (
    <div className="mt-2">
      <div
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-line"
        role="img"
        aria-label={`${n(t.explained)} explained, ${n(t.unexplained)} not explained`}
      >
        {t.explained > 0 && (
          <div className="h-full bg-checked" style={{ width: `${pct}%`, minWidth: 3 }} title={explainedTitle} />
        )}
        {t.unexplained > 0 && (
          <div
            className="h-full bg-ink-2"
            style={{ width: `${100 - pct}%`, minWidth: 3 }}
            title={`${n(t.unexplained)} not explained`}
          />
        )}
      </div>
      <p className="mt-1 text-[12px] text-muted">
        <span className="text-checked" title={explainedTitle}>
          {n(t.explained)} explained
        </span>{" "}
        · {n(t.unexplained)} not explained
      </p>
    </div>
  );
}

/** First three names (each opens the person's page) and how many more. */
/** Person ids that have a case: their names link to the case page, the others to their person page. */
const CaseIds = createContext<Set<string>>(new Set());

function People({ people }: { people: WbTest["people"] }) {
  const withCase = useContext(CaseIds);
  if (people.length === 0) return <span className="text-[13px] text-muted">No one in particular</span>;
  const rest = people.slice(3);
  return (
    <p className="text-[13px] leading-snug">
      {people.slice(0, 3).map((p, i) => (
        <Fragment key={p.person_id}>
          {i > 0 && ", "}
          <Link
            to={withCase.has(p.person_id) ? `/app/cases/c-${p.person_id}` : `/app/rules/people/${p.person_id}`}
            title={withCase.has(p.person_id) ? "Open their case" : "Open their person page"}
            className="underline decoration-line-2 underline-offset-2 hover:decoration-ink"
          >
            {p.name}
          </Link>
        </Fragment>
      ))}
      {rest.length > 0 && (
        <span className="text-muted" title={rest.map((p) => p.name).join(", ")}>
          {" "}
          +{rest.length}
        </span>
      )}
    </p>
  );
}

/** The ledger lines behind a test, read when the row is opened. */
function TestLines({ testId }: { testId: string }) {
  const view = useWb(`/api/wb/source?id=${encodeURIComponent(`test-lines:${testId}`)}`, WbSourceView);
  if (view.error) return <ErrorLine error={`Could not read the lines: ${view.error}`} />;
  if (!view.data) return <Working>Reading the ledger lines…</Working>;
  if (!view.data.rows) return <Empty>No ledger lines behind this test.</Empty>;
  return (
    <>
      <p className="mb-2 text-[12px] text-muted">{view.data.scope}</p>
      <RowsTable rows={view.data.rows} dense />
    </>
  );
}

function TestRow({ t, selected, onToggle }: { t: WbTest; selected: boolean; onToggle: () => void }) {
  const navigate = useNavigate();
  const decide = useDecide();
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<null | "dismiss" | "note">(null);
  const target = { kind: "test" as const, id: t.test_id };
  const passed = t.exceptions === 0;
  const dismissed = t.status === "dismissed";
  const solid = t.status !== "open" && t.decided !== null;

  return (
    <li
      title={decidedTitle(t.decided)}
      className={`rounded-lg border bg-panel ${solid ? "border-solid border-ink-2/35" : "border-dashed border-line-2"} ${selected ? "ring-1 ring-ink-2" : ""}`}
    >
      <div className={`${COLS} px-4 py-3.5`}>
        <div className="pt-0.5">
          {!passed && (
            <input
              type="checkbox"
              checked={selected}
              onChange={onToggle}
              aria-label={`Select ${t.title}`}
              className="h-4 w-4 cursor-pointer accent-ink-2"
            />
          )}
        </div>

        <div className="min-w-0">
          {passed ? (
            <p className="flex items-start gap-2 text-[15px] font-medium leading-snug">
              <span className="w-3 shrink-0" />
              {t.title}
            </p>
          ) : (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              aria-expanded={expanded}
              title="Show the ledger lines"
              className="flex items-start gap-2 text-left"
            >
              <svg
                viewBox="0 0 12 12"
                className={`mt-[6px] h-3 w-3 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none ${expanded ? "rotate-90" : ""}`}
                aria-hidden
              >
                <path
                  d="M4 2l4 4-4 4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className={`text-[15px] font-medium leading-snug ${dismissed ? "text-muted" : ""}`}>
                {t.title}
                {t.rule_id.startsWith("detector:") && (
                  <span
                    className="ml-2 rounded bg-bg px-1.5 py-px align-[2px] text-[11px] font-normal text-muted"
                    title={`From the detector “${t.rule_id.slice(9)}” in apps/server/src/detectors`}
                  >
                    detector
                  </span>
                )}
              </span>
            </button>
          )}
        </div>

        <div className={dismissed ? "text-muted" : ""}>
          {passed ? (
            <p className="flex items-center gap-2 text-[14px]">
              <Tick />
              <span>
                <span className="num">0</span> of <span className="num">{n(t.population.total)}</span>{" "}
                {t.population.unit}: nothing found
              </span>
            </p>
          ) : (
            <>
              <p className="text-[14px]">
                <Num source={t.source}>{n(t.exceptions)}</Num> of <span className="num">{n(t.population.total)}</span>{" "}
                {t.population.unit}
              </p>
              <SplitBar t={t} />
            </>
          )}
        </div>

        <p className={`num text-right text-[14px] ${dismissed ? "text-muted" : ""}`}>{money(t.amount)}</p>

        <div className={dismissed ? "text-muted" : ""}>
          <People people={t.people} />
        </div>
      </div>

      <div className="space-y-2 px-4 pb-3.5 md:pl-[60px]">
        <div className="flex flex-wrap items-center gap-2">
          {!passed && t.status !== "pursued" && (
            <Btn
              size="sm"
              onClick={() =>
                void decide({ target, action: "pursue" }, `Investigating the people behind “${t.title}”`).then(
                  (d) => d && void navigate(`/app/chat?flag=${encodeURIComponent(t.test_id)}`),
                )
              }
            >
              Investigate these people
            </Btn>
          )}
          {!passed && !dismissed && (
            <Btn size="sm" onClick={() => setMode(mode === "dismiss" ? null : "dismiss")}>
              Not a problem…
            </Btn>
          )}
          {!passed && (
            <Btn
              size="sm"
              kind="ghost"
              onClick={() => void navigate(`/app/chat?flag=${encodeURIComponent(t.test_id)}`)}
            >
              Explain in Chat
            </Btn>
          )}
          <Btn size="sm" kind="ghost" onClick={() => setMode(mode === "note" ? null : "note")}>
            Note…
          </Btn>
          {t.status !== "open" && (
            <Btn
              size="sm"
              kind="ghost"
              onClick={() => void decide({ target, action: "reopen" }, `Reopened “${t.title}”`)}
            >
              Reopen
            </Btn>
          )}
          {t.status === "pursued" && <span className="text-[13px] font-medium text-ink-2">Under investigation</span>}
          {dismissed && (
            <span className="text-[13px] text-muted">
              Dismissed{t.decided?.reason ? `: “${t.decided.reason}”` : ""}
            </span>
          )}
        </div>

        {mode === "dismiss" && (
          <div className="max-w-[560px]">
            <ReasonPrompt
              label="Why is this not a problem?"
              placeholder="e.g. Month-end batch, checked against the payment run"
              confirm="Mark as not a problem"
              onCancel={() => setMode(null)}
              onSubmit={(reason) => {
                setMode(null);
                void decide({ target, action: "dismiss", reason }, `Dismissed “${t.title}”`);
              }}
            />
          </div>
        )}
        {mode === "note" && (
          <div className="max-w-[560px]">
            <ReasonPrompt
              label="Note"
              placeholder="What you looked at, or what to check next"
              confirm="Save note"
              onCancel={() => setMode(null)}
              onSubmit={(value) => {
                setMode(null);
                void decide({ target, action: "note", value }, "Note added");
              }}
            />
          </div>
        )}

        {t.notes.length > 0 && (
          <ul className="space-y-1">
            {t.notes.map((note, i) => (
              <li key={i} className="text-[13px] text-ink-2">
                {note.text}{" "}
                <span className="text-muted">
                  · {note.by}, {when(note.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Reveal show={expanded && !passed}>
        <div className="border-t border-line px-4 py-3.5 md:pl-[60px]">
          <TestLines testId={t.test_id} />
        </div>
      </Reveal>
    </li>
  );
}

export function TestsScreen() {
  const state = useWb("/api/wb/tests", Tests);
  const cases = useWb("/api/wb/cases", Cards);
  const [adding, setAdding] = useState(false);
  const caseIds = useMemo(() => new Set((cases.data ?? []).map((c) => c.person_id)), [cases.data]);
  const decide = useDecide();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkDismiss, setBulkDismiss] = useState(false);
  const [busy, setBusy] = useState(false);

  // Tests that passed go last; the order does not change when the auditor decides, so rows never jump.
  const tests = useMemo(
    () =>
      state.data ? [...state.data].sort((a, b) => Number(a.exceptions === 0) - Number(b.exceptions === 0)) : undefined,
    [state.data],
  );

  const withExceptions = tests?.filter((t) => t.exceptions > 0) ?? [];
  const chosen = withExceptions.filter((t) => selected.has(t.test_id));
  const pursuable = chosen.filter((t) => t.status !== "pursued");
  const dismissable = chosen.filter((t) => t.status !== "dismissed");

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function applyBulk(action: "pursue" | "dismiss", targets: WbTest[], reason: string | null) {
    setBusy(true);
    const verb = action === "pursue" ? "Investigating" : "Marked as not a problem:";
    let ok = true;
    for (const [i, t] of targets.entries()) {
      const last = i === targets.length - 1;
      const text =
        targets.length === 1
          ? `${verb} “${t.title}”`
          : last
            ? `${verb} ${n(targets.length)} red flags. Undo takes back “${t.title}” only.`
            : `${verb} “${t.title}”`;
      if (!(await decide({ target: { kind: "test", id: t.test_id }, action, reason }, text))) {
        ok = false;
        break;
      }
    }
    if (ok) {
      setSelected(new Set());
      setBulkDismiss(false);
    }
    setBusy(false);
  }

  const decidedCount = withExceptions.filter((t) => t.status !== "open").length;
  const allChosen = withExceptions.length > 0 && chosen.length === withExceptions.length;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 md:px-8 md:py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Red flags</h1>
        <div className="flex gap-2">
          <ScanButton />
          <Btn size="sm" kind="primary" onClick={() => setAdding((a) => !a)}>
            Add a red flag
          </Btn>
        </div>
      </div>
      <p className="mt-1 max-w-[680px] text-[14px] text-muted">
        Each red flag is a rule we ran over the whole ledger, for free. “Explained” means we found an innocent reason in
        the data itself, such as a delegation or a credit note. Click a number to see the lines behind it.
      </p>
      {tests && tests.length > 0 && (
        <p className="mt-3 text-[13px] text-ink-2">
          <span className="num">{of(withExceptions.length, tests.length)}</span> red flags found something ·{" "}
          <span className="num">{of(decidedCount, withExceptions.length)}</span> reviewed by you
        </p>
      )}

      <Reveal show={adding}>
        <AddFlag onDone={() => setAdding(false)} />
      </Reveal>
      <ProposedFlags />

      <div className="mt-6">
        {state.error && !tests && <ErrorLine error={state.error} />}
        {!tests && !state.error && <Working>Running the red flags over the ledger…</Working>}
        {tests && tests.length === 0 && (
          <Empty>No red flags have run yet. Accept a rule under “How it should work” and it runs here.</Empty>
        )}

        {tests && tests.length > 0 && (
          <>
            <div className="sticky top-0 z-10 -mx-2 bg-bg px-2 pb-2 pt-1">
              {chosen.length > 0 ? (
                <div className="rounded-lg border border-line-2 bg-panel px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-[13px] font-medium">
                      <span className="num">{of(chosen.length, withExceptions.length)}</span> selected
                    </span>
                    <Btn
                      kind="primary"
                      size="sm"
                      disabled={busy || pursuable.length === 0}
                      onClick={() => void applyBulk("pursue", pursuable, null)}
                    >
                      Investigate {n(pursuable.length)}
                    </Btn>
                    <Btn
                      size="sm"
                      disabled={busy || dismissable.length === 0}
                      onClick={() => setBulkDismiss((v) => !v)}
                    >
                      Not a problem ({n(dismissable.length)})…
                    </Btn>
                    <Btn
                      size="sm"
                      kind="ghost"
                      onClick={() => {
                        setSelected(new Set());
                        setBulkDismiss(false);
                      }}
                    >
                      Clear selection
                    </Btn>
                  </div>
                  {bulkDismiss && (
                    <div className="max-w-[560px]">
                      <ReasonPrompt
                        label={`Why ${dismissable.length === 1 ? "is this red flag" : `are these ${n(dismissable.length)} red flags`} not a problem? One reason for all.`}
                        placeholder="e.g. Known batch jobs, reviewed with the finance team"
                        confirm={`Mark ${n(dismissable.length)} as not a problem`}
                        onCancel={() => setBulkDismiss(false)}
                        onSubmit={(reason) => void applyBulk("dismiss", dismissable, reason)}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className={`${COLS} hidden px-4 py-1.5 text-[11px] font-medium text-muted md:grid`}>
                  <input
                    type="checkbox"
                    checked={allChosen}
                    onChange={() => setSelected(allChosen ? new Set() : new Set(withExceptions.map((t) => t.test_id)))}
                    aria-label="Select all red flags that found something"
                    className="h-4 w-4 cursor-pointer accent-ink-2"
                  />
                  <span>Red flag</span>
                  <span>Lines that trip it</span>
                  <span className="text-right" title="Amount on the lines that are not explained">
                    Money not explained
                  </span>
                  <span>People who acted</span>
                </div>
              )}
            </div>
            <CaseIds.Provider value={caseIds}>
              <ul className="space-y-2.5">
                {tests.map((t) => (
                  <TestRow
                    key={t.test_id}
                    t={t}
                    selected={selected.has(t.test_id)}
                    onToggle={() => toggle(t.test_id)}
                  />
                ))}
              </ul>
            </CaseIds.Provider>
          </>
        )}
      </div>
    </div>
  );
}
