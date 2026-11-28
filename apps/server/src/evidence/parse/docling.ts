/**
 * Optional docling-serve sidecar (DOCLING_URL): layout, tables and page/bbox provenance for PDFs and OCR for images.
 * Off unless DOCLING_URL is set; the text-layer readers work without it.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { inside } from "../../safe-path.ts";
import type { Bbox, Field, ParsedDoc, Table, TextBox } from "../types.ts";
import { clean } from "./html.ts";

const Box = z.object({
  l: z.number(),
  t: z.number(),
  r: z.number(),
  b: z.number(),
  coord_origin: z.string().default("TOPLEFT"),
});
const Prov = z.array(z.object({ page_no: z.int(), bbox: Box.optional() })).default([]);
const Cell = z.object({
  text: z.string(),
  start_row_offset_idx: z.int(),
  start_col_offset_idx: z.int(),
  bbox: Box.optional(),
});
const TaskStatus = z.object({ task_id: z.string(), task_status: z.string().default("pending") });

const DoclingResponse = z.object({
  document: z.object({
    md_content: z.string().nullable().default(null),
    json_content: z
      .object({
        name: z.string().default(""),
        texts: z.array(z.object({ text: z.string(), label: z.string().default("text"), prov: Prov })).default([]),
        tables: z
          .array(z.object({ prov: Prov, data: z.object({ table_cells: z.array(Cell).default([]) }) }))
          .default([]),
        pages: z.record(z.string(), z.object({ size: z.object({ height: z.number() }).optional() })).default({}),
      })
      .nullable()
      .default(null),
  }),
});

const LABEL = /^[A-Z][A-Z .&/()-]{1,40}$/;
/** Value below its label: top edge within this many points of the label's bottom, same left edge. */
const BELOW_MAX = 25;
const SAME_EDGE = 4;

/** Docling mixes origins (texts bottom-left, table cells top-left); normalise to top-left. */
function topLeft(b: z.infer<typeof Box>, height: number | undefined): Bbox {
  if (b.coord_origin !== "BOTTOMLEFT" || !height) return { l: b.l, t: b.t, r: b.r, b: b.b };
  return { l: b.l, t: height - b.t, r: b.r, b: height - b.b };
}

/**
 * Label → value pairs by geometry: a caps label with a value directly below it ("PAYMENT TERMS" / "30 days") or a
 * label with a number to its right on the same line ("Total due" / "USD 2,524.28"). Headings are never labels.
 */
export function pairFields(boxes: (TextBox & { kind: string })[]): Field[] {
  const fields: Field[] = [];
  const used = new Set<TextBox>();
  for (const lb of boxes) {
    if (used.has(lb) || lb.kind !== "text" || !/^[A-Za-z][A-Za-z .&/()-]{1,40}$/.test(lb.text)) continue;
    const peers = boxes.filter((v) => v !== lb && v.page === lb.page && !used.has(v) && v.kind === "text");
    const below = LABEL.test(lb.text)
      ? peers
          .filter((v) => Math.abs(v.bbox.l - lb.bbox.l) <= SAME_EDGE && v.bbox.t >= lb.bbox.b - 1)
          .filter((v) => v.bbox.t - lb.bbox.b <= BELOW_MAX && !LABEL.test(v.text))
          .sort((a, b) => a.bbox.t - b.bbox.t)[0]
      : undefined;
    const right = peers
      .filter((v) => Math.abs(v.bbox.t - lb.bbox.t) <= SAME_EDGE && v.bbox.l > lb.bbox.r && /\d/.test(v.text))
      .sort((a, b) => a.bbox.l - b.bbox.l)[0];
    const value = below ?? (LABEL.test(lb.text) ? undefined : right);
    if (!value) continue;
    fields.push({ label: lb.text, value: value.text, page: lb.page });
    used.add(lb).add(value);
  }
  return fields;
}

/** OCR'd forms often print "Label: value" in one text item. */
function colonFields(boxes: TextBox[]): Field[] {
  return boxes.flatMap((b) => {
    const kv = b.text.match(/^([A-Za-z][A-Za-z ()/.-]{1,40}):\s*(.+)$/);
    return kv ? [{ label: clean(kv[1]!), value: clean(kv[2]!), page: b.page }] : [];
  });
}

/** How long one file may take on docling-serve before we give up and fall back to the text layer. */
const TIMEOUT_MS = 120_000;

/**
 * docling-serve's raw answer for one file. Uses the async API (submit, then long-poll every 0.2 s): the sync
 * `/v1/convert/file` checks its own job only every ~5 s, so it answered after ≥ 5 s although the GPU needs < 1 s.
 * Servers without the async routes (404) get the sync call. With `cacheDir` the answer is stored under the file's
 * SHA-256 (+ OCR flag), so a file is converted once per machine; the mapping below still runs every time.
 */
