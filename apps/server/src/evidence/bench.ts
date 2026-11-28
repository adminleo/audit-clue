/**
 * `bun run docling:bench <dir>`: per PDF, how long docling-serve takes with and without OCR and how much of the
 * PDF's own text layer each mode keeps (method from #6, Julius Stoerk). Spends no units; needs DOCLING_URL.
 * Fidelity = share of the text layer's words found in docling's text. Low fidelity without OCR on a text-native PDF
 * would mean the OCR-only-for-scans rule loses text.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { confinedPath } from "../safe-path.ts";
import { parseWithDocling } from "./parse/docling.ts";
import { parsePdf } from "./parse/pdf.ts";
import { normalizeQuote } from "./quote.ts";

const dir = process.argv[2];
const url = Bun.env.DOCLING_URL;
if (!dir || !url) {
  console.log("usage: DOCLING_URL=http://localhost:5001 bun run docling:bench <dir with PDFs>");
  process.exit(1);
}

const words = (s: string) =>
  normalizeQuote(s)
    .split(" ")
    .filter((w) => w.length > 1);
function fidelity(reference: string, candidate: string) {
  const ref = words(reference);
  if (!ref.length) return null;
  const have = new Set(words(candidate));
  return ref.filter((w) => have.has(w)).length / ref.length;
}

const rows: { file: string; chars: number; off: number; on: number; fOff: number | null; fOn: number | null }[] = [];
for (const file of readdirSync(dir)
  .filter((f) => f.toLowerCase().endsWith(".pdf"))
  .sort()) {
  // Only files inside the folder named on the command line are read.
  const bytes = new Uint8Array(readFileSync(confinedPath([dir], join(dir, file))));
  const text = await parsePdf(bytes);
  const timed = async (ocr: boolean) => {
    const t = performance.now();
    const doc = await parseWithDocling(url, bytes, file, fetch, null, ocr);
    return { s: (performance.now() - t) / 1000, text: doc.text };
  };
  const off = await timed(false);
  const on = await timed(true);
  rows.push({
    file,
    chars: text.text.length,
    off: off.s,
    on: on.s,
    fOff: fidelity(text.text, off.text),
    fOn: fidelity(text.text, on.text),
  });
}

const pct = (v: number | null) => (v === null ? "  -  " : `${(v * 100).toFixed(1)}%`);
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
console.log("file | text-layer chars | no OCR s | OCR s | fidelity no OCR | fidelity OCR");
for (const r of rows)
  console.log(`${r.file} | ${r.chars} | ${r.off.toFixed(2)} | ${r.on.toFixed(2)} | ${pct(r.fOff)} | ${pct(r.fOn)}`);
const f = rows.map((r) => r.fOff).filter((v): v is number => v !== null);
console.log(
  `\n${rows.length} PDFs · median no OCR ${median(rows.map((r) => r.off)).toFixed(2)} s, OCR ${median(rows.map((r) => r.on)).toFixed(2)} s · ` +
    `lowest fidelity without OCR ${pct(f.length ? Math.min(...f) : null)}`,
);
