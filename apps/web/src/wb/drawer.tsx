/**
 * The evidence drawer: every source chip and every clickable number opens it on a `source_id`. It shows the
 * exact rows or passage behind the claim, highlighted.
 * Floating (slides in from the right, a third of the width) on most screens; docked as a column on Cases.
 */
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { TX_PATTERN, WbSourceView, type WbChart, type WbPassage, type WbRows } from "@audit-clue/contracts";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { EASE_OUT, ENTER, EXIT, fade, scrollBehavior } from "../motion.tsx";
import { PdfViewer } from "../pdf/PdfViewer.tsx";
import { useWb } from "./data.tsx";
import { land, launchFlight } from "./flight.ts";
import { EntryOriginals, OriginalView, SheetFrame, SheetTable } from "./original.tsx";
import { useWide } from "./ui.tsx";

type DrawerCtx = {
  /** The stack of sources opened from one another; the last is shown. */
  stack: string[];
  open: (sourceId: string) => void;
  push: (sourceId: string) => void;
  back: () => void;
  close: () => void;
  /** True while a screen shows the drawer as one of its columns (Cases); the floating drawer then stays away. */
  docked: boolean;
  setDocked: (docked: boolean) => void;
};

const Ctx = createContext<DrawerCtx | null>(null);

export function DrawerProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<string[]>([]);
  const [docked, setDocked] = useState(false);
  const open = useCallback((id: string) => setStack([id]), []);
  const push = useCallback((id: string) => setStack((s) => [...s, id]), []);
  const back = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const close = useCallback(() => setStack([]), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[role=dialog][aria-modal=true]")) setStack([]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const value = useMemo(
    () => ({ stack, open, push, back, close, docked, setDocked }),
    [stack, open, push, back, close, docked],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDrawer() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useDrawer outside DrawerProvider");
  return c;
}

