/**
 * How the audit was done, replayed for one person: the books scanned, the red flags tripped, could / did / gain,
 * the innocent explanations ruled out, what was checked and where it stands. Each step carries its evidence (a
 * chip that opens it beside the replay). Questions go to the Chat tab ("Ask about this in Chat").
 * Read-only: nothing here requests documents or records a decision.
 */
import { type ReactNode, useEffect, useState } from "react";
import { z } from "zod";
import { WbCaseFile, WbProgress, type WbSourceRef, WbTest } from "@audit-clue/contracts";
import { useWb } from "./data.tsx";
import { type StepKind, StepExplanation, StepInfo } from "./explain.tsx";
import { RelatedReviews } from "../pages/ExpenseReviews.tsx";
import { n, usd } from "./format.ts";
import { Btn, SourceChip, STATE_LABEL, STRENGTH_LABEL, Working } from "./ui.tsx";

const Tests = z.array(WbTest);
const STEP_MS = 900;

/** sessionStorage: the cases whose replay already ran (or was skipped) in this browser session. */
const REPLAYED_KEY = "audit-clue:replayed";

function replayedCases(): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(REPLAYED_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return []; // storage blocked or garbled: replay as if nothing was seen
  }
}

function rememberReplayed(caseId: string) {
  try {
    const ids = replayedCases();
    if (!ids.includes(caseId)) sessionStorage.setItem(REPLAYED_KEY, JSON.stringify([...ids, caseId]));
  } catch {
    // storage blocked or full: the replay just plays again next time
  }
}

type Step = {
  title: string;
  body: ReactNode;
  source?: WbSourceRef | null;
  tone?: "flag" | "clear" | "open";
  /** What kind of step (its plain meaning) and the step in words (what Gemini is asked about). */
  kind: StepKind;
  text: string;
};

const EXPLANATION: Record<string, { word: string; tone: Step["tone"] }> = {
  unlikely: { word: "Ruled out", tone: "flag" },
  open: { word: "Still open", tone: "open" },
  explains: { word: "Explains it", tone: "clear" },
};

