/**
 * Step 1, Intake: every file the engagement came with, read into fields.
 * `/app/intake` lists the files (the ones that need a look first); `/app/intake/<url-encoded file_id>` opens one:
 * the original on the left, what was read from it on the right. Hovering a field marks where it came from.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { type WbField, type WbIntakeFile, WbIntake, WbIntakeDoc } from "@audit-clue/contracts";
import { useDecide, useWb } from "./data.tsx";
import { n, of, when } from "./format.ts";
import { PdfViewer } from "../pdf/PdfViewer.tsx";
import { Btn, decidedTitle, draftBorder, Empty, ErrorLine, Tick, Working } from "./ui.tsx";

const PAGE = "mx-auto w-full max-w-[1200px] px-4 py-6 md:px-8 md:py-8";
const KIND: Record<WbIntakeFile["kind"], string> = { ledger: "Ledger", csv: "CSV", html: "HTML", pdf: "PDF" };

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** IDs, codes and amounts get the monospace face; words and dates in prose do not. */
const looksNumeric = (v: string) => /^[\w$€£%.,:/+-]{1,32}$/.test(v) && /\d/.test(v);

export function IntakeScreen() {
  const rest = useParams()["*"];
  return rest ? <FileView key={rest} fileId={safeDecode(rest)} /> : <FileList />;
}

