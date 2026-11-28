/**
 * How the audit was done, replayed for one person: the books scanned, the red flags tripped, could / did / gain,
 * the innocent explanations ruled out, what was checked and where it stands. Each step carries its evidence (a
 * chip that opens it beside the replay). Plus "Ask about this evidence": a question to Gemini about the evidence
 * that is open, answered with sources. Read-only: nothing here requests documents or records a decision.
 */
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { z } from "zod";
import { WbCaseFile, WbProgress, type WbSourceRef, WbSourceView, WbTest } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useLlmEnabled } from "../components/llm.ts";
import { useWb } from "./data.tsx";
import { useDrawer } from "./drawer.tsx";
import { n, usd } from "./format.ts";
import { sourceOf } from "./guide.tsx";
import { Btn, SourceChip, STATE_LABEL, STRENGTH_LABEL, Working } from "./ui.tsx";

const Tests = z.array(WbTest);
const STEP_MS = 900;

type Step = { title: string; body: ReactNode; source?: WbSourceRef | null; tone?: "flag" | "clear" | "open" };

const EXPLANATION: Record<string, { word: string; tone: Step["tone"] }> = {
  unlikely: { word: "Ruled out", tone: "flag" },
  open: { word: "Still open", tone: "open" },
  explains: { word: "Explains it", tone: "clear" },
};

export function AuditReplay({ caseId, onDecide }: { caseId: string; onDecide: () => void }) {
  const state = useWb(`/api/wb/cases/${caseId}`, WbCaseFile);
  const tests = useWb("/api/wb/tests", Tests);
  const progress = useWb("/api/wb/progress", WbProgress);
  const f = state.data?.card.case_id === caseId ? state.data : undefined;
  const [shown, setShown] = useState(1);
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
          <div className="mt-3">
            <Btn size="sm" kind="primary" onClick={onDecide}>
              Make the call
            </Btn>
          </div>
        </>
      ),
    });
  }

  // Steps appear one after another; "Replay" starts over.
  useEffect(() => {
    if (!f || shown >= steps.length) return;
    const t = setTimeout(() => setShown((s) => s + 1), STEP_MS);
    return () => clearTimeout(t);
  }, [f, shown, steps.length, run]);

  if (state.error) return <p className="text-[14px] text-ink-2">{state.error}</p>;
  if (!f) return <Working>Replaying how the audit was done…</Working>;
  const done = shown >= steps.length;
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
          <li key={`${run}-${i}`} className="wb-tick-in relative">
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

const AskSource = z.union([
  z.object({ tx_id: z.string() }),
  z.object({ document_id: z.string(), quote: z.string() }),
  z.object({ zip_path: z.string() }),
]);
const Answer = z.object({
  sentences: z.array(z.object({ text: z.string(), sources: z.array(AskSource) })),
  dropped: z.int(),
});

/** "Ask about this evidence": a question about the evidence that is open, answered by Gemini with sources. */
export function EvidenceAsk({ personId }: { personId: string }) {
  const llm = useLlmEnabled();
  const { stack } = useDrawer();
  const id = stack.at(-1) ?? null;
  const view = useWb(id ? `/api/wb/source?id=${encodeURIComponent(id)}` : null, WbSourceView);
  const title = view.data?.source_id === id ? view.data.title.replace(/^Source · /, "") : null;
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const [answer, setAnswer] = useState<{ q: string; a: z.infer<typeof Answer> } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  async function ask(e: FormEvent) {
    e.preventDefault();
    const question = q.trim();
    if (!question || busy) return;
    setBusy(true);
    setSecs(0);
    setError(null);
    try {
      const a = await api("/api/llm/ask", Answer, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: title ? `${question} (About the evidence “${title}”.)` : question,
          person_id: personId,
        }),
      });
      setAnswer({ q: question, a });
      setQ("");
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  if (!llm) return null;
  return (
    <div className="border-t border-line bg-bg/60 px-5 py-4">
      {answer && (
        <div className="mb-3 max-h-[220px] overflow-y-auto text-[14px] leading-relaxed">
          <p className="text-[12px] text-muted">You asked: {answer.q}</p>
          {answer.a.sentences.length ? (
            answer.a.sentences.map((s, i) => (
              <p key={i} className="mt-1.5">
                {s.text}{" "}
                {s.sources.map((src, j) => (
                  <SourceChip key={j} source={sourceOf(src)} className="mx-0.5" />
                ))}
              </p>
            ))
          ) : (
            <p className="mt-1.5 text-muted">Nothing in our data answers that with a source.</p>
          )}
          <p className="mt-1.5 text-[11px] text-faint">Worded by Gemini · only sentences with a source are kept</p>
        </div>
      )}
      {error && <p className="mb-2 text-[13px] text-fraud">{error}</p>}
      <form onSubmit={ask} className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={500}
          aria-label="Ask about this evidence"
          placeholder={title ? `Ask about “${title}”…` : "Ask about this person's evidence…"}
          className="min-w-0 flex-1 rounded-lg border border-line-2 bg-panel px-3 py-2 text-[14px] outline-none focus:border-ink-2"
        />
        <Btn size="sm" kind="primary" type="submit" disabled={busy || !q.trim()}>
          {busy ? `${secs} s…` : "Ask"}
        </Btn>
      </form>
    </div>
  );
}
