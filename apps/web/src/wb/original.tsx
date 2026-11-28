/**
 * A source's original, shown as itself on a sheet of paper: the PDF page (MuPDF), the HTML document as the company
 * sent it, the CSV as a ruled sheet, the image. The quotes the evidence relies on get a highlighter stroke that
 * sweeps in once the sheet has landed. Only files already received or in the records zip are read: nothing here
 * requests a document.
 */
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { type WbOriginal, WbSourceView } from "@audit-clue/contracts";
import { TabIndicator } from "../motion.tsx";
import { PdfViewer } from "../pdf/PdfViewer.tsx";
import { useWb } from "./data.tsx";
import { Working } from "./ui.tsx";

const KIND_WORD: Record<WbOriginal["kind"], string> = {
  pdf: "PDF",
  html: "Document",
  csv: "Sheet",
  image: "Image",
  text: "Text",
};

/** Plain-text fetch of an original (same session cookie as the API). */
function useText(url: string | null) {
  const [state, setState] = useState<{ url: string; text?: string; error?: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    fetch(url, { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const text = await r.text();
        if (live) setState({ url, text });
      })
      .catch((err: Error) => live && setState({ url, error: err.message }));
    return () => {
      live = false;
    };
  }, [url]);
  return state?.url === url ? state : null;
}

// ---- HTML --------------------------------------------------------------------------------------

/** Inside the document's own frame: the highlighter, and nothing that could run or load. */
const FRAME_CSS = `
  html { background: #fff; }
  body { margin: 28px 32px; }
  mark.ac-quote {
    color: inherit;
    background: linear-gradient(104deg, rgba(253,224,71,0) 0.9%, rgba(253,224,71,.85) 2.4%, rgba(253,214,61,.6) 6%, rgba(253,224,71,.4) 93%, rgba(253,224,71,0) 96%) no-repeat 0 60% / 0% 72%;
    border-radius: 3px;
    padding: 0 .1em;
    animation: ac-sweep 700ms 620ms cubic-bezier(.2,.8,.2,1) forwards;
  }
  @keyframes ac-sweep { to { background-size: 100% 72%; } }
  mark.ac-cited { animation: none; background-size: 100% 72%; }
  @media (prefers-reduced-motion: reduce) { mark.ac-quote { animation: none; background-size: 100% 72%; } }
`;

/** Wraps every occurrence of each quote in the document's text with a highlighter mark. */
function markQuotes(doc: Document, quotes: string[]) {
  for (const quote of quotes.filter((q) => q.trim().length >= 3)) {
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const hits: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue?.includes(quote)) hits.push(n as Text);
    for (const node of hits) {
      const at = node.nodeValue!.indexOf(quote);
      const mid = node.splitText(at);
      mid.splitText(quote.length);
      const mark = doc.createElement("mark");
      mark.className = "ac-quote";
      mid.replaceWith(mark);
      mark.append(mid);
    }
  }
}

/**
 * The company's HTML, made inert: parsed (never executed) here, scripts, frames, forms, external loads and event
 * handlers removed, a strict CSP added, and shown in a sandbox without scripts.
 */
function inertHtml(html: string, quotes: string[]) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc
    .querySelectorAll("script, iframe, frame, object, embed, form, link, base, meta[http-equiv]")
    .forEach((e) => e.remove());
  doc.querySelectorAll("*").forEach((e) => {
    for (const a of [...e.attributes])
      if (/^on/i.test(a.name) || (/^(src|href|action|xlink:href)$/i.test(a.name) && !a.value.startsWith("data:")))
        e.removeAttribute(a.name);
  });
  markQuotes(doc, quotes);
  const csp = doc.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";
  const style = doc.createElement("style");
  style.textContent = FRAME_CSS;
  doc.head.prepend(csp);
  doc.head.append(style);
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

