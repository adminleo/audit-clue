/**
 * The Guide (a tab of the docked drawer on Cases), "Tell me the story" (the case file read out hop by hop while the
 * drawer shows each source) and the per-case evidence pack. The Guide words and explains; the case file and the
 * auditor decide. Nothing here sends a request or records a decision.
 */
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { type WbCaseFile, WbSourceView, type WbSourceRef } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useLlmEnabled } from "../components/llm.ts";
import { useDrawer } from "./drawer.tsx";
import { usd } from "./format.ts";
import { Btn, SourceChip, STATE_LABEL, STRENGTH_LABEL } from "./ui.tsx";

const AskSource = z.union([
  z.object({ tx_id: z.string() }),
  z.object({ document_id: z.string(), quote: z.string() }),
  z.object({ zip_path: z.string() }),
]);
const Answer = z.object({
  sentences: z.array(z.object({ text: z.string(), sources: z.array(AskSource) })),
  dropped: z.int(),
});
const sourceOf = (s: z.infer<typeof AskSource>): WbSourceRef =>
  "tx_id" in s
    ? { source_id: `tx:${s.tx_id}`, label: s.tx_id }
    : "zip_path" in s
      ? { source_id: `zip:${s.zip_path}`, label: s.zip_path }
      : { source_id: `doc:${s.document_id}`, label: "document" };

/** The case file as a short sequence of steps, each with the source that proves it. */
export function storySteps(f: WbCaseFile): { title: string; text: string; source: WbSourceRef | null }[] {
  const first = f.card.name.split(" ")[0] ?? f.card.name;
  const steps = [
    {
      title: "Could they?",
      text: f.could.finding ?? `Nothing shows that ${first} could do it.`,
      source: f.could.source,
    },
    { title: "Did they?", text: f.did.finding ?? `Nothing shows that ${first} did it.`, source: f.did.source },
    { title: "Did they gain?", text: f.gain.finding ?? `No gain found for ${first}.`, source: f.gain.source },
  ];
  for (const e of f.explanations)
    steps.push({
      title: e.status === "explains" ? "This explains it" : e.status === "open" ? "Still open" : "Ruled out",
      text: `${e.question} ${e.reason}`,
      source: e.source,
    });
  steps.push({
    title: "Where it stands",
    text: `${STATE_LABEL[f.card.state]}, ${STRENGTH_LABEL[f.card.strength].toLowerCase()}, ${usd(f.card.amount)} at stake. Next: ${f.your_call.label}. ${f.your_call.consequence}`,
    source: null,
  });
  return steps;
}

/**
 * "Tell me the story": replaces the case file for a moment and walks it step by step; each step opens its source
 * in the docked drawer next to it.
 */
