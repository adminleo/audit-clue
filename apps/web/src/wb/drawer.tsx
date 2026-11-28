/**
 * The evidence drawer: every source chip and every clickable number opens it on a `source_id`. It shows the
 * exact rows or passage behind the claim, highlighted, and always ends with "How this was computed".
 * Floating (slides in from the right, a third of the width) on most screens; docked as a column on Cases.
 */
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { WbSourceView, type WbChart, type WbPassage, type WbRows } from "@audit-clue/contracts";
import { PdfViewer } from "../pdf/PdfViewer.tsx";
import { useWb } from "./data.tsx";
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

export function RowsTable({ rows, dense = false }: { rows: WbRows; dense?: boolean }) {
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
          {rows.rows.map((r, i) => (
            <tr key={i} className={r.highlight ? "bg-accent-soft/60" : ""}>
              {r.cells.map((cell, j) => {
                const c = rows.columns[j]!;
                return (
                  <td
                    key={j}
                    className={`border-b border-line/70 px-2 py-1.5 align-top ${c.numeric ? "num text-right whitespace-nowrap" : c.mono ? `num ${cell.includes(" ") ? "" : "whitespace-nowrap"}` : ""}`}
                  >
                    {cell}
                  </td>
                );
              })}
            </tr>
          ))}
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
    first.current?.scrollIntoView({ block: "center", behavior: "smooth" });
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

function SourceBody({ id }: { id: string }) {
  const { push } = useDrawer();
  const state = useWb(`/api/wb/source?id=${encodeURIComponent(id)}`, WbSourceView);
  const v = state.data?.source_id === id ? state.data : undefined;
  if (state.error) return <p className="mt-6 text-[13px] text-ink-2">Could not read this source: {state.error}</p>;
  if (!v) return <p className="mt-6 text-[13px] text-muted">Reading {id.split(":")[0]} records…</p>;
  return (
    <>
      <p className="mt-1 text-[13px] text-muted">{v.scope}</p>
      {v.chart && <Bars chart={v.chart} />}
      {v.rows && (
        <div className="mt-5">
          <RowsTable rows={v.rows} dense />
        </div>
      )}
      {v.passage?.pdf_url && (
        <PdfViewer
          key={v.passage.pdf_url}
          url={v.passage.pdf_url}
          name={v.scope}
          highlights={v.passage.highlights.map((h) => v.passage!.text.slice(h.start, h.end))}
          className="mt-5 h-[62vh] overflow-hidden rounded-lg border border-line"
        />
      )}
      {v.passage && <PassageBlock passage={v.passage} folded={Boolean(v.passage.pdf_url)} />}
      {v.more && (
        <button
          onClick={() => push(v.more!.source_id)}
          className="mt-4 text-[13px] font-medium text-accent hover:underline"
        >
          {v.more.label}
        </button>
      )}
      <details className="group mt-6 border-t border-line pt-3">
        <summary className="cursor-pointer list-none text-[13px] font-medium text-ink-2 marker:hidden">
          <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span> How this was computed
        </summary>
        <p className="mt-2 text-[13px] text-ink-2">{v.computed.rule}</p>
        <pre className="num mt-2 overflow-x-auto rounded-md bg-bg p-3 text-[11.5px] leading-relaxed text-ink-2">
          {v.computed.query}
        </pre>
      </details>
    </>
  );
}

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
          {state.data?.source_id === id ? state.data.title : "Source"}
        </h2>
        <button
          onClick={close}
          className="rounded px-1.5 text-[18px] leading-none text-muted hover:text-ink"
          aria-label="Close (Esc)"
        >
          ×
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 pb-8">
        <SourceBody id={id} />
      </div>
    </div>
  );
}

/**
 * Floating drawer: slides in from the right over the page (200 ms, easing out). On phones and tablets every source
 * opens here as a bottom sheet instead, docked screens included.
 */
export function FloatingDrawer() {
  const { stack, docked, close } = useDrawer();
  const wide = useWide();
  if (!stack.length) return null;
  if (!wide)
    return (
      <>
        <div aria-hidden className="fixed inset-0 z-40 bg-ink/25" onClick={close} />
        <aside
          aria-label="Evidence"
          className="wb-sheet fixed inset-x-0 bottom-0 z-50 h-[80dvh] overflow-hidden rounded-t-2xl border-t border-line bg-panel shadow-[0_-12px_32px_-16px_rgba(0,0,0,0.25)]"
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-line-2" />
          <DrawerContent />
        </aside>
      </>
    );
  if (docked) return null;
  return (
    <aside
      aria-label="Evidence"
      className="wb-drawer fixed inset-y-0 right-0 z-40 w-[34vw] min-w-[380px] border-l border-line bg-panel shadow-[-12px_0_32px_-16px_rgba(0,0,0,0.18)]"
    >
      <DrawerContent />
    </aside>
  );
}