function HtmlOriginal({ original }: { original: WbOriginal }) {
  const res = useText(original.url);
  const text = res?.text;
  const quotes = original.quotes;
  const srcDoc = useMemo(() => (text ? inertHtml(text, quotes) : null), [text, quotes]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(480);
  if (res?.error)
    return (
      <p className="p-5 text-[13px] text-ink-2">
        Could not open {original.name}: {res.error}
      </p>
    );
  if (!srcDoc) return <Working>Opening {original.name}…</Working>;
  return (
    <iframe
      ref={frame}
      title={original.name}
      // Same origin only so the page can measure it and scroll to the first quote; without allow-scripts nothing in
      // the document can run.
      sandbox="allow-same-origin"
      srcDoc={srcDoc}
      style={{ height }}
      className="block w-full border-0 bg-white"
      onLoad={() => {
        const d = frame.current?.contentDocument;
        if (!d) return;
        // A page laid out wider than the panel is scaled down to fit, like a sheet seen whole.
        const fit = Math.max(Math.min(frame.current!.clientWidth / d.documentElement.scrollWidth, 1), 0.45);
        const natural = d.body.getBoundingClientRect().height + 56;
        if (fit < 1) d.documentElement.style.zoom = String(fit);
        setHeight(Math.min(Math.max(natural * fit, 160), 1600));
        d.querySelector("mark.ac-quote")?.scrollIntoView({ block: "center" });
      }}
    />
  );
}

// ---- CSV ---------------------------------------------------------------------------------------

/** RFC 4180-ish: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((x) => x.trim()));
}

const SHEET_ROWS = 400;

/** One line of a sheet: its number in the file, its cells, and whether it is a line the claim rests on. */
export type SheetRow = { n: number; cells: ReactNode[]; highlight?: boolean };

/**
 * Every sheet looks the same, whether it is a received CSV or lines read from the ledger or the records: numbered
 * lines, monospace, one line per row (scroll sideways for long ones), the header kept in view.
 */
export function SheetTable({ head, rows, numeric = [] }: { head: string[]; rows: SheetRow[]; numeric?: boolean[] }) {
  return (
    <div className="max-h-[64vh] overflow-auto">
      <table className="num w-full border-collapse text-[11.5px] leading-[22px]">
        <thead className="sticky top-0 z-[1] bg-[#fbfaf7]">
          <tr>
            <th className="w-8 border-b border-r border-[#e8e2d6] px-2 text-right font-normal text-faint" />
            {head.map((h, i) => (
              <th
                key={i}
                className={`whitespace-nowrap border-b border-[#e8e2d6] px-2 font-semibold text-ink-2 ${numeric[i] ? "text-right" : "text-left"}`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.n}
              data-key-row={r.highlight || undefined}
              className={r.highlight ? "bg-accent-soft/70" : "odd:bg-[#fdfcf9]"}
            >
              <td className="border-r border-[#e8e2d6] px-2 text-right text-faint">{r.n}</td>
              {r.cells.map((cell, j) => (
                <td
                  key={j}
                  className={`whitespace-nowrap border-b border-[#f0ebe1] px-2 ${numeric[j] ? "text-right" : ""}`}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CsvOriginal({ original }: { original: WbOriginal }) {
  const res = useText(original.url);
  const text = res?.text;
  const rows = useMemo(() => (text ? parseCsv(text) : null), [text]);
  if (res?.error)
    return (
      <p className="p-5 text-[13px] text-ink-2">
        Could not open {original.name}: {res.error}
      </p>
    );
  if (!rows) return <Working>Opening {original.name}…</Working>;
  const [head, ...body] = rows;
  const marked = (cell: string) =>
    original.quotes.some((q) => q && (cell.includes(q) || (cell && q.includes(cell) && cell.length > 3)));
  return (
    <>
      <SheetTable
        head={head ?? []}
        rows={body.slice(0, SHEET_ROWS).map((r, i) => ({
          n: i + 1,
          cells: r.map((cell, j) =>
            marked(cell) ? (
              <mark key={j} className="wb-quote">
                {cell}
              </mark>
            ) : (
              cell
            ),
          ),
        }))}
      />
      {body.length > SHEET_ROWS && (
        <p className="px-3 py-2 text-[12px] text-muted">
          First {SHEET_ROWS} of {body.length} rows. The whole file opens with “Open the file”.
        </p>
      )}
    </>
  );
}

// ---- the sheet ---------------------------------------------------------------------------------

/** Lines read from a sheet (the ledger, payroll, a records CSV) on the same paper as an original. */
export function SheetFrame({ name, children }: { name: string; children: ReactNode }) {
  return (
    <figure className="wb-paper mt-5">
      <figcaption className="flex items-center gap-2 border-b border-[#ece6da] px-3.5 py-2 text-[12px]">
        <span className="rounded bg-[#f3efe6] px-1.5 py-px text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-2">
          Sheet
        </span>
        <span className="min-w-0 flex-1 truncate text-ink-2" title={name}>
          {name}
        </span>
      </figcaption>
      {children}
    </figure>
  );
}

/** One original on paper: a small file tab on top, the file itself below, a link to open it alone. */
export function OriginalView({ original }: { original: WbOriginal }) {
  const body =
    original.kind === "pdf" ? (
      <PdfViewer
        key={original.url}
        url={original.url}
        name={original.name}
        highlights={original.quotes}
        className="h-[64vh] overflow-hidden"
      />
    ) : original.kind === "html" ? (
      <HtmlOriginal original={original} />
    ) : original.kind === "csv" ? (
      <CsvOriginal original={original} />
    ) : original.kind === "image" ? (
      <img src={original.url} alt={original.name} className="block w-full" />
    ) : (
      <TextOriginal original={original} />
    );
  return (
    <figure className="wb-paper mt-5">
      <figcaption className="flex items-center gap-2 border-b border-[#ece6da] px-3.5 py-2 text-[12px]">
        <span className="rounded bg-[#f3efe6] px-1.5 py-px font-medium uppercase tracking-[0.06em] text-[10.5px] text-ink-2">
          {KIND_WORD[original.kind]}
        </span>
        <span className="min-w-0 flex-1 truncate text-ink-2" title={original.name}>
          {original.name}
        </span>
        {original.quotes.length > 0 && (
          <span className="whitespace-nowrap text-muted">
            {original.quotes.length} {original.quotes.length === 1 ? "quote" : "quotes"} marked
          </span>
        )}
        <a
          href={original.url}
          target="_blank"
          rel="noreferrer"
          className="whitespace-nowrap text-accent hover:underline"
        >
          Open the file
        </a>
      </figcaption>
      {body}
    </figure>
  );
}

function TextOriginal({ original }: { original: WbOriginal }) {
  const res = useText(original.url);
  if (res?.error)
    return (
      <p className="p-5 text-[13px] text-ink-2">
        Could not open {original.name}: {res.error}
      </p>
    );
  if (!res?.text) return <Working>Opening {original.name}…</Working>;
  return (
    <pre className="max-h-[64vh] overflow-auto whitespace-pre-wrap p-5 text-[12.5px] leading-relaxed">{res.text}</pre>
  );
}

/**
 * The paper behind a ledger entry: every document already received for it, as tabs, the chosen one on paper.
 * Reads the cache only; an entry nobody requested says so instead of offering a request here.
 */
export function EntryOriginals({ originals }: { originals: WbSourceView["originals"] }) {
  // Open on the most telling paper: a document (PDF, HTML, image) before a data sheet.
  const [pick, setPick] = useState(() =>
    Math.max(
      0,
      originals.findIndex((o) => o.kind !== "csv" && o.kind !== "text"),
    ),
  );
  const chosen = originals[Math.min(pick, originals.length - 1)];
  const tabs = useId();
  const state = useWb(chosen ? `/api/wb/source?id=${encodeURIComponent(chosen.source_id)}` : null, WbSourceView);
  const v = state.data?.source_id === chosen?.source_id ? state.data : undefined;
  if (!originals.length) return null;
  return (
    <section className="mt-5" aria-label="Documents received for this entry">
      <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
        The paper behind this entry · {originals.length}
      </p>
      <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1" role="tablist">
        {originals.map((o, i) => (
          <button
            key={o.source_id}
            role="tab"
            aria-selected={i === pick}
            onClick={() => setPick(i)}
            title={o.name}
            className={`relative max-w-[220px] shrink-0 rounded-t-lg border border-b-0 border-transparent px-3 py-1.5 text-[12px] transition ${
              i === pick ? "font-medium text-ink" : "text-muted hover:text-ink"
            }`}
          >
            {i === pick && (
              <TabIndicator
                id={`originals-${tabs}`}
                className="-inset-x-px -top-px bottom-0 rounded-t-lg border border-b-0 border-[#e3dccd] bg-[#fbfaf7]"
              />
            )}
            <span className="relative z-10 block truncate">{o.name.replace(/[-_]/g, " ").replace(/\.\w+$/, "")}</span>
          </button>
        ))}
      </div>
      {state.error && <p className="mt-3 text-[13px] text-ink-2">Could not open it: {state.error}</p>}
      {!v?.original && !state.error && <Working>Opening the document…</Working>}
      {v?.original && (
        <div key={chosen!.source_id} className="wb-tick-in -mt-px">
          <OriginalView original={v.original} />
        </div>
      )}
    </section>
  );
}
