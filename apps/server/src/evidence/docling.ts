/**
 * Tiered document extractor + Docling sidecar client for Audit Clue evidence files.
 *
 * Strategy:
 *   - CSV and HTML files are parsed natively in-process (zero network/subprocess overhead, <1-5 ms).
 *   - PDF and image files are routed to the persistent local Docling HTTP sidecar (`services/docling/server.py`,
 *     configured via `DOCLING_URL`, default `http://127.0.0.1:8788`).
 *   - Provides deterministic verbatim quote verification (`verifyQuote`) per PARTNERS.md:
 *     unverified quotes drop confidence to 0.3 so they cannot prove a lead on their own.
 */
import { existsSync, readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { z } from "zod";
import { parseRecordCsv, splitCsvLine } from "../ingest/index.ts";

export const ExtractionMode = z.enum(["auto", "docling_fast", "docling_ocr", "raw"]);
export type ExtractionMode = z.infer<typeof ExtractionMode>;

export const ExtractedDocument = z.object({
  text: z.string(),
  markdown: z.string(),
  tables_detected: z.int().min(0),
  pages: z.int().min(0),
  engine: z.string(),
  elapsed_ms: z.int().min(0),
  metadata: z.record(z.string(), z.string()).default({}),
  person_ids: z.array(z.string()).default([]),
  account_ids: z.array(z.string()).default([]),
  tx_ids: z.array(z.string()).default([]),
});
export type ExtractedDocument = z.infer<typeof ExtractedDocument>;

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type DoclingClientOptions = {
  baseUrl?: string;
  timeoutMs?: number;
  http?: FetchLike;
};

const PERSON_RE = /\bp-\d{5}\b/g;
const ACCOUNT_RE = /\bACCT-\d+\b/g;
const TX_RE = /\bGJ-\d{4}-\d{7}\b/g;

function uniqueMatches(text: string, re: RegExp): string[] {
  return [...new Set(text.match(re) ?? [])].sort();
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&middot;", "·");
}

/** Ensures a file path stays inside `allowedRoot` before reading or sending to the sidecar. */
export function assertWithinRoot(filePath: string, allowedRoot: string): string {
  const base = resolve(allowedRoot);
  const target = resolve(base, filePath);
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error(`document path escapes allowed root: ${filePath}`);
  }
  return target;
}

/** Extracts text, markdown table, metadata preamble and key IDs from an Audit Clue CSV file. */
export function extractCsvText(raw: string): ExtractedDocument {
  const start = performance.now();
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blank = lines.findIndex((line) => line.trim() === "");
  const metadata: Record<string, string> = {};

  if (blank > 0) {
    for (const line of lines.slice(0, blank)) {
      const cells = splitCsvLine(line);
      const key = cells[0]?.trim() ?? "";
      const val = cells[1]?.trim() ?? "";
      if (key) metadata[key] = val;
    }
  }

  const parsed = parseRecordCsv(normalized);
  const dataLines = parsed.body ? parsed.body.split("\n").map((line) => splitCsvLine(line)) : [];
  const mdParts: string[] = [];
  for (const [k, v] of Object.entries(metadata)) mdParts.push(`- **${k}:** ${v}`);
  if (mdParts.length > 0) mdParts.push("");
  if (parsed.columns.length > 0 && parsed.columns[0] !== "") {
    mdParts.push(`| ${parsed.columns.join(" | ")} |`);
    mdParts.push(`| ${parsed.columns.map(() => "---").join(" | ")} |`);
    for (const row of dataLines) {
      const padded = parsed.columns.map((_, idx) => row[idx] ?? "");
      mdParts.push(`| ${padded.join(" | ")} |`);
    }
  }

  return ExtractedDocument.parse({
    text: normalized,
    markdown: mdParts.join("\n"),
    tables_detected: parsed.columns.length > 0 && parsed.columns[0] !== "" ? 1 : 0,
    pages: 1,
    engine: "ts_csv_native",
    elapsed_ms: Math.round(performance.now() - start),
    metadata,
    person_ids: uniqueMatches(normalized, PERSON_RE),
    account_ids: uniqueMatches(normalized, ACCOUNT_RE),
    tx_ids: uniqueMatches(normalized, TX_RE),
  });
}

