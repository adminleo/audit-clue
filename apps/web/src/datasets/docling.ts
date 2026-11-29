/**
 * Documents to Markdown on this device, with docling.rs compiled to WebAssembly (runs inside the ingest worker).
 *
 * - A file with text (HTML, Word, Excel, PowerPoint, a PDF's text layer…) goes through docling's converters: exact,
 *   fast, no models.
 * - A PDF with no text layer, a PDF mixing typed and scanned pages, and an image go through docling's OCR pipeline:
 *   layout + text detection + recognition on ONNX Runtime Web, pages rasterized with MuPDF at docling's 2 px per
 *   point. Runtime and models load only when the first such document arrives (see models.ts).
 */
import init, { convert, convert_scanned_image, DigitalConverter, ScannedConverter } from "docling.rs-wasm/web";
import doclingWasm from "docling.rs-wasm/web/docling_wasm_bg.wasm?url";
import type * as Ort from "onnxruntime-web";
import { loadModel, OCR_MODELS } from "./models.ts";

let docling: Promise<unknown> | null = null;

/** docling's 16 MB module, compiled once per worker. */
export function loadDocling(): Promise<unknown> {
  docling ??= init({ module_or_path: doclingWasm });
  docling.catch(() => (docling = null));
  return docling;
}

export type DocProgress = {
  /** OCR runtime and models are loading; bytes arrive as they download (a cached model reports at once). */
  onModelBytes?: (n: number) => void;
  onModelsReady?: () => void;
  /** OCR is about to work on something: `note` says what ("starting OCR", "page 2 of 3"), `done` of `total` before it. */
  onOcr?: (note: string, done: number, total: number) => void;
  signal?: AbortSignal;
};

export type Converted = { markdown: string; method: "docling" | "ocr"; pages?: number };

const PAGE_BREAK = "\n<!-- audit-clue-page -->\n";
const IMAGE = /\.(png|jpe?g|tiff?|bmp|gif|webp)$/i;

/** docling's errors start with an internal prefix ("parse error: …"); the user sees the reason only. */
const reason = (e: unknown) =>
  String((e as Error)?.message ?? e)
    .replace(/^[a-z ]+error:\s*/i, "")
    .replace(/\s*\(rebuild with[^)]*\)/i, "");

/** One document to Markdown: its own text when it has some, docling's OCR for the pages that have none. */
export async function toMarkdown(bytes: Uint8Array, name: string, p: DocProgress = {}): Promise<Converted> {
  await loadDocling();
  if (IMAGE.test(name)) {
    const ocr = await loadOcr(p);
    p.onOcr?.("reading the scan", 0, 1);
    return {
      markdown: await convert_scanned_image(bytes, name, ocr.dict, ocr.layout, ocr.rec, "md", "placeholder"),
      method: "ocr",
      pages: 1,
    };
  }
  let md: string;
  try {
    md = convert(bytes, name, "md", "placeholder", null, PAGE_BREAK);
  } catch (e) {
    if (/no embedded text layer/i.test(String((e as Error)?.message ?? e))) return ocrPdf(bytes, name, "scanned", p);
    throw new Error(reason(e));
  }
  const pages = md.split(PAGE_BREAK);
  // A page whose text layer is empty (only docling's image placeholder) is a scan bound into a typed PDF.
  const blank = pages.filter((page) => !page.replace(/<!--[^>]*-->/g, "").trim()).length;
  if (/\.pdf$/i.test(name) && blank > 0 && blank < pages.length) return ocrPdf(bytes, name, "mixed", p);
  return {
    markdown: pages.join("\n\n").trim(),
    method: "docling",
    pages: /\.pdf$/i.test(name) ? pages.length : undefined,
  };
}

// ---- OCR -----------------------------------------------------------------------------------------

type Run = { data: unknown; dims: number[] };
type Ocr = {
  dict: string;
  layout: { run: (data: Float32Array) => Promise<{ logits: Run; boxes: Run }> };
  rec: { run: (n: number, h: number, w: number, data: Float32Array) => Promise<Run> };
  det: { run: (h: number, w: number, data: Float32Array) => Promise<Run> };
};

let ocr: Promise<Ocr> | null = null;