export function AuditReplay({ caseId }: { caseId: string }) {
  const state = useWb(`/api/wb/cases/${caseId}`, WbCaseFile);
  const tests = useWb("/api/wb/tests", Tests);
  const progress = useWb("/api/wb/progress", WbProgress);
  const f = state.data?.card.case_id === caseId ? state.data : undefined;
  // A case already replayed this session opens at the end (shown = Infinity), as if "Skip to the end" was pressed.
  const [shown, setShown] = useState(() => (replayedCases().includes(caseId) ? Infinity : 1));
  const [run, setRun] = useState(0);
  // Steps whose explanation is open (the info button beside each title).
  const [info, setInfo] = useState<Set<number>>(new Set());
  const toggleInfo = (i: number) =>
    setInfo((open) => {
      const next = new Set(open);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const steps: Step[] = [];
  if (f) {
    const p = progress.data;
    const flags = (tests.data ?? []).filter(
      (t) => t.unexplained > 0 && t.status !== "dismissed" && t.people.some((x) => x.person_id === f.card.person_id),
    );
    steps.push({
      kind: "scan",
      text: p ? `${p.ledger_lines} ledger lines and ${p.record_files} record files read, no requests used.` : "",
      title: "Scanned the books",
      body: p ? (
        <>
          Every one of <span className="num">{n(p.ledger_lines)}</span> ledger lines and{" "}
          <span className="num">{n(p.record_files)}</span> record files, for free: no requests used.
        </>
      ) : (
        "The whole ledger and the company records, for free."
      ),
    });
    steps.push({
      kind: "signs",
      text: flags.length ? flags.map((t) => t.title).join("; ") : f.card.reason,
      title: `${flags.length || "No"} warning sign${flags.length === 1 ? "" : "s"} pointed at ${f.card.name}`,
      tone: "flag",
      body: flags.length ? (
        <ul className="mt-1 space-y-1">
          {flags.map((t) => (
            <li key={t.test_id} className="flex flex-wrap items-baseline gap-x-2">
              <span>{t.title}</span>
              <SourceChip source={t.source} />
            </li>
          ))}
        </ul>
      ) : (
        f.card.reason
      ),
    });
    const q = (label: string, x: WbCaseFile["could"], kind: StepKind) =>
      steps.push({
        kind,
        text: x.finding ?? "Nothing found.",
        title: label,
        body: x.finding ?? "Nothing found.",
        source: x.source,
        tone: x.finding ? "flag" : "open",
      });
    q("Could they do it?", f.could, "could");
    q("Did they do it?", f.did, "did");
    q("Did they gain from it?", f.gain, "gain");
    for (const e of f.explanations)
      steps.push({
        kind: "explanation",
        text: e.reason,
        title: `${EXPLANATION[e.status]?.word ?? e.status}: ${e.question}`,
        body: e.reason,
        source: e.source,
        tone: EXPLANATION[e.status]?.tone,
      });
    if (f.done.length)
      steps.push({
        kind: "checked",
        text: f.done.map((d) => d.text).join("; "),
        title: "Checked for you",
        body: (
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {f.done.map((d, i) => (
              <li key={i}>{d.text}</li>
            ))}
          </ul>
        ),
      });
    steps.push({
      kind: "stands",
      text: `${STATE_LABEL[f.card.state]}, ${STRENGTH_LABEL[f.card.strength].toLowerCase()}, ${usd(f.card.amount)} at stake.`,
      title: "Where it stands",
      body: (
        <>
          <p>
            {STATE_LABEL[f.card.state]} · {STRENGTH_LABEL[f.card.strength].toLowerCase()} · {usd(f.card.amount)} at
            stake{f.card.decided ? "" : " · placed by the AI, your call"}.
          </p>
          <RelatedReviews personId={f.card.person_id} />
        </>
      ),
    });
  }

  const done = !!f && shown >= steps.length;
  useEffect(() => {
    if (done) rememberReplayed(caseId);
  }, [done, caseId]);

  // Steps appear one after another; "Replay" starts over.
  useEffect(() => {
    if (!f || shown >= steps.length) return;
    const t = setTimeout(() => setShown((s) => s + 1), STEP_MS);
    return () => clearTimeout(t);
  }, [f, shown, steps.length, run]);

  if (state.error) return <p className="text-[14px] text-ink-2">{state.error}</p>;
  if (!f) return <Working>Replaying how the audit was done…</Working>;
  return (
    <section aria-label="How the audit was done">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">How the audit was done</p>
          <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.02em]">{f.card.name}</h1>
          <p className="mt-0.5 text-[14px] text-muted">
            {f.role} · {f.department}
            {f.manager ? ` · reports to ${f.manager}` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          {done ? (
            <Btn
              size="sm"
              onClick={() => {
                setShown(1);
                setRun((r) => r + 1);
              }}
            >
              Replay
            </Btn>
          ) : (
            <Btn size="sm" onClick={() => setShown(steps.length)}>
              Skip to the end
            </Btn>
          )}
        </div>
      </div>
      <ol className="relative mt-6 space-y-5 border-l-2 border-line pl-6">
        {steps.slice(0, shown).map((s, i) => (
          <li key={`${run}-${i}`} className={shown === Infinity ? "relative" : "wb-tick-in relative"}>
            <span
              aria-hidden
              className={`absolute -left-[31px] top-1 h-3 w-3 rounded-full border-2 border-panel ${
                s.tone === "flag"
                  ? "bg-fraud"
                  : s.tone === "clear"
                    ? "bg-checked"
                    : s.tone === "open"
                      ? "bg-[#b45309]"
                      : "bg-ink-2"
              } ${i === shown - 1 && !done ? "wb-pulse" : ""}`}
            />
            <p className="flex items-center text-[14px] font-semibold">
              <span>{s.title}</span>
              <StepInfo open={info.has(i)} onToggle={() => toggleInfo(i)} title={s.title} />
            </p>
            <div className="mt-0.5 text-[14px] leading-relaxed text-ink-2">{s.body}</div>
            {s.source && <SourceChip source={s.source} className="mt-1.5" />}
            {info.has(i) && f && (
              <StepExplanation
                kind={s.kind}
                cacheKey={`${caseId}:${s.title}`}
                personId={f.card.person_id}
                question={`In two or three short sentences for an auditor: what does this step of the audit show about ${f.card.name}, and why does it matter? Step: "${s.title}". Finding: "${s.text}". Cite the ledger entries or documents behind it.`}
              />
            )}
          </li>
        ))}
      </ol>
      {!done && (
        <p className="mt-4 text-[13px] text-muted">Tap any evidence chip to see the rows or document behind it.</p>
      )}
    </section>
  );
}