function cleanLine(line: string): string {
  const squashed = line.replace(/[ \t]+/g, " ");
  return squashed.replace(/^\|\s*/, "").trim();
}

/** Strips style/script/svg blocks and tags from Audit Clue semantic HTML records in-process. */
export function extractHtmlText(raw: string): ExtractedDocument {
  const start = performance.now();
  const tableCount = (raw.match(/<table\b/gi) ?? []).length;
  const stripped = raw
    .replace(/<(style|script|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(tr|p|div|li|h[1-6]|br)\b[^>]*>/gi, "\n")
    .replace(/<(td|th)\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ");
  const cleaned = decodeHtmlEntities(stripped)
    .split("\n")
    .map(cleanLine)
    .filter((line) => line.length > 0)
    .join("\n");

  return ExtractedDocument.parse({
    text: cleaned,
    markdown: cleaned,
    tables_detected: tableCount,
    pages: 1,
    engine: "ts_html_native",
    elapsed_ms: Math.round(performance.now() - start),
    metadata: {},
    person_ids: uniqueMatches(cleaned, PERSON_RE),
    account_ids: uniqueMatches(cleaned, ACCOUNT_RE),
    tx_ids: uniqueMatches(cleaned, TX_RE),
  });
}

/**
 * Verifies that a model-proposed quote appears verbatim (whitespace-normalized) in the extracted document text.
 * Per PARTNERS.md: unverified quotes have confidence capped at 0.3 so they cannot prove a lead.
 */
export function verifyQuote(
  quote: string,
  documentText: string,
  proposedConfidence: number,
): { verified: boolean; confidence: number } {
  const normalize = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const needle = normalize(quote);
  const haystack = normalize(documentText);
  const verified = needle.length > 0 && haystack.includes(needle);
  const clamped = Math.max(0, Math.min(1, proposedConfidence));
  return { verified, confidence: verified ? clamped : Math.min(clamped, 0.3) };
}

export class DoclingClient {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  private readonly http: FetchLike;

  constructor(opts: DoclingClientOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? Bun.env.DOCLING_URL ?? "http://127.0.0.1:8788").replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.http = opts.http ?? ((input, init) => fetch(input, init));
  }

  async health(): Promise<{ ok: boolean; loaded_converters?: string[] }> {
    const res = await this.http(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return { ok: false };
    return (await res.json()) as { ok: boolean; loaded_converters?: string[] };
  }

  /**
   * Extracts a document using the optimal tier:
   *   - CSV / HTML -> instant in-process TypeScript parser (unless `forceSidecar: true`)
   *   - PDF / image -> persistent local Docling HTTP sidecar
   */
  async extract(
    filePath: string,
    contentType = "",
    opts: { mode?: ExtractionMode; allowedRoot?: string; forceSidecar?: boolean } = {},
  ): Promise<ExtractedDocument> {
    const resolved = opts.allowedRoot ? assertWithinRoot(filePath, opts.allowedRoot) : resolve(filePath);
    if (!existsSync(resolved)) throw new Error(`document not found: ${resolved}`);

    const ctype = contentType.toLowerCase();
    const ext = extname(resolved).toLowerCase();
    const mode = ExtractionMode.parse(opts.mode ?? "auto");

    if (!opts.forceSidecar && (ctype.includes("csv") || ext === ".csv")) {
      return extractCsvText(readFileSync(resolved, "utf8"));
    }
    if (!opts.forceSidecar && (ctype.includes("html") || ext === ".html" || ext === ".htm")) {
      return extractHtmlText(readFileSync(resolved, "utf8"));
    }

    const res = await this.http(`${this.baseUrl}/extract`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: resolved, content_type: contentType, mode }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(`docling sidecar HTTP ${res.status}: ${detail.slice(0, 300)}`);
    }
    return ExtractedDocument.parse(await res.json());
  }
}