export function StoryView({ file, onDone }: { file: WbCaseFile; onDone: () => void }) {
  const { open } = useDrawer();
  const steps = storySteps(file);
  const [shown, setShown] = useState(1);
  useEffect(() => {
    const src = steps[shown - 1]?.source;
    if (src) open(src.source_id);
    if (shown >= steps.length) return;
    const t = setTimeout(() => setShown((n) => n + 1), 2200);
    return () => clearTimeout(t);
    // steps derive from `file`; re-running on every render would restart the timer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, file.card.case_id, open]);
  return (
    <article className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">The story</p>
          <h1 className="mt-1 text-[24px] font-semibold tracking-[-0.02em]">{file.card.name}</h1>
        </div>
        <Btn size="sm" onClick={onDone}>
          {shown >= steps.length ? "Back to the case file" : "Stop"}
        </Btn>
      </header>
      <ol className="flex flex-col gap-4">
        {steps.slice(0, shown).map((s, i) => (
          <li key={i} className="wb-story-step flex gap-4">
            <span className="num mt-0.5 w-5 shrink-0 text-[13px] text-faint">{i + 1}</span>
            <div className="min-w-0 flex-1 border-l-2 border-line pl-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">{s.title}</p>
              <p className="mt-1 text-[15px] leading-snug text-ink">{s.text}</p>
              {s.source && <SourceChip source={s.source} className="mt-1.5" />}
            </div>
          </li>
        ))}
      </ol>
      {shown < steps.length && <p className="text-[13px] text-muted">Each step opens its source on the right…</p>}
    </article>
  );
}

type Msg = { id: number; from: "guide" | "you"; body: ReactNode; gemini?: boolean };

/** The Guide tab: follows the open case, explains it in plain words, answers questions with sources. */
export function CaseGuide({ file, onStory }: { file: WbCaseFile | undefined; onStory: () => void }) {
  const llm = useLlmEnabled();
  const { open } = useDrawer();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const end = useRef<HTMLDivElement>(null);
  const say = (m: Omit<Msg, "id">) => setMsgs((xs) => [...xs, { ...m, id: xs.length + 1 }]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs.length, busy]);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  if (!file) return <div className="p-6 text-[13px] text-muted">Open a case and I will walk you through it.</div>;
  const first = file.card.name.split(" ")[0] ?? file.card.name;

  async function ask(q: string) {
    say({ from: "you", body: q });
    if (!llm) {
      say({ from: "guide", body: "Free questions need Gemini, which is not configured on this server." });
      return;
    }
    setSecs(0);
    setBusy(true);
    try {
      const a = await api("/api/llm/ask", Answer, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, person_id: file!.card.person_id }),
      });
      say({
        from: "guide",
        gemini: true,
        body: a.sentences.length ? (
          <>
            {a.sentences.map((s, i) => (
              <p key={i} className="mt-1.5 first:mt-0">
                {s.text}{" "}
                {s.sources.map((src, j) => (
                  <SourceChip key={j} source={sourceOf(src)} className="mx-0.5" />
                ))}
              </p>
            ))}
            {a.dropped > 0 && (
              <p className="mt-2 text-[12px] text-muted">
                {a.dropped} sentence{a.dropped === 1 ? "" : "s"} without a source removed.
              </p>
            )}
          </>
        ) : (
          "Nothing in our data answers that with a source."
        ),
      });
    } catch (err) {
      say({ from: "guide", body: `Gemini did not answer: ${(err as Error).message}` });
    }
    setBusy(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = text.trim();
    if (!q || busy) return;
    setText("");
    if (/story/i.test(q)) onStory();
    else void ask(q);
  }

  const now: Msg = {
    id: 0,
    from: "guide",
    body: (
      <>
        <p>
          <span className="font-semibold">{file.card.name}</span>: {file.card.reason}.
        </p>
        <p className="mt-2">
          {STATE_LABEL[file.card.state]} · {STRENGTH_LABEL[file.card.strength].toLowerCase()} · {usd(file.card.amount)}{" "}
          at stake
          {file.card.decided ? "" : " · placed by the AI, not decided yet"}.
        </p>
        <p className="mt-2">
          Next: <span className="font-medium">{file.your_call.label}</span>. {file.your_call.consequence}
        </p>
        {file.suggest_clear && <p className="mt-2 text-checked">An innocent explanation fits: consider clearing.</p>}
      </>
    ),
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="flex flex-col gap-5 text-[14px] leading-relaxed">
          {[now, ...msgs].map((m) =>
            m.from === "you" ? (
              <p key={m.id} className="self-end rounded-2xl rounded-br-md bg-ink px-3.5 py-2 text-white">
                {m.body}
              </p>
            ) : (
              <div key={m.id}>
                <div className="text-ink">{m.body}</div>
                {m.id === 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Btn size="sm" kind="primary" onClick={onStory}>
                      Tell me the story
                    </Btn>
                    <Btn size="sm" onClick={() => open(file.default_source)}>
                      Show the main evidence
                    </Btn>
                  </div>
                )}
                <p className="mt-1.5 text-[11px] text-faint">
                  {m.gemini ? "Worded by Gemini · only sentences with a source are kept" : "From the case file"}
                </p>
              </div>
            ),
          )}
          {busy && (
            <p className="text-[13px] text-muted">
              Reading the cases and the ledger… <span className="num">{secs}</span> s
              {secs >= 5 && " · this can take up to 30 s"}
            </p>
          )}
          <div ref={end} />
        </div>
      </div>
      <form onSubmit={submit} className="border-t border-line px-5 py-3">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {["Tell me the story", `Who approved ${first}'s entries?`, `Why is ${first} a case?`].map((s) => (
            <button
              key={s}
              type="button"
              disabled={busy}
              onClick={() => (/story/i.test(s) ? onStory() : void ask(s))}
              className="rounded-full border border-line-2 px-2.5 py-0.5 text-[12px] text-ink-2 hover:border-ink-2 disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
            aria-label="Ask the Guide"
            placeholder={`Ask about ${first}…`}
            className="min-w-0 flex-1 rounded-lg border border-line-2 bg-panel px-3 py-1.5 text-[14px] outline-none focus:border-ink-2"
          />
          <Btn size="sm" kind="primary" type="submit" disabled={busy || !text.trim()}>
            Ask
          </Btn>
        </div>
      </form>
    </div>
  );
}

// ---- evidence pack ---------------------------------------------------------------------------------

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * One self-contained HTML page per case for an auditor: each claim with the rows or passage behind it, the
 * innocent explanations checked, what was done, and the auditor's decisions. Fetches the sources it cites.
 */
export async function caseEvidencePack(f: WbCaseFile): Promise<string> {
  const refs = [
    f.could.source,
    f.did.source,
    f.gain.source,
    ...f.explanations.map((e) => e.source),
    ...f.done.map((d) => d.source),
  ]
    .filter((r): r is WbSourceRef => !!r)
    .filter((r, i, all) => all.findIndex((x) => x.source_id === r.source_id) === i)
    .slice(0, 12);
  const views = new Map<string, z.infer<typeof WbSourceView>>();
  await Promise.all(
    refs.map((r) =>
      api(`/api/wb/source?id=${encodeURIComponent(r.source_id)}`, WbSourceView).then(
        (v) => void views.set(r.source_id, v),
        () => undefined,
      ),
    ),
  );
  const proof = (r: WbSourceRef | null) => {
    if (!r) return "";
    const v = views.get(r.source_id);
    if (!v) return `<p class="src">Source: <code>${esc(r.label)}</code></p>`;
    const rows = v.rows
      ? `<table><tr>${v.rows.columns.map((c) => `<th>${esc(c.label)}</th>`).join("")}</tr>${v.rows.rows
          .slice(0, 15)
          .map(
            (row) =>
              `<tr${row.highlight ? ' class="hl"' : ""}>${row.cells.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`,
          )
          .join(
            "",
          )}</table><p class="src">${v.rows.shown < v.rows.total ? `First ${Math.min(15, v.rows.shown)} of ${v.rows.total} rows` : `${v.rows.total} rows`}</p>`
      : "";
    const passage = v.passage
      ? (() => {
          const t = v.passage.text;
          const hs = [...v.passage.highlights].sort((a, b) => a.start - b.start);
          let at = 0;
          let out = "";
          for (const h of hs) {
            out += esc(t.slice(at, h.start)) + `<mark>${esc(t.slice(h.start, h.end))}</mark>`;
            at = h.end;
          }
          return `<blockquote>${out + esc(t.slice(at))}</blockquote>`;
        })()
      : "";
    return `<div class="proof"><p class="src"><b>${esc(v.title)}</b> · ${esc(v.scope)}</p>${rows}${passage}<p class="src">How: ${esc(v.computed.rule)}</p></div>`;
  };
  const c = f.card;
  const q = (label: string, x: WbCaseFile["could"]) =>
    `<h3>${label}</h3><p>${esc(x.finding ?? "Nothing found.")}</p>${proof(x.source)}`;
  const explanations = f.explanations
    .map((e) => `<li><b>${esc(e.status)}</b>: ${esc(e.question)} ${esc(e.reason)}${proof(e.source)}</li>`)
    .join("");
  const done = f.done.map((d) => `<li>${esc(d.text)}</li>`).join("");
  const decided = c.decided
    ? `Decided by ${esc(c.decided.by)} on ${esc(c.decided.at.slice(0, 16).replace("T", " "))}`
    : "Placed by the AI; no auditor decision yet";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Evidence pack · ${esc(c.name)}</title><style>
body{font:15px/1.55 Inter,system-ui,sans-serif;color:#0e0f11;max-width:860px;margin:40px auto;padding:0 20px}
h1{font-size:28px;margin:4px 0}h2{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#6b7079;margin:32px 0 8px}h3{font-size:15px;margin:18px 0 4px}
.meta,.src{color:#6b7079;font-size:13px}code{font:12px ui-monospace,monospace;background:#eef1fd;color:#2547d0;padding:1px 5px;border-radius:4px}
table{width:100%;border-collapse:collapse;font-size:12px;margin-top:6px}td,th{border-top:1px solid #e6e6e3;padding:4px 6px 4px 0;text-align:left;vertical-align:top}tr.hl td{background:#eef1fd}
blockquote{margin:8px 0;padding:10px 14px;background:#f7f7f5;border-radius:6px;white-space:pre-wrap;font-size:13px}mark{background:#dbe3ff}
.proof{margin:6px 0 0 0;padding-left:12px;border-left:2px solid #e6e6e3}footer{margin-top:40px;color:#6b7079;font-size:12px}
</style></head><body>
<p class="meta">Audit Clue · evidence pack · ${esc(c.case_id)} · ${esc(c.person_id)}</p>
<h1>${esc(c.name)}</h1>
<p class="meta">${esc(f.role)} · ${esc(f.department)}${f.manager ? ` · reports to ${esc(f.manager)}` : ""}</p>
<p>${esc(STATE_LABEL[c.state])}${c.conclusion ? ` · ${esc(c.conclusion)}` : ""} · ${esc(STRENGTH_LABEL[c.strength])} · ${esc(usd(c.amount))} at stake · ${decided}</p>
<h2>The case</h2>${q("Could they?", f.could)}${q("Did they?", f.did)}${q("Did they gain?", f.gain)}
<h2>Innocent explanations checked</h2>${explanations ? `<ul>${explanations}</ul>` : "<p class=meta>None applies to this kind of finding.</p>"}
<h2>Done</h2><ul>${done}</ul>
<h2>Next</h2><p>${esc(f.your_call.label)}: ${esc(f.your_call.consequence)}</p>
<footer>Generated ${esc(new Date().toISOString().slice(0, 16).replace("T", " "))} UTC from the workbench case file and the sources it cites. Machine-worded chat is not part of this pack.</footer>
</body></html>`;
}

export function download(html: string, name: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `evidence-pack-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