/** "Read ✓" or "Check my reading": dashed until the auditor has decided, solid after. */
function ReadStatus({ file }: { file: WbIntakeFile }) {
  const check = file.status === "check";
  return (
    <span
      title={decidedTitle(file.decided)}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-medium ${draftBorder(file.decided)} ${
        check ? "border-open bg-open-soft text-open" : "border-checked/60 text-checked"
      }`}
    >
      {check ? (
        "Check my reading"
      ) : (
        <>
          <Tick className="h-3.5 w-3.5" />
          Read
        </>
      )}
    </span>
  );
}

const ROW_COLUMNS = "grid-cols-[56px_minmax(0,1fr)_84px_64px_220px]";

function FileGroup({ title, files, total }: { title: string; files: WbIntakeFile[]; total: number }) {
  if (files.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-2 text-[13px] font-semibold text-ink-2">
        {title} <span className="font-normal text-muted">· {of(files.length, total)} files</span>
      </h2>
      <div className="overflow-hidden rounded-xl border border-line bg-panel">
        <div className={`grid ${ROW_COLUMNS} gap-4 border-b border-line px-4 py-2 text-[12px] text-muted`}>
          <span>Kind</span>
          <span>File</span>
          <span className="text-right">Rows</span>
          <span className="text-right">Fields</span>
          <span>Status</span>
        </div>
        <ul className="divide-y divide-line">
          {files.map((f) => (
            <li key={f.file_id}>
              <Link
                to={`/app/intake/${encodeURIComponent(f.file_id)}`}
                title={decidedTitle(f.decided)}
                className={`grid ${ROW_COLUMNS} items-center gap-4 px-4 py-2.5 transition hover:bg-bg`}
              >
                <span className="text-[11px] uppercase tracking-wide text-faint">{KIND[f.kind]}</span>
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-medium">{f.title}</span>
                  {f.path !== f.title && <span className="num block truncate text-[12px] text-muted">{f.path}</span>}
                </span>
                <span className="num text-right text-[13px] text-ink-2">{f.rows === null ? "–" : n(f.rows)}</span>
                <span className="num text-right text-[13px] text-ink-2">{n(f.fields)}</span>
                <span className="flex min-w-0 flex-col items-start gap-0.5">
                  <ReadStatus file={f} />
                  {f.status === "check" && f.why && <span className="text-[12px] text-open">{f.why}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function FileList() {
  const { data, error } = useWb("/api/wb/intake", WbIntake);
  const check = data?.files.filter((f) => f.status === "check") ?? [];
  const read = data?.files.filter((f) => f.status === "read") ?? [];
  return (
    <div className={PAGE}>
      <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Intake</h1>
      {!data && !error && (
        <div className="mt-4">
          <Working>Reading records…</Working>
        </div>
      )}
      <ErrorLine error={error} />
      {data && data.files.length === 0 && (
        <div className="mt-4">
          <Empty>
            No files yet. Once the engagement’s records are loaded, each file shows up here with what was read from it.
          </Empty>
        </div>
      )}
      {data && data.files.length > 0 && (
        <>
          <p className="mt-1 text-[14px] text-ink-2">
            <strong className="font-semibold text-ink">{of(data.read, data.total)}</strong> files read
            {check.length > 0 && (
              <>
                {" "}
                · <span className="text-open">{of(check.length, data.total)} need a check</span>. Open a file to see
                where each field came from.
              </>
            )}
          </p>
          {check.length === 0 && (
            <p className="mt-1 text-[14px] text-muted">
              Every file is read. Next:{" "}
              <Link
                to="/app/rules"
                className="text-ink-2 underline decoration-faint underline-offset-[3px] hover:decoration-ink"
              >
                How it should work
              </Link>
              .
            </p>
          )}
          <FileGroup title="Check my reading" files={check} total={data.total} />
          <FileGroup title="Read" files={read} total={data.total} />
        </>
      )}
    </div>
  );
}

type Span = { start: number; end: number };
type Seg = { text: string; located: boolean; active: boolean };

const spanOf = (f: WbField): Span | null =>
  f.start !== null && f.end !== null && f.end > f.start ? { start: f.start, end: f.end } : null;

/** Cuts the original at every field boundary; `located` = some field came from here, `active` = the hovered one did. */
function cut(text: string, fields: WbField[], active: number | null): Seg[] {
  const spans = fields.map((f) => {
    const s = spanOf(f);
    return s && s.start < text.length ? { start: Math.max(0, s.start), end: Math.min(text.length, s.end) } : null;
  });
  const points = new Set([0, text.length]);
  for (const s of spans) {
    if (s) {
      points.add(s.start);
      points.add(s.end);
    }
  }
  const sorted = [...points].sort((a, b) => a - b);
  const hot = active === null ? null : (spans[active] ?? null);
  return sorted.slice(0, -1).map((from, i) => {
    const to = sorted[i + 1]!;
    return {
      text: text.slice(from, to),
      located: spans.some((s) => s !== null && s.start <= from && to <= s.end),
      active: hot !== null && hot.start <= from && to <= hot.end,
    };
  });
}

/** The original text; every place a field was read from is underlined, the hovered one is marked and scrolled to. */
function OriginalText({ text, fields, active }: { text: string; fields: WbField[]; active: number | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const segs = useMemo(() => cut(text, fields, active), [text, fields, active]);
  useEffect(() => {
    const box = scroller.current;
    const mark = box?.querySelector("mark");
    if (!box || !mark) return;
    const m = mark.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (m.top >= b.top + 8 && m.bottom <= b.bottom - 8) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollBy({ top: m.top - b.top - b.height / 2 + m.height / 2, behavior: calm ? "auto" : "smooth" });
  }, [active]);
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-auto px-5 py-4">
      <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-ink-2">
        {segs.map((s, i) =>
          s.active ? (
            <mark key={i} className="rounded-sm bg-accent-soft px-0.5 text-ink ring-1 ring-accent/40">
              {s.text}
            </mark>
          ) : s.located ? (
            <span key={i} className="underline decoration-faint decoration-dotted underline-offset-[3px]">
              {s.text}
            </span>
          ) : (
            s.text
          ),
        )}
      </pre>
    </div>
  );
}

function FieldRow({ field, active, onActive }: { field: WbField; active: boolean; onActive: (on: boolean) => void }) {
  const found = spanOf(field) !== null;
  return (
    <li
      tabIndex={0}
      onMouseEnter={() => onActive(true)}
      onMouseLeave={() => onActive(false)}
      onFocus={() => onActive(true)}
      onBlur={() => onActive(false)}
      className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 rounded-lg px-3 py-2 outline-none transition ${
        active ? "bg-accent-soft" : found ? "hover:bg-bg" : "bg-open-soft"
      }`}
    >
      <div className="min-w-0">
        <p className="text-[12px] text-muted">{field.name}</p>
        <p className={`break-words text-[14px] ${looksNumeric(field.value) ? "num" : ""}`}>{field.value}</p>
        {!found && <p className="mt-0.5 text-[12px] text-open">not found verbatim</p>}
      </div>
      <span className="num self-start pt-0.5 text-right text-[12px] text-muted" title="How sure the reading is">
        {Math.round(field.confidence * 100)}%
      </span>
    </li>
  );
}

