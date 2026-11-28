/**
 * "Tell me the story" (the case file read out step by step while the drawer shows each source), the per-case evidence
 * pack, and helpers the Chat screen shares. Nothing here sends a request or records a decision.
 */
import { useEffect, useState } from "react";
import { z } from "zod";
import { type WbCaseFile, WbSourceView, type WbSourceRef } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useDrawer } from "./drawer.tsx";
import { usd } from "./format.ts";
import { Btn, SourceChip, STATE_LABEL, STRENGTH_LABEL } from "./ui.tsx";

export const AskSource = z.union([
  z.object({ tx_id: z.string() }),
  z.object({ document_id: z.string(), quote: z.string() }),
  z.object({ zip_path: z.string() }),
]);
export const sourceOf = (s: z.infer<typeof AskSource>): WbSourceRef =>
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