/** Flat grey bars; the bars that matter in the accent colour with their value labelled. */
function Bars({ chart }: { chart: WbChart }) {
  const max = Math.max(...chart.bars.map((b) => b.value), 1);
  return (
    <figure className="mt-5" aria-label={chart.title}>
      <figcaption className="mb-3 text-[12px] text-muted">{chart.title}</figcaption>
      <div className="flex h-[132px] items-end gap-[3px]">
        {chart.bars.map((b, i) => (
          <div
            key={b.label}
            className="flex h-full min-w-0 flex-1 flex-col justify-end"
            title={`${b.label}: ${b.value.toLocaleString("en-US")}${chart.unit ? ` ${chart.unit}` : ""}`}
          >
            {b.value_label && (
              <span
                className={`num mb-1 whitespace-nowrap text-[11px] font-medium text-accent ${i >= chart.bars.length - 2 ? "self-end" : i <= 1 ? "self-start" : "self-center"}`}
              >
                {b.value_label}
              </span>
            )}
            <div
              className={`w-full rounded-[2px] ${b.highlight ? "bg-accent" : "bg-line-2"}`}
              style={{
                height: `${Math.max((b.value / max) * 100, 0.8)}%`,
                maxHeight: b.value_label ? "calc(100% - 18px)" : undefined,
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-faint">
        <span className="num whitespace-nowrap">{chart.bars[0]?.label}</span>
        <span className="num whitespace-nowrap">{chart.bars.at(-1)?.label}</span>
      </div>
    </figure>
  );
}

/** A ledger entry number in a table opens that entry, and with it the documents received for it. */
function EntryCell({ id }: { id: string }) {
  const { push } = useDrawer();
  return (
    <button
      type="button"
      onClick={(e) => {
        launchFlight(e.currentTarget);
        push(`tx:${id}`);
      }}
      className="num underline decoration-faint decoration-dotted underline-offset-[3px] hover:text-accent hover:decoration-accent"
      title="Open this entry and the paper behind it"
    >
      {id}
    </button>
  );
}

/** `fresh` rows (just revealed by "Show all") fade in instead of appearing at once. */
export function RowsTable({
  rows,
  dense = false,
  fresh,
}: {
  rows: WbRows;
  dense?: boolean;
  fresh?: ReadonlySet<WbRows["rows"][number]>;
}) {
  return (
    <div className="overflow-x-auto">
      <table className={`w-full border-collapse ${dense ? "text-[12px]" : "text-[13px]"}`}>
        <thead>
          <tr>
            {rows.columns.map((c) => (
              <th
                key={c.label}
                className={`border-b border-line px-2 py-1.5 text-[11px] font-medium text-muted ${c.numeric ? "text-right" : "text-left"}`}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.rows.map((r, i) => {
            const attrs = {
              "data-key-row": r.highlight || undefined,
              className: r.highlight ? "bg-accent-soft/60" : "",
            };
            const cells = r.cells.map((cell, j) => {
              const c = rows.columns[j]!;
              return (
                <td
                  key={j}
                  className={`border-b border-line/70 px-2 py-1.5 align-top ${c.numeric ? "num text-right whitespace-nowrap" : c.mono ? `num ${cell.includes(" ") ? "" : "whitespace-nowrap"}` : ""}`}
                >
                  {TX_PATTERN.test(cell) ? <EntryCell id={cell} /> : cell}
                </td>
              );
            });
            return fresh?.has(r) ? (
              <motion.tr key={i} {...attrs} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: ENTER }}>
                {cells}
              </motion.tr>
            ) : (
              <tr key={i} {...attrs}>
                {cells}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[12px] text-muted">
        {rows.shown < rows.total
          ? `Showing ${rows.shown.toLocaleString("en-US")} of ${rows.total.toLocaleString("en-US")} rows`
          : `${rows.total.toLocaleString("en-US")} of ${rows.total.toLocaleString("en-US")} rows`}
      </p>
    </div>
  );
}

/** Text with highlighted spans; scrolls the first highlight into view. */
export function Passage({ text, highlights }: { text: string; highlights: { start: number; end: number }[] }) {
  const first = useRef<HTMLElement | null>(null);
  useEffect(() => {
    first.current?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
  }, [text, highlights]);
  const sorted = [...highlights].sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let at = 0;
  sorted.forEach((h, i) => {
    if (h.start > at) parts.push(text.slice(at, h.start));
    parts.push(
      <mark
        key={i}
        ref={i === 0 ? first : undefined}
        className="rounded-sm bg-accent-soft px-0.5 text-ink ring-1 ring-accent/40"
      >
        {text.slice(h.start, h.end)}
      </mark>,
    );
    at = h.end;
  });
  parts.push(text.slice(at));
  return (
    <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-ink-2">{parts}</pre>
  );
}

/** The text as read. Under a PDF it folds away: the page above is the original. */
function PassageBlock({ passage, folded }: { passage: WbPassage; folded: boolean }) {
  const link = passage.open_url && (
    <a href={passage.open_url} target="_blank" rel="noreferrer" className="mt-3 inline-block text-[13px] text-accent">
      Open the original →
    </a>
  );
  if (!folded)
    return (
      <div className="mt-5 rounded-lg border border-line bg-bg/60 p-4">
        <Passage text={passage.text} highlights={passage.highlights} />
        {link}
      </div>
    );
  return (
    <div className="mt-3">
      <details className="group">
        <summary className="cursor-pointer list-none text-[13px] text-ink-2 marker:hidden">
          <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span> Text as read
        </summary>
        <div className="mt-2 rounded-lg border border-line bg-bg/60 p-4">
          <Passage text={passage.text} highlights={passage.highlights} />
        </div>
      </details>
      {link}
    </div>
  );
}

/** The rows that make the point: the highlighted ones (else the first few), the rest one click away. */
const KEY_ROWS = 6;
function KeyRows({ rows }: { rows: WbRows }) {
  const [all, setAll] = useState(false);
  const marked = rows.rows.filter((r) => r.highlight);
  const key =
    marked.length && marked.length < rows.rows.length ? marked.slice(0, KEY_ROWS) : rows.rows.slice(0, KEY_ROWS);
  const shown = all ? rows : { ...rows, rows: key, shown: key.length };
  return (
    <div>
      <SheetTable
        head={rows.columns.map((c) => c.label)}
        numeric={rows.columns.map((c) => c.numeric)}
        rows={shown.rows.map((r) => ({
          n: rows.rows.indexOf(r) + 1,
          highlight: r.highlight,
          cells: r.cells.map((cell, j) => (TX_PATTERN.test(cell) ? <EntryCell key={j} id={cell} /> : cell)),
        }))}
      />
      {!all && rows.rows.length > key.length && (
        <button
          onClick={() => setAll(true)}
          className="px-3.5 py-2 text-[13px] font-medium text-accent hover:underline"
        >
          Show all {rows.total.toLocaleString("en-US")} rows
        </button>
      )}
    </div>
  );
}

/** Source views read this page session: a source seen before shows at once while it is read again. */
const seenSources = new Map<string, WbSourceView>();

/**
 * The source as its original, nothing else: a document as itself (PDF pages, the HTML page, a CSV sheet), a ledger
 * entry as the documents received for it and its lines, a set of lines (what a red flag hit, a payroll history) as
 * the sheet they come from, with the lines that matter first. A chart stays where the shape is the point.
 */
function SourceBody({ id }: { id: string }) {
  const { push } = useDrawer();
  const state = useWb(`/api/wb/source?id=${encodeURIComponent(id)}`, WbSourceView);
  const fresh = state.data?.source_id === id ? state.data : undefined;
  if (fresh) seenSources.set(id, fresh);
  const v = fresh ?? seenSources.get(id);
  if (state.error && !v)
    return <p className="mt-6 text-[13px] text-ink-2">Could not read this source: {state.error}</p>;
  if (!v) return <p className="mt-6 text-[13px] text-muted">Reading {id.split(":")[0]} records…</p>;
  const pdf = !v.original ? v.passage?.pdf_url : null;
  const sheetName = `${v.title.replace(/^Source · /, "")} · ${v.scope}`;
  return (
    <>
      <p className="mt-1 text-[13px] text-muted">{v.scope}</p>
      {v.started_by.length > 0 && (
        <section className="mt-4" aria-label="Started by">
          <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Started by</p>
          <ul className="mt-1.5 space-y-1.5">
            {v.started_by.map((f) => (
              <li key={f.title} className="text-[13px] leading-snug">
                {f.source_id ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      launchFlight(e.currentTarget);
                      push(f.source_id!);
                    }}
                    className="font-medium text-ink underline decoration-faint underline-offset-[3px] hover:text-accent hover:decoration-accent"
                  >
                    {f.title}
                  </button>
                ) : (
                  <span className="font-medium">{f.title}</span>
                )}
                <span className="text-ink-2" title={f.why}>
                  {" "}
                  · {oneLine(f.why)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {v.originals.length > 0 && <EntryOriginals originals={v.originals} />}
      {v.original && <OriginalView original={v.original} />}
      {v.entries.length > 0 && (
        <section className="mt-4" aria-label="Ledger entries in this document">
          <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
            Ledger entries in this document · {v.entries.length}
          </p>
          <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
            {v.entries.map((t) => (
              <EntryCell key={t} id={t} />
            ))}
          </p>
        </section>
      )}
      {pdf && (
        <PdfViewer
          key={pdf}
          url={pdf}
          name={v.scope}
          highlights={v.passage!.highlights.map((h) => v.passage!.text.slice(h.start, h.end))}
          className="mt-5 h-[62vh] overflow-hidden rounded-lg border border-line"
        />
      )}
      {!v.original && !pdf && v.chart && <Bars chart={v.chart} />}
      {!v.original && !pdf && v.rows && (
        <SheetFrame name={v.originals.length ? `Ledger lines · ${v.scope.split(" · ")[0]}` : sheetName}>
          <KeyRows rows={v.rows} />
        </SheetFrame>
      )}
      {!v.original && !pdf && !v.rows && v.passage && <PassageBlock passage={v.passage} folded={false} />}
      {v.more && (
        <button
          onClick={() => push(v.more!.source_id)}
          className="mt-4 text-[13px] font-medium text-accent hover:underline"
        >
          {v.more.label}
        </button>
      )}
    </>
  );
}

/** The first sentence of a detector's reason, at most ~140 characters: the full text stays on hover. */
function oneLine(text: string) {
  const first = text.split(/(?<=[.;])\s+|\s+\[/)[0] ?? text;
  return first.length > 140 ? `${first.slice(0, 137).trimEnd()}…` : first;
}

/** The scrolling body of the drawer; a source opened from a chip flies in and lands here (flight.ts). */
function Landing({ source, children }: { source: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // The pen's marks go as soon as the drawer starts to slide out, not when it has gone (they would point at nothing).
  const present = useIsPresent();
  useEffect(() => (ref.current && present ? land(ref.current, source) : undefined), [present, source]);
  return (
    <div ref={ref} className="relative flex-1 overflow-y-auto px-5 pb-8">
      {children}
    </div>
  );
}

const SETTLE = { duration: 0.15, ease: EASE_OUT } as const;

/** The drawer's content: title bar, back, close, and the source. */
export function DrawerContent({ docked = false }: { docked?: boolean }) {
  const { stack, back, close } = useDrawer();
  const id = stack.at(-1);
  const state = useWb(id ? `/api/wb/source?id=${encodeURIComponent(id)}` : null, WbSourceView);
  if (!id)
    return docked ? (
      <div className="p-6 text-[13px] text-muted">Pick a source chip or a number to see the rows behind it.</div>
    ) : null;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-5 py-3">
        {stack.length > 1 && (
          <button onClick={back} className="text-[13px] text-muted hover:text-ink" aria-label="Back">
            ←
          </button>
        )}
        <h2 className="flex-1 truncate text-[14px] font-semibold">
          {state.data?.source_id === id ? state.data.title : (seenSources.get(id)?.title ?? "Source")}
        </h2>
        <button
          onClick={close}
          className="rounded px-1.5 text-[18px] leading-none text-muted hover:text-ink"
          aria-label="Close (Esc)"
        >
          ×
        </button>
      </div>
      <Landing key={id} source={id}>
        {docked ? (
          // Beside the case the chips switch sources like tabs; the new source settles in (a short fade and a 4px
          // rise, no exit) so the change is seen without slowing a quick run of clicks. Reduced motion keeps the fade.
          <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={SETTLE}>
            <SourceBody id={id} />
          </motion.div>
        ) : (
          <SourceBody id={id} />
        )}
      </Landing>
    </div>
  );
}

/**
 * Floating drawer: slides in from the right over the page (200 ms, easing out) and back out the same way (150 ms).
 * On phones and tablets every source opens here as a bottom sheet instead, docked screens included.
 */
export function FloatingDrawer() {
  const drawer = useDrawer();
  const { stack, docked, close } = drawer;
  const wide = useWide();
  const open = stack.length > 0;
  // Each panel carries the drawer state of the render that showed it (`Ctx.Provider` below): AnimatePresence keeps
  // that element while it slides out, and by then the live stack is already empty.
  return (
    <AnimatePresence>
      {open && !wide && (
        <motion.div key="backdrop" aria-hidden className="fixed inset-0 z-40 bg-ink/25" onClick={close} {...fade} />
      )}
      {open && !wide && (
        <motion.aside
          key="sheet"
          aria-label="Evidence"
          className="fixed inset-x-0 bottom-0 z-50 h-[80dvh] overflow-hidden rounded-t-2xl border-t border-line bg-panel shadow-[0_-12px_32px_-16px_rgba(0,0,0,0.25)]"
          initial={{ y: "100%" }}
          animate={{ y: 0, transition: ENTER }}
          exit={{ y: "100%", transition: EXIT }}
        >
          <Ctx.Provider value={drawer}>
            <div aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-line-2" />
            <DrawerContent />
          </Ctx.Provider>
        </motion.aside>
      )}
      {open && wide && !docked && (
        <motion.aside
          key="drawer"
          aria-label="Evidence"
          className="fixed inset-y-0 right-0 z-40 w-[34vw] min-w-[380px] border-l border-line bg-panel shadow-[-12px_0_32px_-16px_rgba(0,0,0,0.18)]"
          initial={{ x: "100%" }}
          animate={{ x: 0, transition: ENTER }}
          exit={{ x: "100%", transition: EXIT }}
        >
          <Ctx.Provider value={drawer}>
            <DrawerContent />
          </Ctx.Provider>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
