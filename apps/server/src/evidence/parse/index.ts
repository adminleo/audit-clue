/** Router by content type (falls back to the file extension): CSV, HTML, PDF, images. */
import { extname } from "node:path";
import type { ParsedDoc } from "../types.ts";
import { parseCsv } from "./csv.ts";
import { parseWithDocling } from "./docling.ts";
import { parseHtml } from "./html.ts";
import { parsePdf } from "./pdf.ts";

/** Reads an image or scan (docling OCR or WS-L's Gemini vision). Returns null when it cannot. */
export type ImageReader = (bytes: Uint8Array, filename: string, contentType: string) => Promise<ParsedDoc | null>;

export type ParseOptions = {
  /** docling-serve base URL; when set, PDFs and images go through it (text layer stays the fallback). */
  doclingUrl?: string | null;
  /** Where docling answers are cached by file hash (e.g. state/<dataset>/docling-cache); off when unset. */
  doclingCacheDir?: string | null;
  imageReader?: ImageReader | null;
  http?: typeof fetch;
};

/** Characters of extracted text below which a PDF counts as a scan and goes through OCR. */
const MIN_TEXT_LAYER = 20;

export type FileKind = "csv" | "html" | "pdf" | "image" | "unknown";

export function fileKind(contentType: string, filename: string): FileKind {
  const ct = contentType.toLowerCase();
  const ext = extname(filename).toLowerCase();
  if (ct.includes("csv") || ext === ".csv") return "csv";
  if (ct.includes("html") || ext === ".html" || ext === ".htm") return "html";
  if (ct.includes("pdf") || ext === ".pdf") return "pdf";
  if (ct.startsWith("image/") || [".png", ".jpg", ".jpeg", ".tif", ".tiff", ".webp"].includes(ext)) return "image";
  return "unknown";
}

/** Parses one file. Returns null for formats nobody can read yet (e.g. an image without docling or vision). */
export async function parseFile(
  bytes: Uint8Array,
  filename: string,
  contentType: string,
  opts: ParseOptions = {},
): Promise<ParsedDoc | null> {
  const kind = fileKind(contentType, filename);
  const docling = opts.doclingUrl
    ? (ocr: boolean) => parseWithDocling(opts.doclingUrl!, bytes, filename, opts.http, opts.doclingCacheDir, ocr)
    : null;
  switch (kind) {
    case "csv":
      return parseCsv(new TextDecoder().decode(bytes));
    case "html":
      return parseHtml(new TextDecoder().decode(bytes));
    case "pdf": {
      const text = await parsePdf(bytes);
      if (!docling) return text;
      try {
        // A PDF with a text layer needs no OCR (same text, less work); scans without one do.
        const layout = await docling(text.text.trim().length < MIN_TEXT_LAYER);
        // The text layer stays the verbatim baseline (title, fields); docling adds fields it missed, its tables
        // and the positioned text used to locate quotes on the page.
        const seen = new Set(text.fields.map((f) => `${f.label.toLowerCase()}|${f.value}`));
        return {
          ...text,
          format: "docling",
          title: text.title || layout.title,
          text: `${text.text}\n${layout.text}`,
          fields: [...text.fields, ...layout.fields.filter((f) => !seen.has(`${f.label.toLowerCase()}|${f.value}`))],
          tables: layout.tables.length ? layout.tables : text.tables,
          boxes: layout.boxes,
        };
      } catch (err) {
        console.warn(`evidence: docling failed for ${filename}, using the PDF text layer: ${String(err)}`);
        return text;
      }
    }
    case "image":
      if (docling) return docling(true);
      return opts.imageReader ? opts.imageReader(bytes, filename, contentType) : null;
    default:
      return null;
  }
}