function FileView({ fileId }: { fileId: string }) {
  const { data, error } = useWb(`/api/wb/intake/file?id=${encodeURIComponent(fileId)}`, WbIntakeDoc);
  const decide = useDecide();
  const [active, setActive] = useState<number | null>(null);
  const [asText, setAsText] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirm(file: WbIntakeFile) {
    setBusy(true);
    await decide(
      { target: { kind: "file", id: file.file_id }, action: "confirm_reading" },
      `Reading confirmed: ${file.title}`,
    );
    setBusy(false);
  }

  const back = (
    <Link to="/app/intake" className="text-[13px] text-muted hover:text-ink">
      ← All files
    </Link>
  );

  if (!data) {
    return (
      <div className={PAGE}>
        {back}
        <div className="mt-4">{error ? <ErrorLine error={error} /> : <Working>Reading {fileId}…</Working>}</div>
      </div>
    );
  }

  const { file, original, fields } = data;
  const check = file.status === "check";
  const pdfUrl = file.kind === "pdf" ? original.raw_url : null;
  // What to look for on the page: the exact text a field was read from, else its value.
  const needles = fields.map((f) =>
    original.text && f.start !== null && f.end !== null ? original.text.slice(f.start, f.end) : f.value,
  );
  return (
    <div className={PAGE}>
      {back}
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">{file.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
            <ReadStatus file={file} />
            <span className="num">{file.path}</span>
            <span>
              {KIND[file.kind]}
              {file.rows !== null && <> · {n(file.rows)} rows</>} · {n(fields.length)} fields read
            </span>
          </p>
        </div>
        {check && (
          <Btn kind="primary" disabled={busy} onClick={() => void confirm(file)}>
            Confirm my reading
          </Btn>
        )}
      </div>
      {check && file.why && (
        <p className="mt-3 text-[14px] text-open">
          {file.why}. Look at the highlighted places in the original, then confirm or open the file yourself.
        </p>
      )}
      {file.decided && (
        <p className="mt-3 text-[13px] text-muted">
          Reading confirmed by {file.decided.by}, {when(file.decided.at)}.
        </p>
      )}

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <section className="flex max-h-[calc(100vh-20rem)] min-h-[320px] flex-col overflow-hidden rounded-xl border border-line bg-panel">
          <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-2.5">
            <h2 className="text-[13px] font-semibold text-ink-2">The original</h2>
            <span className="flex items-center gap-3">
              {pdfUrl && original.text && (
                <button
                  type="button"
                  onClick={() => setAsText((t) => !t)}
                  className="text-[13px] text-ink-2 underline decoration-faint underline-offset-[3px] hover:decoration-ink"
                >
                  {asText ? "Show the page" : "Show the text as read"}
                </button>
              )}
              {original.raw_url && (
                <a
                  href={original.raw_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[13px] text-ink-2 underline decoration-faint underline-offset-[3px] hover:decoration-ink"
                >
                  Open the file ↗
                </a>
              )}
            </span>
          </header>
          {pdfUrl && !asText ? (
            <PdfViewer
              key={pdfUrl}
              url={pdfUrl}
              name={file.title}
              highlights={needles}
              focus={active === null ? null : (needles[active] ?? null)}
              className="min-h-0 flex-1"
            />
          ) : original.text ? (
            <OriginalText text={original.text} fields={fields} active={active} />
          ) : (
            <div className="p-5">
              <Empty>
                No text could be read from this file. Open the file to read it yourself, then confirm or leave it as it
                is.
              </Empty>
            </div>
          )}
        </section>

        <section className="flex max-h-[calc(100vh-20rem)] min-h-[320px] flex-col rounded-xl border border-line bg-panel">
          <header className="border-b border-line px-5 py-2.5">
            <h2 className="text-[13px] font-semibold text-ink-2">
              What was read <span className="font-normal text-muted">· {n(fields.length)} fields</span>
            </h2>
            <p className="text-[12px] text-muted">Hover a field to see where in the original it came from.</p>
          </header>
          {fields.length === 0 ? (
            <div className="p-5">
              <Empty>No fields were read from this file.</Empty>
            </div>
          ) : (
            <ul className="min-h-0 flex-1 space-y-0.5 overflow-auto p-2">
              {fields.map((f, i) => (
                <FieldRow
                  key={`${f.name}-${i}`}
                  field={f}
                  active={active === i}
                  onActive={(on) => setActive((cur) => (on ? i : cur === i ? null : cur))}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