/** ONNX Runtime Web (wasm build) and the three models, once per worker; a failed load is retried next time. */
function loadOcr(p: DocProgress): Promise<Ocr> {
  ocr ??= (async () => {
    p.onOcr?.("starting OCR", 0, 1);
    const [ort, { default: ortWasm }] = await Promise.all([
      import("onnxruntime-web/wasm"),
      import("onnxruntime-web/ort-wasm-simd-threaded.wasm?url"),
    ]);
    ort.env.wasm.wasmPaths = { wasm: ortWasm };
    // Threads need a cross-origin isolated page; without it ONNX Runtime runs on one, which is still correct.
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 4, 8) : 1;
    const onBytes = p.onModelBytes ?? (() => {});
    const [layoutBytes, detBytes, recBytes, dictBytes] = await Promise.all([
      loadModel(OCR_MODELS.layout, onBytes, p.signal),
      loadModel(OCR_MODELS.det, onBytes, p.signal),
      loadModel(OCR_MODELS.rec, onBytes, p.signal),
      loadModel(OCR_MODELS.dict, onBytes, p.signal),
    ]);
    const session = (b: Uint8Array) =>
      ort.InferenceSession.create(b, { executionProviders: ["wasm"], logSeverityLevel: 3 });
    p.onOcr?.("preparing the models", 0, 1);
    const [layout, det, rec] = [await session(layoutBytes), await session(detBytes), await session(recBytes)];
    const out = (t: Ort.Tensor): Run => ({ data: t.data, dims: Array.from(t.dims) });
    const image = (data: Float32Array, dims: number[]) => new ort.Tensor("float32", data, dims);
    return {
      dict: new TextDecoder().decode(dictBytes),
      layout: {
        run: async (data) => {
          const o = await layout.run({ pixel_values: image(data, [1, 3, 640, 640]) });
          return { logits: out(o.logits!), boxes: out(o.pred_boxes!) };
        },
      },
      rec: {
        run: async (n, h, w, data) =>
          out((await rec.run({ [rec.inputNames[0]!]: image(data, [n, 3, h, w]) }))[rec.outputNames[0]!]!),
      },
      det: {
        run: async (h, w, data) =>
          out((await det.run({ [det.inputNames[0]!]: image(data, [1, 3, h, w]) }))[det.outputNames[0]!]!),
      },
    };
  })();
  ocr.then(
    () => p.onModelsReady?.(),
    () => (ocr = null),
  );
  return ocr;
}

/** MuPDF's RGB raster (rows may be padded) as the RGBA bitmap docling expects. */
function rgba(px: Uint8ClampedArray, w: number, h: number, stride: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    let i = y * stride;
    let o = y * w * 4;
    for (let x = 0; x < w; x++, i += 3, o += 4) {
      out[o] = px[i]!;
      out[o + 1] = px[i + 1]!;
      out[o + 2] = px[i + 2]!;
      out[o + 3] = 255;
    }
  }
  return out;
}

async function ocrPdf(bytes: Uint8Array, name: string, kind: "scanned" | "mixed", p: DocProgress): Promise<Converted> {
  const [models, mupdf] = await Promise.all([loadOcr(p), import("mupdf")]);
  const doc = mupdf.Document.openDocument(bytes, "application/pdf");
  const total = doc.countPages();
  // A scan: every page through layout + OCR. Mixed: the text layer stays exact, only text-less pages are read.
  const scanned = kind === "scanned" ? new ScannedConverter(models.dict) : null;
  const digital = kind === "mixed" ? new DigitalConverter(bytes, models.dict) : null;
  (scanned ?? digital)!.setDetector(models.det);
  try {
    for (let i = 0; i < total; i++) {
      if (p.signal?.aborted) throw new DOMException("Stopped", "AbortError");
      const page = doc.loadPage(i);
      p.onOcr?.(`page ${i + 1} of ${total}`, i, total);
      const pix = page.toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false, true);
      const [w, h] = [pix.getWidth(), pix.getHeight()];
      const bitmap = rgba(pix.getPixels(), w, h, pix.getStride());
      pix.destroy();
      page.destroy();
      if (scanned) await scanned.add_page(bitmap, w, h, 2.0, models.layout, models.rec);
      else await digital!.add_page(i, bitmap, w, h, 2.0, models.layout, models.rec);
    }
    return { markdown: (scanned ?? digital)!.finish(name, "md", "placeholder"), method: "ocr", pages: total };
  } finally {
    scanned?.free();
    digital?.free();
    doc.destroy();
  }
}
