import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { api } from "../api.ts";
import { useLlmEnabled } from "./NextStepCard.tsx";

const Source = z.union([
  z.object({ tx_id: z.string() }),
  z.object({ document_id: z.string(), quote: z.string() }),
  z.object({ zip_path: z.string() }),
]);
type Source = z.infer<typeof Source>;

const Answer = z.object({
  sentences: z.array(z.object({ text: z.string(), sources: z.array(Source) })),
  dropped: z.int(),
  tools_used: z.array(z.string()),
});

function SourceLink({ s }: { s: Source }) {
  if ("tx_id" in s)
    return (
      <Link to={`/app/entry/${s.tx_id}`} className="num">
        {s.tx_id}
      </Link>
    );
  if ("zip_path" in s)
    return (
      <Link to={`/app/zip/${s.zip_path}`} className="num">
        records/{s.zip_path}
      </Link>
    );
  return (
    <Link to={`/app/doc/${s.document_id}`} title={s.quote}>
      <span className="num">{s.document_id}</span> “{s.quote.length > 60 ? `${s.quote.slice(0, 60)}…` : s.quote}”
    </Link>
  );
}

/** "Ask the case": Gemini answers from our own API data; every sentence shown carries its source. */
export function AskPanel({ personId }: { personId?: string }) {
  const enabled = useLlmEnabled();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<z.infer<typeof Answer> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setAnswer(
        await api("/api/llm/ask", Answer, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(personId ? { question, person_id: personId } : { question }),
        }),
      );
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  if (!enabled) return null;
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <p className="text-[12px] text-muted">Ask the case</p>
      <form className="mt-2 flex gap-2" onSubmit={submit}>
        <input
          type="text"
          className="min-w-0 flex-1 rounded-lg border border-line-2 bg-panel px-2.5 py-1.5 text-[14px]"
          placeholder="Who approved the invoices for this supplier?"
          value={question}
          maxLength={500}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button
          type="submit"
          disabled={busy || question.trim().length < 3}
          className="rounded-lg bg-ink px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-40"
        >
          {busy ? "Looking…" : "Ask"}
        </button>
      </form>
      {error && <p className="error mt-2 text-[13px]">{error}</p>}
      {answer && (
        <div className="mt-3 space-y-2">
          {answer.sentences.length === 0 && (
            <p className="text-muted">Nothing in our data answers this with a source.</p>
          )}
          {answer.sentences.map((s, i) => (
            <div key={i}>
              <p className="text-ink-2">{s.text}</p>
              <p className="mt-0.5 flex flex-wrap gap-x-3 text-[12px]">
                {s.sources.map((src, j) => (
                  <SourceLink key={j} s={src} />
                ))}
              </p>
            </div>
          ))}
          <p className="text-[11px] text-faint">
            Gemini, read-only{answer.tools_used.length > 0 && ` · looked at ${answer.tools_used.join(", ")}`}
            {answer.dropped > 0 && ` · ${answer.dropped} unsourced sentence(s) removed`}
          </p>
        </div>
      )}
    </div>
  );
}
