/**
 * How the audit was done, replayed for one person: the books scanned, the red flags tripped, could / did / gain,
 * the innocent explanations ruled out, what was checked and where it stands. Each step carries its evidence (a
 * chip that opens it beside the replay). Questions go to the Chat tab ("Ask about this in Chat").
 * Read-only: nothing here requests documents or records a decision.
 */
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { WbCaseFile, WbProgress, type WbSourceRef, WbSourceView, WbTest } from "@audit-clue/contracts";
import { useWb } from "./data.tsx";
import { RelatedReviews } from "../pages/ExpenseReviews.tsx";
import { useDrawer } from "./drawer.tsx";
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

type Step = { title: string; body: ReactNode; source?: WbSourceRef | null; tone?: "flag" | "clear" | "open" };

const EXPLANATION: Record<string, { word: string; tone: Step["tone"] }> = {
  unlikely: { word: "Ruled out", tone: "flag" },
  open: { word: "Still open", tone: "open" },
  explains: { word: "Explains it", tone: "clear" },
};

const VERDICT: Record<string, { word: string; tone: string }> = {
  proven: { word: "Proven", tone: "text-checked" },
  strong: { word: "Strong, not proven", tone: "text-[#b45309]" },
  insufficient: { word: "Not enough yet", tone: "text-fraud" },
};

/**
 * The proof check (#26) for this person's accusation drafts, with the way on to the draft and Freigeben. Only
 * "proven" unlocks Freigeben.
 */
function ProofLine({ personId, proof }: { personId: string; proof: WbProgress["proof"] }) {
  const mine = proof.filter((d) => d.person_id === personId);
  if (!mine.length) return <p className="mt-2 text-[13px] text-muted">No accusation drafted for this person yet.</p>;
  return (
    <ul className="mt-2 space-y-1 text-[14px]">
      {mine.map((d) => {
        const v = d.verdict ? VERDICT[d.verdict] : null;
        return (
          <li key={d.draft_id}>
            Proof check: <span className={`font-medium ${v?.tone ?? "text-muted"}`}>{v?.word ?? "not run yet"}</span> ·{" "}
            <Link
              to={`/app/report/accusations/${encodeURIComponent(d.draft_id)}`}
              className="font-medium underline decoration-faint underline-offset-[3px]"
            >
              {d.verdict === "proven" ? "Review the accusation and Freigeben →" : "Check the accusation →"}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AuditReplay({ caseId, onDecide }: { caseId: string; onDecide: () => void }) {
  const state = useWb(`/api/wb/cases/${caseId}`, WbCaseFile);
  const tests = useWb("/api/wb/tests", Tests);
  const progress = useWb("/api/wb/progress", WbProgress);
  const f = state.data?.card.case_id === caseId ? state.data : undefined;
  // A case already replayed this session opens at the end (shown = Infinity), as if "Skip to the end" was pressed.
  const [shown, setShown] = useState(() => (replayedCases().includes(caseId) ? Infinity : 1));
  const [run, setRun] = useState(0);

  const steps: Step[] = [];
  if (f) {
    const p = progress.data;
    const flags = (tests.data ?? []).filter(
      (t) => t.unexplained > 0 && t.status !== "dismissed" && t.people.some((x) => x.person_id === f.card.person_id),
    );
    steps.push({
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
    const q = (label: string, x: WbCaseFile["could"]) =>
      steps.push({
        title: label,
        body: x.finding ?? "Nothing found.",
        source: x.source,
        tone: x.finding ? "flag" : "open",
      });
    q("Could they do it?", f.could);
    q("Did they do it?", f.did);
    q("Did they gain from it?", f.gain);
    for (const e of f.explanations)
      steps.push({
        title: `${EXPLANATION[e.status]?.word ?? e.status}: ${e.question}`,
        body: e.reason,
        source: e.source,
        tone: EXPLANATION[e.status]?.tone,
      });
    if (f.done.length)
      steps.push({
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
      title: "Where it stands",
      body: (
        <>
          <p>
            {STATE_LABEL[f.card.state]} · {STRENGTH_LABEL[f.card.strength].toLowerCase()} · {usd(f.card.amount)} at
            stake{f.card.decided ? "" : " · placed by the AI, your call"}.
          </p>
          <p className="mt-1">
            Next: <span className="font-medium">{f.your_call.label}</span>. {f.your_call.consequence}
          </p>
          <ProofLine personId={f.card.person_id} proof={p?.proof ?? []} />
          <RelatedReviews personId={f.card.person_id} />
          <div className="mt-3">
            <Btn size="sm" kind="primary" onClick={onDecide}>
              Make the call
            </Btn>
          </div>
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
            <p className="text-[14px] font-semibold">{s.title}</p>
            <div className="mt-0.5 text-[14px] leading-relaxed text-ink-2">{s.body}</div>
            {s.source && <SourceChip source={s.source} className="mt-1.5" />}
          </li>
        ))}
      </ol>
      {!done && (
        <p className="mt-4 text-[13px] text-muted">Tap any evidence chip to see the rows or document behind it.</p>
      )}
    </section>
  );
}

/**
 * "Ask about this in Chat": one link, no second chat. It opens the Chat tab on this person with a question about
 * the evidence that is open already filled in; the auditor edits or sends it there.
 */
export function AskInChat({ caseId }: { caseId: string }) {
  const { stack } = useDrawer();
  const id = stack.at(-1) ?? null;
  const view = useWb(id ? `/api/wb/source?id=${encodeURIComponent(id)}` : null, WbSourceView);
  const title = view.data?.source_id === id ? view.data.title.replace(/^Source · /, "") : null;
  const ask = title ? `What does “${title}” tell us, and what is still missing?` : "";
  const to = `/app/chat?case=${encodeURIComponent(caseId)}${ask ? `&ask=${encodeURIComponent(ask)}` : ""}`;
  return (
    <div className="border-t border-line bg-bg/60 px-5 py-3 text-[14px]">
      <Link to={to} className="font-medium text-ink underline-offset-4 hover:underline">
        {title ? `Ask about “${title}” in Chat →` : "Ask about this person in Chat →"}
      </Link>
    </div>
  );
}
