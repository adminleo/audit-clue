/**
 * "What does this step mean?": an info button on each step of the audit replay. It opens what the step means in plain
 * words (fixed text, always there, no AI) and, when Gemini is on, Gemini's account of this step for this person,
 * kept only where a ledger entry or a document backs the sentence. Read-only: nothing is requested or decided.
 */
import { useEffect, useState } from "react";
import { z } from "zod";
import { api } from "../api.ts";
import { useLlmEnabled } from "../components/llm.ts";
import { AskSource, sourceOf } from "./guide.tsx";
import { SourceChip } from "./ui.tsx";

/** Which kind of step, for its plain meaning. */
export type StepKind = "scan" | "signs" | "could" | "did" | "gain" | "explanation" | "checked" | "stands";

export const STEP_MEANING: Record<StepKind, string> = {
  scan: "The audit starts from what is free: the whole ledger and the company's own records. Asking the company for a document costs a unit; reading these costs nothing.",
  signs:
    "Each warning sign is a test run over every ledger line. A person is listed when two or more independent signs point at them, when documents prove it, or when an auditor decided so. One sign alone is not enough.",
  could:
    "Opportunity: did their job, their access rights or their approval limits let them do this? Without the opportunity there is no case.",
  did: "The act: the entries they prepared, approved or pushed through that match the pattern, with the amounts.",
  gain: "The benefit: money that reached them or a party they control (their address, their account, their company). Without a gain it may be an error, not fraud.",
  explanation:
    "Before anyone is accused, the usual innocent reasons are checked against the records. Ruled out: the records do not support the innocent reason. Still open: a document would settle it. Explains it: this reason would clear the person.",
  checked: "What the tool verified on its own across the records, so the auditor does not have to.",
  stands:
    "Where the case is now and how strong the evidence is. The AI places a case; only an auditor confirms it, and only a proven accusation can be released.",
};

const Answer = z.object({
  sentences: z.array(z.object({ text: z.string(), sources: z.array(AskSource) })),
  dropped: z.int(),
});
type Answer = z.infer<typeof Answer>;

/** Answers already read this page session, per case and step. */
const answers = new Map<string, Answer>();

function GeminiAccount({ cacheKey, question, personId }: { cacheKey: string; question: string; personId: string }) {
  const [answer, setAnswer] = useState<Answer | null>(() => answers.get(cacheKey) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (answer) return;
    let live = true;
    const t = setInterval(() => live && setSecs((s) => s + 1), 1000);
    api("/api/llm/ask", Answer, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, person_id: personId }),
    })
      .then((a) => {
        answers.set(cacheKey, a);
        if (live) setAnswer(a);
      })
      .catch((err: Error) => live && setError(err.message))
      .finally(() => clearInterval(t));
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [answer, cacheKey, question, personId]);

  if (error) return <p className="mt-2 text-[13px] text-muted">Gemini could not answer: {error}</p>;
  if (!answer)
    return (
      <p className="mt-2 text-[13px] text-muted">
        Asking Gemini about this step for this person… <span className="num">{secs}</span> s
      </p>
    );
  return (
    <div className="mt-2 space-y-1.5 text-[13.5px] leading-relaxed">
      {answer.sentences.length ? (
        answer.sentences.map((s, i) => (
          <p key={i}>
            {s.text}{" "}
            {s.sources.map((src, j) => (
              <SourceChip key={j} source={sourceOf(src)} className="mx-0.5" />
            ))}
          </p>
        ))
      ) : (
        <p className="text-muted">Gemini found nothing it could back with a ledger entry or a document.</p>
      )}
      <p className="text-[11px] text-faint">Worded by Gemini · only sentences with a source are kept</p>
    </div>
  );
}

/** The info button beside a step's title; it opens the explanation under the step. */
export function StepInfo({ open, onToggle, title }: { open: boolean; onToggle: () => void; title: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={`What "${title}" means`}
      title="What this step means"
      className={`ml-1.5 inline-grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border text-[11px] font-semibold leading-none transition ${
        open ? "border-accent bg-accent text-white" : "border-line-2 text-muted hover:border-ink-2 hover:text-ink"
      }`}
    >
      i
    </button>
  );
}

/** The explanation of one step: its plain meaning, then Gemini's account for this case. */
export function StepExplanation({
  kind,
  cacheKey,
  question,
  personId,
}: {
  kind: StepKind;
  cacheKey: string;
  question: string;
  personId: string;
}) {
  const llm = useLlmEnabled();
  return (
    <div className="mt-2 rounded-lg border border-line bg-bg/70 px-3.5 py-3">
      <p className="text-[13px] leading-relaxed text-ink-2">{STEP_MEANING[kind]}</p>
      {llm && (
        <div className="mt-2 border-t border-line pt-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">For this case</p>
          <GeminiAccount cacheKey={cacheKey} question={question} personId={personId} />
        </div>
      )}
    </div>
  );
}
