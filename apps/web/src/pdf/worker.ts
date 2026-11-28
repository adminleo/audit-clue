/**
 * MuPDF in a worker: the ~10 MB WASM engine never blocks the page. Documents are opened once per URL and kept;
 * the page asks for page sizes, rendered pages (PNG bytes, transferred) and text search hits (quads).
 */
import type * as Mupdf from "mupdf";

// Imported lazily: MuPDF finishes loading its WASM with a top-level await, and a static import would hold back
// `onmessage` below until then; messages sent meanwhile would be lost.
const engine = import("mupdf");

export type PdfRequest =
  | { id: number; op: "open"; url: string }
  | { id: number; op: "render"; url: string; page: number; scale: number }
  | { id: number; op: "search"; url: string; needles: string[] };

/** A hit as a rectangle in page points: [x0, y0, x1, y1]. */
export type PdfRect = [number, number, number, number];
export type PdfHits = { needle: string; page: number; rects: PdfRect[] }[];
export type PdfResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

const docs = new Map<string, Promise<Mupdf.Document>>();

function open(url: string): Promise<Mupdf.Document> {
  let doc = docs.get(url);
  if (!doc) {
    doc = Promise.all([engine, fetch(url, { credentials: "same-origin" })]).then(async ([mupdf, res]) => {
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      return mupdf.Document.openDocument(await res.arrayBuffer(), "application/pdf");
    });
    doc.catch(() => docs.delete(url));
    docs.set(url, doc);
  }
  return doc;
}

/** Search text is one line in the PDF; a quote spanning lines is searched line by line. */
const pieces = (needle: string) =>
  needle
    .split(/\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 2);

function rectOf(quads: Mupdf.Quad[]): PdfRect {
  const xs = quads.flatMap((q) => [q[0], q[2], q[4], q[6]]);
  const ys = quads.flatMap((q) => [q[1], q[3], q[5], q[7]]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

async function handle(req: PdfRequest): Promise<{ result: unknown; transfer: Transferable[] }> {
  const [mupdf, doc] = await Promise.all([engine, open(req.url)]);
  if (req.op === "open") {
    const pages: { width: number; height: number }[] = [];
    for (let i = 0; i < doc.countPages(); i++) {
      const page = doc.loadPage(i);
      const [x0, y0, x1, y1] = page.getBounds();
      pages.push({ width: x1 - x0, height: y1 - y0 });
      page.destroy();
    }
    return { result: pages, transfer: [] };
  }
  if (req.op === "render") {
    const page = doc.loadPage(req.page);
    const pixmap = page.toPixmap(mupdf.Matrix.scale(req.scale, req.scale), mupdf.ColorSpace.DeviceRGB, false, true);
    const png = pixmap.asPNG().slice();
    pixmap.destroy();
    page.destroy();
    return { result: png, transfer: [png.buffer] };
  }
  const hits: PdfHits = [];
  for (let i = 0; i < doc.countPages(); i++) {
    const page = doc.loadPage(i);
    const [x0, y0] = page.getBounds();
    for (const needle of req.needles) {
      const rects = pieces(needle).flatMap((piece) =>
        page.search(piece, undefined).map((hit) => {
          const [a, b, c, d] = rectOf(hit);
          return [a - x0, b - y0, c - x0, d - y0] as PdfRect;
        }),
      );
      if (rects.length) hits.push({ needle, page: i, rects });
    }
    page.destroy();
  }
  return { result: hits, transfer: [] };
}

self.onmessage = async (e: MessageEvent<PdfRequest>) => {
  const req = e.data;
  try {
    const { result, transfer } = await handle(req);
    (self as unknown as Worker).postMessage({ id: req.id, ok: true, result } satisfies PdfResponse, transfer);
  } catch (err) {
    (self as unknown as Worker).postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies PdfResponse);
  }
};
