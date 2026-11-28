/**
 * Tests (/app/tests): one row per exception group. Each row says how many lines broke the rule out of how many were
 * tested, how much money that is, who is involved, and how much of it is already explained. The auditor decides per
 * row (pursue, dismiss with a reason, note, reopen) or on several rows at once.
 */
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { WbSourceView, WbTest } from "@audit-clue/contracts";
import { useDecide, useWb } from "./data.tsx";
import { RowsTable } from "./drawer.tsx";
import { money, n, of, when } from "./format.ts";
import { Btn, decidedTitle, Empty, ErrorLine, Num, ReasonPrompt, Tick, Working } from "./ui.tsx";

const Tests = z.array(WbTest);

/** Checkbox · test · count and split bar · amount · people. */
const COLS = "grid grid-cols-[24px_minmax(0,2.2fr)_minmax(0,1.6fr)_132px_minmax(0,1.4fr)] gap-x-5";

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
function People({ people }: { people: WbTest["people"] }) {
  if (people.length === 0) return <span className="text-[13px] text-muted">No one in particular</span>;
  const rest = people.slice(3);
  return (
    <p className="text-[13px] leading-snug">
      {people.slice(0, 3).map((p, i) => (
        <Fragment key={p.person_id}>
          {i > 0 && ", "}
          <Link
            to={`/app/rules/people/${p.person_id}`}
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
                className={`mt-[6px] h-3 w-3 shrink-0 text-muted ${expanded ? "rotate-90" : ""}`}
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
              <span className={`text-[15px] font-medium leading-snug ${dismissed ? "text-muted" : ""}`}>{t.title}</span>
            </button>
          )}
        </div>

        <div className={dismissed ? "text-muted" : ""}>
          {passed ? (
            <p className="flex items-center gap-2 text-[14px]">
              <Tick />
              <span>
                <span className="num">0</span> of <span className="num">{n(t.population.total)}</span>{" "}
                {t.population.unit}: passed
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

      <div className="space-y-2 px-4 pb-3.5 pl-[60px]">
        <div className="flex flex-wrap items-center gap-2">
          {!passed && t.status !== "pursued" && (
            <Btn size="sm" onClick={() => void decide({ target, action: "pursue" }, `Pursuing “${t.title}”`)}>
              Pursue
            </Btn>
          )}
          {!passed && !dismissed && (
            <Btn size="sm" onClick={() => setMode(mode === "dismiss" ? null : "dismiss")}>
              Dismiss…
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
          {t.status === "pursued" && <span className="text-[13px] font-medium text-ink-2">Pursued</span>}
          {dismissed && (
            <span className="text-[13px] text-muted">
              Dismissed{t.decided?.reason ? `: “${t.decided.reason}”` : ""}
            </span>
          )}
        </div>

        {mode === "dismiss" && (
          <div className="max-w-[560px]">
            <ReasonPrompt
              label="Why dismiss this test?"
              placeholder="e.g. Month-end batch, checked against the payment run"
              confirm="Dismiss"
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

      {expanded && !passed && (
        <div className="border-t border-line px-4 py-3.5 pl-[60px]">
          <TestLines testId={t.test_id} />
        </div>
      )}
    </li>
  );
}

export function TestsScreen() {
  const state = useWb("/api/wb/tests", Tests);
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
    const verb = action === "pursue" ? "Pursued" : "Dismissed";
    let ok = true;
    for (const [i, t] of targets.entries()) {
      const last = i === targets.length - 1;
      const text =
        targets.length === 1
          ? `${verb} “${t.title}”`
          : last
            ? `${verb} ${n(targets.length)} tests. Undo takes back “${t.title}” only.`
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
    <div className="mx-auto w-full max-w-[1200px] px-8 py-8">
      <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Tests</h1>
      <p className="mt-1 max-w-[680px] text-[14px] text-muted">
        Each rule run against the whole ledger. Click a count to see the lines behind it, open a row to read them in
        place.
      </p>
      {tests && tests.length > 0 && (
        <p className="mt-3 text-[13px] text-ink-2">
          <span className="num">{of(withExceptions.length, tests.length)}</span> tests found exceptions ·{" "}
          <span className="num">{of(decidedCount, withExceptions.length)}</span> decided
        </p>
      )}

      <div className="mt-6">
        {state.error && !tests && <ErrorLine error={state.error} />}
        {!tests && !state.error && <Working>Running the tests against the ledger…</Working>}
        {tests && tests.length === 0 && (
          <Empty>No tests have run yet. Accept a rule on the previous step and its test will run here.</Empty>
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
                      Pursue {n(pursuable.length)}
                    </Btn>
                    <Btn
                      size="sm"
                      disabled={busy || dismissable.length === 0}
                      onClick={() => setBulkDismiss((v) => !v)}
                    >
                      Dismiss {n(dismissable.length)}…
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
                        label={`Why dismiss ${dismissable.length === 1 ? "this test" : `these ${n(dismissable.length)} tests`}? One reason for all.`}
                        placeholder="e.g. Known batch jobs, reviewed with the finance team"
                        confirm={`Dismiss ${n(dismissable.length)}`}
                        onCancel={() => setBulkDismiss(false)}
                        onSubmit={(reason) => void applyBulk("dismiss", dismissable, reason)}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className={`${COLS} px-4 py-1.5 text-[11px] font-medium text-muted`}>
                  <input
                    type="checkbox"
                    checked={allChosen}
                    onChange={() => setSelected(allChosen ? new Set() : new Set(withExceptions.map((t) => t.test_id)))}
                    aria-label="Select all tests with exceptions"
                    className="h-4 w-4 cursor-pointer accent-ink-2"
                  />
                  <span>Test</span>
                  <span>Exception lines</span>
                  <span className="text-right" title="Amount on the lines that are not explained">
                    Unexplained amount
                  </span>
                  <span>People involved</span>
                </div>
              )}
            </div>
            <ul className="space-y-2.5">
              {tests.map((t) => (
                <TestRow key={t.test_id} t={t} selected={selected.has(t.test_id)} onToggle={() => toggle(t.test_id)} />
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