async function convert(
  url: string,
  bytes: Uint8Array,
  filename: string,
  http: typeof fetch,
  cacheDir: string | null,
  ocr: boolean,
) {
  const key = createHash("sha256")
    .update(bytes)
    .update(ocr ? "|ocr" : "|text")
    .digest("hex");
  // The file name is a hash we compute, never input; inside() keeps it in the cache folder regardless.
  const path = cacheDir && inside(cacheDir, `${key}.json`);
  if (path) {
    try {
      return JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch {
      // not cached yet (or unreadable): convert again
    }
  }
  const base = url.replace(/\/+$/, "");
  const form = () => {
    const f = new FormData();
    f.append("files", new Blob([bytes]), filename);
    f.append("to_formats", "json");
    f.append("image_export_mode", "placeholder");
    // OCR only where there is no text layer (scans, photos): same text on text-native PDFs, less work.
    f.append("do_ocr", String(ocr));
    return f;
  };
  const fail = (what: string) => new Error(`docling ${filename}: ${what}`);

  let res = await http(`${base}/v1/convert/file/async`, { method: "POST", body: form() });
  if (res.status === 404) {
    res = await http(`${base}/v1/convert/file`, { method: "POST", body: form() });
  } else {
    if (!res.ok) throw fail(`HTTP ${res.status}`);
    const { task_id } = TaskStatus.parse(await res.json());
    const deadline = Date.now() + TIMEOUT_MS;
    for (;;) {
      if (Date.now() > deadline) throw fail("timed out");
      const poll = await http(`${base}/v1/status/poll/${encodeURIComponent(task_id)}?wait=0.2`);
      if (!poll.ok) throw fail(`poll HTTP ${poll.status}`);
      const { task_status } = TaskStatus.parse(await poll.json());
      if (task_status === "success") break;
      if (task_status === "failure") throw fail("conversion failed");
    }
    res = await http(`${base}/v1/result/${encodeURIComponent(task_id)}`);
  }
  if (!res.ok) throw fail(`HTTP ${res.status}`);
  const body = await res.text();
  const json = JSON.parse(body) as unknown;
  if (path) {
    mkdirSync(cacheDir!, { recursive: true });
    writeFileSync(path, body);
  }
  return json;
}

/** Converts one file through docling-serve's /v1/convert/file and maps its document model to ParsedDoc. */
export async function parseWithDocling(
  url: string,
  bytes: Uint8Array,
  filename: string,
  http: typeof fetch = fetch,
  cacheDir: string | null = null,
  ocr = true,
): Promise<ParsedDoc> {
  const doc = DoclingResponse.parse(await convert(url, bytes, filename, http, cacheDir, ocr)).document;
  const json = doc.json_content;
  const height = (page: number) => json?.pages[String(page)]?.size?.height;

  const boxes: (TextBox & { kind: string })[] = [];
  for (const t of json?.texts ?? []) {
    const prov = t.prov[0];
    if (prov?.bbox)
      boxes.push({
        text: clean(t.text),
        page: prov.page_no,
        bbox: topLeft(prov.bbox, height(prov.page_no)),
        kind: t.label,
      });
  }
  const tables: Table[] = (json?.tables ?? []).map((t) => {
    const page = t.prov[0]?.page_no ?? null;
    const grid: string[][] = [];
    for (const c of t.data.table_cells) {
      (grid[c.start_row_offset_idx] ??= [])[c.start_col_offset_idx] = clean(c.text);
      if (c.bbox && page)
        boxes.push({ text: clean(c.text), page, bbox: topLeft(c.bbox, height(page)), kind: "table_cell" });
    }
    const [columns = [], ...rows] = grid.map((r) => Array.from(r, (v) => v ?? ""));
    return { title: null, columns, rows, page };
  });
  const texts = json?.texts ?? [];
  const title = texts.find((t) => t.label === "title" || t.label === "section_header")?.text ?? json?.name ?? "";
  return {
    format: "docling",
    title: clean(title),
    text: [
      texts.length ? texts.map((t) => clean(t.text)).join("\n") : clean(doc.md_content ?? ""),
      ...tables.flatMap((t) => [t.columns, ...t.rows].map((r) => r.join(" | "))),
    ].join("\n"),
    fields: [...colonFields(boxes), ...pairFields(boxes)],
    tables,
    messages: [],
    boxes: boxes.map((b) => ({ text: b.text, page: b.page, bbox: b.bbox })),
  };
}
