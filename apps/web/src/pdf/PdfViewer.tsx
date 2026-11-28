/**
 * The real PDF, rendered by MuPDF (worker.ts) at the screen's resolution, with the places a value came from
 * marked on the page. `highlights` are all marked; `focus` (e.g. the hovered field) is marked stronger and scrolled
 * to. Pages render only when they come near the viewport.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { scrollBehavior } from "../motion.tsx";
import { Working } from "../wb/ui.tsx";
import type { PdfHits, PdfRect, PdfRequest, PdfResponse } from "./worker.ts";

type Size = { width: number; height: number };
type Call = PdfRequest extends infer R ? (R extends unknown ? Omit<R, "id"> : never) : never;

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function call<T>(req: Call): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<PdfResponse>) => {
      const p = pending.get(e.data.id);
      pending.delete(e.data.id);
      if (!p) return;
      if (e.data.ok) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || "the PDF engine stopped"));
      pending.clear();
      worker = null;
    };
  }
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker!.postMessage({ ...req, id });
  });
}

const ZOOMS = [0.75, 1, 1.25, 1.5, 2];
const NONE: PdfHits = [];

export function PdfViewer({
  url,
  name,
  highlights = [],
  focus = null,
  className = "",
}: {
  url: string;
  /** Shown while opening ("Opening LS-04.pdf…"). */
  name?: string;
  highlights?: string[];
  focus?: string | null;
  className?: string;
}) {
  const scroller = useRef<HTMLDivElement | null>(null);
  // The scroll box as state too: pages watch it for lazy rendering (a ref can't be read while rendering).
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [opened, setOpened] = useState<{ url: string; pages?: Size[]; error?: string } | null>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [found, setFound] = useState<{ key: string; hits: PdfHits } | null>(null);

  const pages = opened?.url === url ? (opened.pages ?? null) : null;
  const error = opened?.url === url ? (opened.error ?? null) : null;

  useEffect(() => {
    call<Size[]>({ op: "open", url }).then(
      (p) => setOpened({ url, pages: p }),
      (e: Error) => setOpened({ url, error: e.message }),
    );
  }, [url]);

  useEffect(() => {
    if (!root) return;
    const ro = new ResizeObserver(() => setWidth(root.clientWidth - 24));
    ro.observe(root);
    return () => ro.disconnect();
  }, [root]);

  const needleKey = useMemo(
    () => [...new Set([...highlights, ...(focus ? [focus] : [])].filter((s) => s.trim()))].join("\u0000"),
    [highlights, focus],
  );
  const searchKey = `${url}\u0001${needleKey}`;
  const hits: PdfHits | null = !needleKey ? NONE : found?.key === searchKey ? found.hits : null;
  useEffect(() => {
    if (!pages || !needleKey) return;
    let live = true;
    const done = (h: PdfHits) => live && setFound({ key: searchKey, hits: h });
    call<PdfHits>({ op: "search", url, needles: needleKey.split("\u0000") }).then(done, () => done([]));
    return () => {
      live = false;
    };
  }, [url, pages, needleKey, searchKey]);

  // Bring the focused place (else the first highlight) into view.
  useEffect(() => {
    const el = scroller.current;
    const mark = el?.querySelector<HTMLElement>('[data-hit="focus"]') ?? el?.querySelector<HTMLElement>("[data-hit]");
    if (!el || !mark) return;
    const r = mark.getBoundingClientRect();
    const c = el.getBoundingClientRect();
    el.scrollBy({
      top: r.top - c.top - c.height / 3,
      left: zoom > 1 ? r.left - c.left - c.width / 3 : 0,
      behavior: scrollBehavior(),
    });
  }, [hits, focus, zoom]);

  const pageWidth = Math.max(120, width * zoom);
  const focusMissing = focus && hits && !hits.some((h) => h.needle === focus);
  const zi = ZOOMS.indexOf(zoom);

  return (
    <div className={`flex min-h-0 flex-col ${className}`}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-1.5 text-[12px] text-muted">
        <span className="num">{pages ? `${pages.length} ${pages.length === 1 ? "page" : "pages"}` : "PDF"}</span>
        <span className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zi <= 0}
            onClick={() => setZoom(ZOOMS[zi - 1]!)}
            className="grid h-6 w-6 place-items-center rounded hover:bg-bg disabled:opacity-40"
          >
            −
          </button>
          <button
            type="button"
            title="Fit the width"
            onClick={() => setZoom(1)}
            className="num w-11 rounded py-0.5 text-center hover:bg-bg"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            disabled={zi >= ZOOMS.length - 1}
            onClick={() => setZoom(ZOOMS[zi + 1]!)}
            className="grid h-6 w-6 place-items-center rounded hover:bg-bg disabled:opacity-40"
          >
            +
          </button>
        </span>
      </div>
      {focusMissing && (
        <p className="border-b border-line bg-open-soft px-3 py-1.5 text-[12px] text-open">
          “{focus}” is not printed in this PDF as written; read the page yourself.
        </p>
      )}
      <div
        ref={(el) => {
          scroller.current = el;
          setRoot(el);
        }}
        className="min-h-0 flex-1 overflow-auto bg-bg p-3"
      >
        {error && (
          <p className="text-[13px] text-ink-2">
            ⚠ Could not show this PDF: {error}.{" "}
            <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              Open the file
            </a>
          </p>
        )}
        {!pages && !error && <Working>Opening {name ?? "the PDF"}…</Working>}
        {pages && width > 0 && (
          <div className="flex flex-col items-center gap-3" style={{ width: pageWidth }}>
            {pages.map((size, i) => (
              <Page
                key={i}
                url={url}
                index={i}
                size={size}
                cssWidth={pageWidth}
                root={root}
                hits={(hits ?? []).filter((h) => h.page === i)}
                focus={focus}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Page({
  url,
  index,
  size,
  cssWidth,
  root,
  hits,
  focus,
}: {
  url: string;
  index: number;
  size: Size;
  cssWidth: number;
  root: HTMLElement | null;
  hits: PdfHits;
  focus: string | null;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(Boolean(e?.isIntersecting)), { root, rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  // Sharp at any zoom: render at CSS width × device pixels, in quarter steps so resizing doesn't re-render constantly.
  const scale = Math.min(4, Math.ceil((cssWidth / size.width) * (window.devicePixelRatio || 1) * 4) / 4);
  useEffect(() => {
    if (!near) return;
    let live = true;
    let made: string | null = null;
    call<Uint8Array<ArrayBuffer>>({ op: "render", url, page: index, scale }).then(
      (png) => {
        if (!live) return;
        made = URL.createObjectURL(new Blob([png], { type: "image/png" }));
        setSrc(made);
      },
      () => {},
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [near, url, index, scale]);

  const pct = (r: PdfRect) => ({
    left: `${(r[0] / size.width) * 100}%`,
    top: `${(r[1] / size.height) * 100}%`,
    width: `${((r[2] - r[0]) / size.width) * 100}%`,
    height: `${((r[3] - r[1]) / size.height) * 100}%`,
  });

  return (
    <div
      ref={box}
      className="relative shrink-0 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.12)] ring-1 ring-line"
      style={{ width: cssWidth, height: (cssWidth * size.height) / size.width }}
    >
      {src ? (
        <img src={src} alt={`Page ${index + 1}`} className="absolute inset-0 h-full w-full" draggable={false} />
      ) : (
        <p className="absolute left-3 top-3 text-[12px] text-muted">Rendering page {index + 1}…</p>
      )}
      {hits.flatMap((h, i) =>
        h.rects.map((r, j) => {
          const strong = h.needle === focus;
          return (
            <span
              key={`${i}-${j}`}
              data-hit={strong ? "focus" : "mark"}
              title={h.needle}
              className={`pointer-events-none absolute rounded-sm ${
                strong ? "bg-accent/30 ring-2 ring-accent" : "bg-accent/15 ring-1 ring-accent/50"
              }`}
              style={pct(r)}
            />
          );
        }),
      )}
    </div>
  );
}
